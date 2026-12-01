import { BotChatSessionModel, BotServiceChoice } from "../../models/BotChatSession";
import { analyzeMessage, classifyClosingMessage, NluIntent } from "../nlu.service";
import { ColetandoServicoState } from "./states/ColetandoServicoState";
import { answerFromDocs } from "./docsKnowledge.service";
import { isHowToQuestion } from "./docsSearch.rules";
import { serviceChoiceSummary } from "./states/servicoSearch/serviceChoices.rules";

/**
 * Assistente para quem ainda não entrou na conta.
 *
 * Não cria sessão nem grava nada: cada mensagem é respondida sozinha. O
 * visitante pode conhecer o assistente, tirar dúvidas de uso (respondidas com
 * a página da documentação) e procurar serviços no catálogo; tudo que depende
 * de uma conta (agendar, consultar, cancelar, reagendar, abrir chamado)
 * termina com o convite para entrar.
 */

/** Estado fixo das respostas a visitantes: não há máquina de conversa. */
export const GUEST_STATE = "VISITANTE" as const;

export interface GuestBotReply {
  message: string;
  state: typeof GUEST_STATE;
  /** Pede ao app que ofereça entrar na conta ou criar uma. */
  requiresLogin: boolean;
  /** Serviços encontrados, para o app oferecer como respostas rápidas. */
  serviceOptions: string[];
}

const GREETING =
  "Olá! 👋 Sou o assistente virtual do DelBicos.\n\n" +
  "Posso mostrar os serviços disponíveis na plataforma. Me conte o que você " +
  'precisa (ex.: "limpeza", "pintura" ou "montagem de móveis").';

const HELP =
  "Não entendi muito bem. Me conte o tipo de serviço que você procura " +
  '(ex.: "limpeza", "tomada" ou "montagem de móveis") e eu mostro o que temos.';

const LOGIN_TO_BOOK =
  "Para ver horários e agendar, entre na sua conta ou crie uma. É rapidinho!";

/** Intenções que só fazem sentido com a conta da pessoa. */
const ACCOUNT_REPLIES: Partial<Record<NluIntent, string>> = {
  CONSULTAR: "Para consultar seus agendamentos, entre na sua conta.",
  CANCELAR: "Para cancelar um agendamento, entre na sua conta.",
  ALTERAR: "Para reagendar um serviço, entre na sua conta.",
  SUPORTE:
    "Para abrir um chamado de suporte, entre na sua conta. Assim conseguimos acompanhar o seu caso.",
};

/** O handler de busca só usa o id da pessoa nos logs; 0 marca o visitante. */
const GUEST_LOG_USER_ID = 0;

const serviceSearch = new ColetandoServicoState();

function guestReply(
  message: string,
  options: Partial<Pick<GuestBotReply, "requiresLogin" | "serviceOptions">> = {},
): GuestBotReply {
  return {
    message,
    state: GUEST_STATE,
    requiresLogin: options.requiresLogin ?? false,
    serviceOptions: options.serviceOptions ?? [],
  };
}

/** Lista os serviços encontrados e convida a entrar para agendar. */
function matchedServicesReply(choices: BotServiceChoice[], searchTerm: string): GuestBotReply {
  if (choices.length === 1) {
    return guestReply(
      `Temos "${choices[0].title}" na DelBicos! ${LOGIN_TO_BOOK}`,
      { requiresLogin: true },
    );
  }

  return guestReply(
    `Encontrei estes serviços relacionados a "${searchTerm}":\n\n` +
      `${choices.map(serviceChoiceSummary).join("\n")}\n\n${LOGIN_TO_BOOK}`,
    {
      requiresLogin: true,
      serviceOptions: choices.map((choice) => choice.title),
    },
  );
}

export async function processGuestMessage(
  message: string,
  timeZone?: string,
): Promise<GuestBotReply> {
  const closing = classifyClosingMessage(message);
  if (closing) {
    return guestReply(
      closing === "THANKS"
        ? "Não há de quê! 😊 Se precisar de mais alguma coisa, é só me chamar."
        : "Até logo! 👋 Quando precisar, é só me chamar.",
    );
  }

  const nlu = await analyzeMessage(message, timeZone ? { timeZone } : undefined);

  if (nlu.intent === "SAUDACAO") return guestReply(GREETING);

  // Dúvida de uso ("como cancelo?") ou pedido que exige conta: a página da
  // documentação explica o caminho, mesmo antes de entrar.
  const accountReply = ACCOUNT_REPLIES[nlu.intent];
  const isQuestion = isHowToQuestion(message);
  const docsReply = accountReply || isQuestion ? await answerFromDocs(message) : null;

  if (accountReply) {
    return guestReply(docsReply ? `${accountReply}\n\n${docsReply}` : accountReply, {
      requiresLogin: true,
    });
  }
  if (isQuestion && docsReply) return guestReply(docsReply);

  // AGENDAR ou FALLBACK: procura no catálogo com a mesma busca do agendamento.
  // A sessão é montada só em memória para o handler ler o contexto vazio;
  // ela nunca é salva.
  const transientSession = BotChatSessionModel.build({
    user_id: GUEST_LOG_USER_ID,
    auth_session_id: "guest",
    channel: "guest",
    state: "COLETANDO_SERVICO",
    context: {},
  });
  const searchTerm = nlu.entities.service?.trim() || message.trim();
  const result = await serviceSearch.handle(
    searchTerm,
    nlu,
    transientSession,
    GUEST_LOG_USER_ID,
  );

  if (result.serviceSearchOutcome === "MATCHED") {
    const update = result.contextUpdate;
    const choices: BotServiceChoice[] =
      update.serviceChoicesData ??
      (update.serviceName
        ? [
            {
              title: update.serviceName,
              subcategoryId: update.serviceSubcategoryId ?? 0,
              subcategoryName: update.serviceSubcategoryName ?? "",
              categoryName: update.serviceCategoryName ?? null,
              matchedServiceIds: update.matchedServiceIds ?? [],
            },
          ]
        : []);
    if (choices.length > 0) return matchedServicesReply(choices, searchTerm);
  }

  if (result.serviceSearchOutcome === "UNAVAILABLE") {
    return guestReply(result.reply);
  }

  if (nlu.intent === "AGENDAR") return guestReply(result.reply);
  const fallbackDocs = docsReply ?? (await answerFromDocs(message));
  return guestReply(fallbackDocs ?? HELP);
}
