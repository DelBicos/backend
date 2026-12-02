import { QueryTypes } from "sequelize";
import { sequelize } from "../config/database";
import logger from "../utils/logger";

const MAX_SEARCH_RESULTS = 500;
const MAX_SEARCH_TERMS = 12;

function readScore(value: string | undefined, fallback: number): number {
  const score = Number(value);
  return Number.isFinite(score) ? Math.min(1, Math.max(0, score)) : fallback;
}

/**
 * Limiar único para catálogo e chatbot. A pontuação é a fração dos termos da
 * consulta encontrados no serviço: termo no título, subcategoria ou categoria
 * vale 1; termo só na descrição vale 0,5.
 */
export const SEMANTIC_MIN_SCORE = readScore(process.env.SEMANTIC_MIN_SCORE, 0.35);
const configuredResultLimit = Number(process.env.SEMANTIC_SEARCH_RESULT_LIMIT ?? 200);
export const SEMANTIC_SEARCH_RESULT_LIMIT = Number.isFinite(configuredResultLimit)
  ? Math.min(MAX_SEARCH_RESULTS, Math.max(50, Math.floor(configuredResultLimit)))
  : 200;

export interface SemanticSearchCandidate {
  id: number;
  /** Texto principal: título, subcategoria e categoria. */
  title: string;
  /** Texto de apoio: descrição do serviço ou do profissional. */
  text?: string;
}

export interface SemanticSearchHit {
  id: number;
  score: number;
}

/** Indica que a busca no banco falhou, sem expor o erro ao cliente. */
export class SemanticSearchUnavailableError extends Error {
  public constructor(message = "Busca de serviços indisponível") {
    super(message);
    this.name = "SemanticSearchUnavailableError";
  }
}

/**
 * Palavras que aparecem em quase toda pergunta e em quase toda descrição. O
 * dicionário "portuguese" do Postgres já remove artigos e preposições.
 */
const IGNORED_TERMS = new Set([
  "como",
  "onde",
  "qual",
  "quais",
  "quanto",
  "profissional",
  "profissionais",
  "servico",
  "servicos",
]);

function normalizeTerm(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

/** Termos da consulta sem acento, só letras e números, sem repetição. */
export function searchTerms(query: string): string[] {
  const terms = normalizeTerm(query)
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length >= 3 && !IGNORED_TERMS.has(term));
  return Array.from(new Set(terms)).slice(0, MAX_SEARCH_TERMS);
}

// Remove acentos no SQL sem depender da extensão unaccent, que precisa ser
// liberada à parte no Azure Database for PostgreSQL.
const UNACCENT_FROM = "áàâãäéèêëíìîïóòôõöúùûüçñ";
const UNACCENT_TO = "aaaaaeeeeiiiiooooouuuucn";
const unaccent = (column: string) =>
  `translate(lower(coalesce(${column}, '')), '${UNACCENT_FROM}', '${UNACCENT_TO}')`;

/**
 * Cada termo vira um prefixo já reduzido ao radical ("eletricistas" casa com
 * "eletricista" e "elétrica"). Termos que o dicionário descarta (stopwords)
 * geram uma consulta vazia e não entram na conta.
 */
const RANK_SQL = `
  WITH candidate AS (
    SELECT id,
      to_tsvector('portuguese', ${unaccent("title")}) AS head,
      to_tsvector('portuguese', ${unaccent("text")}) AS body
    FROM json_to_recordset($1::json) AS c(id integer, title text, text text)
  ),
  term AS (
    SELECT q FROM (
      SELECT to_tsquery('portuguese', t || ':*') AS q FROM unnest($2::text[]) AS t
    ) AS terms
    WHERE numnode(q) > 0
  ),
  scored AS (
    SELECT candidate.id,
      SUM(CASE WHEN candidate.head @@ term.q THEN 1
               WHEN candidate.body @@ term.q THEN 0.5
               ELSE 0 END) / (SELECT count(*) FROM term) AS score
    FROM candidate CROSS JOIN term
    GROUP BY candidate.id
  )
  SELECT id, round(score::numeric, 6)::float AS score
  FROM scored
  WHERE score >= $3
  ORDER BY score DESC, id ASC
  LIMIT $4
`;

/**
 * Ordena os serviços candidatos pela busca textual do Postgres. Os
 * candidatos já vêm filtrados do banco pelo chamador; aqui só se calcula a
 * relevância, sem carregar nenhum modelo em memória.
 */
export async function rankSemanticCandidates(
  query: string,
  candidates: SemanticSearchCandidate[],
  options: { limit?: number; minScore?: number } = {},
): Promise<SemanticSearchHit[]> {
  const validCandidates = candidates
    .filter((candidate) => Number.isInteger(candidate.id) && candidate.id > 0)
    .map((candidate) => ({
      id: candidate.id,
      title: candidate.title ?? "",
      text: candidate.text ?? "",
    }))
    .filter((candidate) => `${candidate.title}${candidate.text}`.trim().length > 0);
  const terms = searchTerms(query);
  if (validCandidates.length === 0 || terms.length === 0) return [];

  if (sequelize.getDialect() !== "postgres") {
    throw new SemanticSearchUnavailableError("Busca de serviços exige PostgreSQL");
  }

  const limit = Math.min(MAX_SEARCH_RESULTS, Math.max(1, options.limit ?? 20));
  const minScore = readScore(options.minScore?.toString(), SEMANTIC_MIN_SCORE);
  try {
    const rows = await sequelize.query<{ id: number; score: number }>(RANK_SQL, {
      bind: [JSON.stringify(validCandidates), terms, minScore, limit],
      type: QueryTypes.SELECT,
    });
    return rows.map((row) => ({ id: Number(row.id), score: Number(row.score) }));
  } catch (error: unknown) {
    logger.warn("Busca de serviços: falha na consulta ao banco", {
      reason: error instanceof Error ? error.message : "erro desconhecido",
    });
    throw new SemanticSearchUnavailableError();
  }
}
