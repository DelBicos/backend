import {
  buildDocsReply,
  DocsPage,
  guessAudience,
  isHowToQuestion,
  rankDocsPages,
  scoreDocsPage,
} from "../docsSearch.rules";

const page = (overrides: Partial<DocsPage>): DocsPage => ({
  url: "https://docs.delbicos.com.br/cliente/pagina/",
  title: "Página",
  description: "Descrição.",
  audience: "cliente",
  section: "agendamentos",
  keywords: [],
  text: "",
  ...overrides,
});

const cancelar = page({
  url: "https://docs.delbicos.com.br/cliente/cancelar/",
  title: "Como cancelar um agendamento",
  description: "Cancele em Cancelar agendamento; é grátis até 24 horas antes.",
  keywords: ["cancelar", "desistir", "taxa de cancelamento"],
  text: "Cancele um agendamento que ainda não começou.",
});
const cancelarProfissional = page({
  url: "https://docs.delbicos.com.br/profissional/reagendar-ou-cancelar/",
  title: "Como reagendar ou cancelar um atendimento",
  description: "Peça outro horário ou cancele.",
  audience: "profissional",
  keywords: ["cancelar atendimento", "remarcar"],
});
const recibo = page({
  url: "https://docs.delbicos.com.br/cliente/historico-e-recibos/",
  title: "Como ver seu histórico e exportar os serviços",
  description: "Veja os atendimentos mês a mês.",
  keywords: ["recibo", "comprovante", "histórico"],
});
const indiceDoGuia = page({
  url: "https://docs.delbicos.com.br/cliente/",
  title: "Guia do cliente",
  keywords: ["cancelar", "recibo"],
});

describe("docsSearch.rules", () => {
  it.each([
    ["como cancelo um agendamento", true],
    ["Onde vejo meu recibo", true],
    ["dá pra pagar com pix?", true],
    ["posso reagendar", true],
    ["preciso de um eletricista", false],
    ["quero uma faxina sexta", false],
  ])('reconhece dúvida de uso em "%s" -> %s', (message, expected) => {
    expect(isHowToQuestion(message)).toBe(expected);
  });

  it("adivinha o público pela pergunta", () => {
    expect(guessAudience("como cadastro meus servicos como profissional")).toBe("profissional");
    expect(guessAudience("como agendar um serviço")).toBe("cliente");
    expect(guessAudience("como troco a senha")).toBeNull();
  });

  it("pontua palavras-chave, título e descrição", () => {
    expect(scoreDocsPage("como cancelar um agendamento?", cancelar)).toBeGreaterThan(
      scoreDocsPage("como cancelar um agendamento?", recibo),
    );
    expect(scoreDocsPage("e a taxa de cancelamento?", cancelar)).toBeGreaterThanOrEqual(6);
    expect(scoreDocsPage("de a e o", cancelar)).toBe(0);
  });

  it("prefere a página do público certo", () => {
    const ranked = rankDocsPages("como cancelar um atendimento como profissional?", [cancelar, cancelarProfissional]);
    expect(ranked[0]).toBe(cancelarProfissional);
  });

  it("ignora o índice do guia e páginas abaixo da nota mínima", () => {
    const ranked = rankDocsPages("onde vejo o recibo?", [indiceDoGuia, recibo, cancelar]);
    expect(ranked).toEqual([recibo]);
    expect(rankDocsPages("qual a capital da França?", [cancelar, recibo])).toEqual([]);
  });

  it("monta a resposta com o link e até duas páginas parecidas", () => {
    const reply = buildDocsReply([cancelar, cancelarProfissional, recibo, indiceDoGuia]);
    expect(reply).toContain("📘 Como cancelar um agendamento");
    expect(reply).toContain("Passo a passo completo: https://docs.delbicos.com.br/cliente/cancelar/");
    expect(reply).toContain("Veja também:");
    expect(reply).toContain(cancelarProfissional.url);
    expect(reply).toContain(recibo.url);
    expect(reply).not.toContain(indiceDoGuia.url + "\n");
    expect(buildDocsReply([])).toBeNull();
  });
});
