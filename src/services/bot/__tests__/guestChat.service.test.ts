jest.mock("../../nlu.service", () => ({
  analyzeMessage: jest.fn(),
  classifyClosingMessage: jest.fn(),
}));

jest.mock("../docsKnowledge.service", () => ({
  answerFromDocs: jest.fn().mockResolvedValue(null),
}));

const mockSearchHandle = jest.fn();
jest.mock("../states/ColetandoServicoState", () => ({
  ColetandoServicoState: jest.fn().mockImplementation(() => ({
    handle: mockSearchHandle,
  })),
}));

const mockBuild = jest.fn((attributes: Record<string, unknown>) => attributes);
const mockSave = jest.fn();
jest.mock("../../../models/BotChatSession", () => ({
  BotChatSessionModel: {
    build: (attributes: Record<string, unknown>) => ({
      ...mockBuild(attributes),
      save: mockSave,
    }),
  },
}));

import { analyzeMessage, classifyClosingMessage } from "../../nlu.service";
import { answerFromDocs } from "../docsKnowledge.service";
import { GUEST_STATE, processGuestMessage } from "../guestChat.service";

const nlu = (intent: string, entities: Record<string, unknown> = {}) =>
  (analyzeMessage as jest.Mock).mockResolvedValue({ intent, confidence: 1, entities });

const choice = (title: string) => ({
  title,
  subcategoryId: 1,
  subcategoryName: "Limpeza",
  categoryName: "Casa",
  matchedServiceIds: [1],
});

beforeEach(() => {
  jest.clearAllMocks();
  (classifyClosingMessage as jest.Mock).mockReturnValue(null);
  (answerFromDocs as jest.Mock).mockResolvedValue(null);
});

