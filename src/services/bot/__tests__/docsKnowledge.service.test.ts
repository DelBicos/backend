jest.mock("../../../utils/logger", () => ({
  __esModule: true,
  default: { warn: jest.fn(), info: jest.fn(), error: jest.fn() },
}));

import logger from "../../../utils/logger";
import {
  answerFromDocs,
  DOCS_CACHE_TTL_MS,
  getDocsPages,
  resetDocsCacheForTests,
} from "../docsKnowledge.service";

const index = {
  version: 1,
  site: "https://docs.delbicos.com.br",
  pages: [
    {
      url: "https://docs.delbicos.com.br/cliente/historico-e-recibos/",
      title: "Como ver seu histórico e exportar os serviços",
      description: "Veja os atendimentos mês a mês.",
      audience: "cliente",
      section: "depois",
      keywords: ["recibo", "comprovante"],
      text: "Recibo de um pagamento.",
    },
    { title: "sem url" },
  ],
};

const fetchMock = jest.fn();

beforeEach(() => {
  jest.useFakeTimers({ now: new Date("2026-11-30T12:00:00Z") });
  resetDocsCacheForTests();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

afterEach(() => {
  jest.useRealTimers();
});

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

describe("docsKnowledge.service", () => {
  it("baixa o índice uma vez, guarda por 10 minutos e descarta páginas sem url", async () => {
    fetchMock.mockResolvedValue(ok(index));

    const first = await getDocsPages();
    await getDocsPages();

    expect(first).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://docs.delbicos.com.br/chatbot/index.json");

    jest.setSystemTime(Date.now() + DOCS_CACHE_TTL_MS + 1);
    await getDocsPages();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("segue com o índice antigo quando a docs falha", async () => {
    fetchMock.mockResolvedValueOnce(ok(index));
    await getDocsPages();
    jest.setSystemTime(Date.now() + DOCS_CACHE_TTL_MS + 1);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) });

    const pages = await getDocsPages();

    expect(pages).toHaveLength(1);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("não aceita um índice sem a lista de páginas", async () => {
    fetchMock.mockResolvedValue(ok({ pages: "nada" }));

    expect(await getDocsPages()).toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
  });

  it("responde com a página certa, ou null sem índice", async () => {
    fetchMock.mockResolvedValueOnce(ok(index));
    expect(await answerFromDocs("onde vejo meu recibo?")).toContain(
      "https://docs.delbicos.com.br/cliente/historico-e-recibos/",
    );

    resetDocsCacheForTests();
    fetchMock.mockRejectedValueOnce(new Error("rede"));
    expect(await answerFromDocs("onde vejo meu recibo?")).toBeNull();
  });
});
