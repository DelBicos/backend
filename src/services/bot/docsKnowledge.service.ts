import logger from "../../utils/logger";
import {
  buildDocsReply,
  DocsIndex,
  DocsPage,
  rankDocsPages,
} from "./docsSearch.rules";

/**
 * Base de conhecimento do chatbot: o índice das páginas de
 * docs.delbicos.com.br (/chatbot/index.json). O chatbot nunca guarda uma
 * cópia própria dos textos de ajuda; ele lê o índice publicado pela docs.
 */

const DOCS_INDEX_URL =
  process.env.DOCS_INDEX_URL ?? "https://docs.delbicos.com.br/chatbot/index.json";
/** Por quanto tempo o índice baixado vale antes de buscar de novo. */
export const DOCS_CACHE_TTL_MS = 10 * 60 * 1000;
/** Depois de uma falha, espera este tempo antes de tentar baixar de novo. */
const DOCS_RETRY_AFTER_MS = 60 * 1000;
const DOCS_FETCH_TIMEOUT_MS = Number(process.env.DOCS_FETCH_TIMEOUT_MS ?? 3000);

let cachedPages: DocsPage[] = [];
let expiresAt = 0;
let pending: Promise<DocsPage[]> | null = null;

function isDocsIndex(value: unknown): value is DocsIndex {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as DocsIndex).pages)
  );
}

async function fetchDocsPages(): Promise<DocsPage[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DOCS_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(DOCS_INDEX_URL, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload: unknown = await response.json();
    if (!isDocsIndex(payload)) throw new Error("índice sem a lista de páginas");
    cachedPages = payload.pages.filter(
      (page) => typeof page?.url === "string" && typeof page?.title === "string",
    );
    expiresAt = Date.now() + DOCS_CACHE_TTL_MS;
  } catch (error) {
    // A docs fora do ar não pode derrubar o chatbot: segue com o que já tinha.
    logger.warn("Bot: não foi possível atualizar o índice da documentação", {
      error: error instanceof Error ? error.message : String(error),
    });
    expiresAt = Date.now() + DOCS_RETRY_AFTER_MS;
  } finally {
    clearTimeout(timeout);
  }
  return cachedPages;
}

/** Páginas da documentação, do cache ou baixadas de novo quando vencidas. */
export async function getDocsPages(): Promise<DocsPage[]> {
  if (Date.now() < expiresAt) return cachedPages;
  pending ??= fetchDocsPages().finally(() => {
    pending = null;
  });
  return pending;
}

/** Resposta com a página da documentação que explica o assunto, ou null. */
export async function answerFromDocs(message: string): Promise<string | null> {
  const pages = await getDocsPages();
  if (pages.length === 0) return null;
  return buildDocsReply(rankDocsPages(message, pages));
}

/** Só para testes: esquece o índice guardado. */
export function resetDocsCacheForTests(): void {
  cachedPages = [];
  expiresAt = 0;
  pending = null;
}
