jest.mock("../../config/database", () => ({
  sequelize: { getDialect: jest.fn(() => "postgres"), query: jest.fn() },
}));

import { sequelize } from "../../config/database";
import {
  rankSemanticCandidates,
  searchTerms,
  SemanticSearchUnavailableError,
} from "../semanticSearch.service";

const query = sequelize.query as unknown as jest.Mock;
const getDialect = sequelize.getDialect as unknown as jest.Mock;

describe("searchTerms", () => {
  it("remove acentos, palavras genéricas, termos curtos e repetidos", () => {
    expect(searchTerms("Como chamar um profissional? Mecânico, mecânico de carro!")).toEqual([
      "chamar",
      "mecanico",
      "carro",
    ]);
  });
});

describe("rankSemanticCandidates", () => {
  beforeEach(() => {
    query.mockReset();
    getDialect.mockReturnValue("postgres");
  });

  it("ranqueia no Postgres com os candidatos, os termos e o limiar", async () => {
    query.mockResolvedValue([{ id: "2", score: "1" }]);

    const results = await rankSemanticCandidates(
      "Eletricista",
      [
        { id: 1, title: "Limpeza residencial" },
        { id: 2, title: "Eletricista. Reparos", text: "Troca de tomadas" },
        { id: 0, title: "inválido" },
      ],
      { limit: 10, minScore: 0.5 },
    );

    expect(results).toEqual([{ id: 2, score: 1 }]);
    const [sql, options] = query.mock.calls[0];
    expect(sql).toContain("to_tsquery('portuguese'");
    expect(options.bind).toEqual([
      JSON.stringify([
        { id: 1, title: "Limpeza residencial", text: "" },
        { id: 2, title: "Eletricista. Reparos", text: "Troca de tomadas" },
      ]),
      ["eletricista"],
      0.5,
      10,
    ]);
  });

  it("não consulta o banco sem termos úteis ou sem candidatos", async () => {
    await expect(rankSemanticCandidates("como um profissional", [{ id: 1, title: "X" }])).resolves.toEqual([]);
    await expect(rankSemanticCandidates("chaveiro", [])).resolves.toEqual([]);
    expect(query).not.toHaveBeenCalled();
  });

  it("falha de forma controlada quando a consulta ao banco falha", async () => {
    query.mockRejectedValue(new Error("connection refused"));

    await expect(
      rankSemanticCandidates("montagem", [{ id: 2, title: "Montagem" }]),
    ).rejects.toBeInstanceOf(SemanticSearchUnavailableError);
  });

  it("exige PostgreSQL", async () => {
    getDialect.mockReturnValue("mysql");

    await expect(
      rankSemanticCandidates("montagem", [{ id: 2, title: "Montagem" }]),
    ).rejects.toBeInstanceOf(SemanticSearchUnavailableError);
    expect(query).not.toHaveBeenCalled();
  });
});
