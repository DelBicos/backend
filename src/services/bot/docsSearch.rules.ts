import { normalizeText } from "../../utils/nlp.util";

/**
 * Busca na documentação de uso (docs.delbicos.com.br) para o chatbot.
 * Regras puras: a página mais parecida com a pergunta e o texto da resposta.
 * O índice vem de /chatbot/index.json, gerado pelo repositório DelBicos/docs;
 * os campos abaixo são o contrato com ele (veja .agents/rules/03-chatbot.md lá).
 */

export type DocsAudience = "cliente" | "profissional" | "todos";

export interface DocsPage {
  url: string;
  title: string;
  description: string;
  audience: DocsAudience;
  section: string;
  keywords: string[];
  updated?: string;
  text: string;
}

export interface DocsIndex {
  version: number;
  site: string;
  pages: DocsPage[];
}

/** Pontuação mínima para responder com uma página. */
export const DOCS_MIN_SCORE = 4;
/** Quantas páginas extras aparecem em "Veja também". */
export const DOCS_RELATED_LIMIT = 2;

const STOP_WORDS = new Set([
  "a", "ao", "aos", "as", "com", "como", "da", "das", "de", "do", "dos", "e",
  "em", "eu", "faco", "fazer", "isso", "me", "meu", "minha", "na", "nas", "no",
  "nos", "o", "os", "ou", "para", "pelo", "pela", "por", "posso", "pra", "que",
  "quero", "se", "sem", "ser", "sua", "seu", "um", "uma", "voce", "onde", "qual",
  "quais", "quando", "quanto", "tem", "ter", "consigo", "preciso", "gostaria",
  "delbicos", "site", "app", "aplicativo",
]);

/**
 * Pergunta de "como usar": começa com uma palavra de dúvida ou termina com "?".
 * "Preciso de um eletricista" não entra: é um pedido de serviço, não uma dúvida.
 */
export function isHowToQuestion(message: string): boolean {
  const normalized = normalizeText(message);
  return (
    /\?\s*$/.test(message.trim()) ||
    /^(?:como|onde|posso|consigo|da pra|da para|o que|quanto|qual|quais|quando|por que|porque|tem como|e possivel)\b/.test(
      normalized,
    )
  );
}

function tokens(text: string): string[] {
  return normalizeText(text)
    .split(" ")
    .filter((word) => word.length >= 3 && !STOP_WORDS.has(word));
}

/** Página de índice de um guia (ex.: /cliente/): não responde a uma tarefa. */
function isGuideIndex(page: DocsPage): boolean {
  try {
    return new URL(page.url).pathname.split("/").filter(Boolean).length <= 1;
  } catch {
    return true;
  }
}

/** Público mais provável da pergunta: quem fala em atender é profissional. */
export function guessAudience(message: string): DocsAudience | null {
  const normalized = normalizeText(message);
  if (/\b(?:profissional|colaborador|prestador|meus servicos|meus clientes|atender|atendo|ganhos|check ?in|check ?out)\b/.test(normalized)) {
    return "profissional";
  }
  if (/\b(?:contratar|agendar|cliente|paguei|pagar)\b/.test(normalized)) {
    return "cliente";
  }
  return null;
}

/** Quanto a página combina com a pergunta. */
export function scoreDocsPage(
  message: string,
  page: DocsPage,
  audience: DocsAudience | null = null,
): number {
  const normalized = ` ${normalizeText(message)} `;
  const words = new Set(tokens(message));
  if (words.size === 0) return 0;

  let score = 0;
  for (const keyword of page.keywords ?? []) {
    const phrase = normalizeText(keyword);
    if (phrase && normalized.includes(` ${phrase} `)) score += phrase.includes(" ") ? 6 : 4;
  }
  const titleWords = new Set(tokens(page.title));
  const descriptionWords = new Set(tokens(page.description));
  const textWords = new Set(tokens(page.text));
  let textHits = 0;
  for (const word of words) {
    if (titleWords.has(word)) score += 2;
    if (descriptionWords.has(word)) score += 1;
    if (textWords.has(word)) textHits += 1;
  }
  score += Math.min(textHits, 5) * 0.3;

  if (audience && page.audience !== "todos") {
    score += page.audience === audience ? 1 : -3;
  }
  return score;
}

/** Páginas que respondem à pergunta, da mais parecida para a menos. */
export function rankDocsPages(
  message: string,
  pages: DocsPage[],
  audience: DocsAudience | null = guessAudience(message),
): DocsPage[] {
  return pages
    .filter((page) => !isGuideIndex(page))
    .map((page) => ({ page, score: scoreDocsPage(message, page, audience) }))
    .filter(({ score }) => score >= DOCS_MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .map(({ page }) => page);
}

/** Resposta curta: o que a página ensina, o link e até duas páginas parecidas. */
export function buildDocsReply(ranked: DocsPage[]): string | null {
  const [best, ...rest] = ranked;
  if (!best) return null;
  const related = rest.slice(0, DOCS_RELATED_LIMIT);
  return [
    `📘 ${best.title}`,
    best.description,
    `Passo a passo completo: ${best.url}`,
    ...(related.length > 0
      ? ["Veja também:", ...related.map((page) => `• ${page.title}: ${page.url}`)]
      : []),
  ].join("\n\n");
}