describe("processGuestMessage", () => {
  it("responde agradecimento sem consultar o NLU", async () => {
    (classifyClosingMessage as jest.Mock).mockReturnValue("THANKS");

    const reply = await processGuestMessage("obrigado");

    expect(reply).toMatchObject({ state: GUEST_STATE, requiresLogin: false });
    expect(reply.message).toContain("Não há de quê");
    expect(analyzeMessage).not.toHaveBeenCalled();
  });

  it("apresenta o assistente na saudação", async () => {
    nlu("SAUDACAO");

    const reply = await processGuestMessage("oi", "America/Sao_Paulo");

    expect(analyzeMessage).toHaveBeenCalledWith("oi", { timeZone: "America/Sao_Paulo" });
    expect(reply.message).toContain("Sou o assistente virtual do DelBicos");
    expect(reply.requiresLogin).toBe(false);
  });

  it.each([
    ["CONSULTAR", "consultar seus agendamentos"],
    ["CANCELAR", "cancelar um agendamento"],
    ["ALTERAR", "reagendar"],
    ["SUPORTE", "chamado de suporte"],
  ])("pede login para %s sem buscar serviços", async (intent, text) => {
    nlu(intent);

    const reply = await processGuestMessage("meus agendamentos");

    expect(reply.requiresLogin).toBe(true);
    expect(reply.message).toContain(text);
    expect(mockSearchHandle).not.toHaveBeenCalled();
  });

  it("lista os serviços encontrados e convida a entrar, sem salvar sessão", async () => {
    nlu("FALLBACK");
    mockSearchHandle.mockResolvedValue({
      reply: "Qual deles você quer agendar?",
      nextState: "COLETANDO_SERVICO",
      contextUpdate: { serviceChoicesData: [choice("Faxina"), choice("Limpeza pós-obra")] },
      serviceSearchOutcome: "MATCHED",
    });

    const reply = await processGuestMessage("limpeza");

    expect(mockSearchHandle).toHaveBeenCalledWith(
      "limpeza",
      expect.objectContaining({ intent: "FALLBACK" }),
      expect.objectContaining({ context: {} }),
      0,
    );
    expect(mockSave).not.toHaveBeenCalled();
    expect(reply.requiresLogin).toBe(true);
    expect(reply.serviceOptions).toEqual(["Faxina", "Limpeza pós-obra"]);
    expect(reply.message).toContain("1. Faxina");
    expect(reply.message).toContain("entre na sua conta");
    expect(reply.message).not.toContain("Qual deles você quer agendar");
  });

  it("confirma um único serviço encontrado pelo nome extraído", async () => {
    nlu("AGENDAR", { service: "faxina" });
    mockSearchHandle.mockResolvedValue({
      reply: "Perfeito! Vamos agendar",
      nextState: "COLETANDO_DATA",
      contextUpdate: { serviceName: "Faxina", serviceSubcategoryId: 2 },
      serviceSearchOutcome: "MATCHED",
    });

    const reply = await processGuestMessage("quero agendar faxina");

    expect(mockSearchHandle.mock.calls[0][0]).toBe("faxina");
    expect(reply.message).toContain('Temos "Faxina" na DelBicos!');
    expect(reply.requiresLogin).toBe(true);
    expect(reply.serviceOptions).toEqual([]);
  });

  it("repassa o aviso de categoria sem profissionais", async () => {
    nlu("FALLBACK");
    mockSearchHandle.mockResolvedValue({
      reply: "ainda não há serviços disponíveis nessa categoria",
      nextState: "COLETANDO_SERVICO",
      contextUpdate: {},
      serviceSearchOutcome: "UNAVAILABLE",
    });

    const reply = await processGuestMessage("dedetização");

    expect(reply.message).toContain("ainda não há serviços disponíveis");
    expect(reply.requiresLogin).toBe(false);
  });

  it("ajuda a reformular quando não acha nada numa conversa solta", async () => {
    nlu("FALLBACK");
    mockSearchHandle.mockResolvedValue({
      reply: "Não consegui identificar um serviço",
      nextState: "COLETANDO_SERVICO",
      contextUpdate: {},
      serviceSearchOutcome: "NOT_FOUND",
    });

    const reply = await processGuestMessage("qual é a boa?");

    expect(reply.message).toContain("Não entendi muito bem");
  });

  it("usa a resposta da busca quando a pessoa quer agendar mas o serviço não existe", async () => {
    nlu("AGENDAR");
    mockSearchHandle.mockResolvedValue({
      reply: "Não consegui identificar um serviço disponível",
      nextState: "COLETANDO_SERVICO",
      contextUpdate: {},
      serviceSearchOutcome: "NOT_FOUND",
    });

    const reply = await processGuestMessage("quero agendar algo raro");

    expect(reply.message).toContain("Não consegui identificar um serviço disponível");
  });

  it("responde dúvida de uso com a página da documentação, sem buscar serviço", async () => {
    nlu("FALLBACK");
    (answerFromDocs as jest.Mock).mockResolvedValue("📘 Como cancelar um agendamento");

    const reply = await processGuestMessage("como funciona o cancelamento?");

    expect(reply).toMatchObject({ message: "📘 Como cancelar um agendamento", requiresLogin: false });
    expect(mockSearchHandle).not.toHaveBeenCalled();
  });

  it("junta o pedido de login com a página da documentação", async () => {
    nlu("CANCELAR");
    (answerFromDocs as jest.Mock).mockResolvedValue("📘 Como cancelar um agendamento");

    const reply = await processGuestMessage("quero cancelar meu agendamento");

    expect(reply.requiresLogin).toBe(true);
    expect(reply.message).toContain("Para cancelar um agendamento, entre na sua conta.");
    expect(reply.message).toContain("📘 Como cancelar um agendamento");
  });

  it("tenta a documentação antes da ajuda genérica quando não acha serviço", async () => {
    nlu("FALLBACK");
    mockSearchHandle.mockResolvedValue({
      reply: "Não consegui identificar um serviço",
      nextState: "COLETANDO_SERVICO",
      contextUpdate: {},
      serviceSearchOutcome: "NOT_FOUND",
    });
    (answerFromDocs as jest.Mock).mockResolvedValue("📘 Como usar o assistente virtual");

    const reply = await processGuestMessage("assistente virtual");

    expect(reply.message).toBe("📘 Como usar o assistente virtual");
  });
});
