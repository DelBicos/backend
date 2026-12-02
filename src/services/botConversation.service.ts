import { BotSessionContext, BotSessionState } from "../models/BotChatSession";
import { answerFromDocs } from "./bot/docsKnowledge.service";
import { isHowToQuestion } from "./bot/docsSearch.rules";
import { analyzeMessage, isRestartCommand } from "./nlu.service";
import { BotSessionManager } from "./bot/BotSessionManager";
import { BotMessageRouter } from "./bot/BotMessageRouter";
import { BotState } from "../constants/botStates";
import { logError } from "../utils/logger";
import type { AppointmentStatusValue } from "../models/Appointment";
import {
  parsePortugueseDate,
  parseTimeFromText,
  parseTimePeriodFromText,
  DEFAULT_BOT_TIME_ZONE,
} from "../utils/date.util";
import { buildGreetingReply } from "./bot/greetingReply";
import { isAvailableTimesQuestion } from "./bot/contextualMessage";
import { normalizeText } from "../utils/nlp.util";

export interface BotMessageResponse {
  sessionId: number;
  message: string;
  state: BotSessionState;
  context: BotSessionContext;
  clearHistory?: boolean;
}

export interface BotSessionHistory {
  session: {
    id: number;
    state: BotSessionState;
    status: string;
    channel: string;
    context: BotSessionContext;
    started_at: Date;
    ended_at: Date | null;
    appointment_id: number | null;
    appointment_status:
      AppointmentStatusValue | null;
    appointment_paid: boolean;
    payment_pending: boolean;
    waiting_for_professional: boolean;
    poll_after_ms: number | null;
  };
  messages: Array<{
    id: number;
    sender: "user" | "bot";
    content: string;
    intent: string | null;
    entities: Record<string, unknown> | null;
    createdAt: Date;
  }>;
}

export async function processMessage(
  userId: number,
  authSessionId: string | undefined,
  userMessage: string,
  sessionId?: number,
  channel = "web",
  selectedTimeIso?: string,
  timeZone?: string,
): Promise<BotMessageResponse> {
  // 1. Carregar ou criar sessão
  let session = await BotSessionManager.getOrCreateSession(
    userId,
    authSessionId,
    channel,
    sessionId,
  );

  const trimmedMessage = userMessage.trim().slice(0, 2000);
  const lowerMsg = trimmedMessage.toLowerCase().trim();

  // A. Recomeçar/Reiniciar fluxo globalmente
  if (
    isRestartCommand(lowerMsg) ||
    /^(?:outro\s+servi[cç]o|nova\s+solicita[cç][aã]o)$/i.test(lowerMsg)
  ) {
    session = await BotSessionManager.restartSession(session, authSessionId);
    const replyText =
      "Entendido! Vamos recomeçar. Que tipo de serviço você precisa hoje?";
    await BotSessionManager.createMessage(session.id, "bot", replyText);

    return {
      sessionId: session.id,
      message: replyText,
      state: BotState.INICIO,
      context: {},
      clearHistory: true,
    };
  }

  const ctx = (session.context ?? {}) as BotSessionContext;
  ctx.timeZone = DEFAULT_BOT_TIME_ZONE;

  // B. Escolher outro profissional
  if (
    /^(outro\s+profissional|mudar\s+de\s+profissional|outro\s+prestador)$/i.test(
      lowerMsg,
    )
  ) {
    if (ctx.serviceName) {
      const nluFake = {
        intent: "AGENDAR" as const,
        entities: { service: ctx.serviceName },
        confidence: 1.0,
      };

      // Roteia diretamente para o estado COLETANDO_SERVICO
      const result = await BotMessageRouter.route(
        BotState.COLETANDO_SERVICO,
        ctx.serviceName,
        nluFake,
        session,
        userId,
        selectedTimeIso,
      );

      const mergedContext = {
        ...(session.context ?? {}),
        ...result.contextUpdate,
        professionalId: undefined,
        professionalName: undefined,
        date: undefined,
        time: undefined,
        newDate: undefined,
        newTime: undefined,
        suggestedDates: undefined,
        suggestedSlots: undefined,
        suggestedSlotsData: undefined,
        availableDayServiceIds: undefined,
        availableDayProfessionals: undefined,
        appointmentId: undefined,
        appointmentStatus: undefined,
        appointmentPaid: undefined,
      };

      const replyText =
        "Entendido. Vamos procurar outro profissional para esse serviço.\n\n" +
        result.reply;
      await BotSessionManager.saveSession(
        session,
        result.nextState,
        mergedContext,
        null,
      );
      await BotSessionManager.createMessage(session.id, "bot", replyText);

      return {
        sessionId: session.id,
        message: replyText,
        state: session.state,
        context: session.context as BotSessionContext,
      };
    } else {
      await BotSessionManager.saveSession(session, BotState.INICIO, {}, null);
      const replyText =
        "Você ainda não escolheu um serviço. Vamos recomeçar — qual tipo de serviço você precisa?";
      await BotSessionManager.createMessage(session.id, "bot", replyText);
      return {
        sessionId: session.id,
        message: replyText,
        state: BotState.INICIO,
        context: {},
      };
    }
  }

  // 2. Entradas estruturadas (sim/não, número, data e hora) são tratadas por
  // regras dentro de analyzeMessage. As demais podem interromper o fluxo atual
  // por uma intenção explícita, mesmo durante um agendamento pendente.
  const nlu = await analyzeMessage(
    trimmedMessage,
    ctx as Record<string, unknown>,
  );

  // Persiste mensagem do usuário
  await BotSessionManager.createMessage(
    session.id,
    "user",
    trimmedMessage,
    nlu.intent,
    {
      ...nlu.entities,
      input_channel: channel,
    },
  );

  const normalizedMessage = normalizeText(trimmedMessage);
  const isExplicitGreeting =
    /^(?:oi+|ol+a*|bom dia|boa tarde|boa noite|opa|e ai|hey|ola assistente)\b/.test(
      normalizedMessage,
    );
  const isContextualTimeAnswer =
    (session.state === BotState.COLETANDO_HORARIO ||
      session.state === BotState.VERIFICANDO_DISPONIBILIDADE) &&
    (Boolean(parseTimeFromText(trimmedMessage)) ||
      (!isExplicitGreeting &&
        Boolean(parseTimePeriodFromText(trimmedMessage))));

  // Durante a abertura de um chamado, a mensagem é a descrição do problema ou
  // a resposta à confirmação: "não, cancelar" desiste do chamado e não deve
  // iniciar o cancelamento de um agendamento. Só o reinício (item A) sai daqui.
  const isCollectingTicket =
    session.state === BotState.INICIO &&
    (ctx.pendingPrompt === "TICKET_DESCRIPTION" ||
      ctx.pendingPrompt === "TICKET_CONFIRMATION");

  // Saudações são globais: elas nunca devem ser interpretadas como nome de
  // serviço nem apagar um agendamento parcialmente preenchido. Uma resposta
  // de horário reconhecível, porém, pertence à etapa em andamento mesmo se o
  // classificador confundir "noite" com "boa noite".
  if (
    nlu.intent === "SAUDACAO" &&
    !isContextualTimeAnswer &&
    !isCollectingTicket
  ) {
    const replyText = buildGreetingReply(session.state, ctx);
    await BotSessionManager.saveSession(session, session.state, ctx);
    await BotSessionManager.createMessage(session.id, "bot", replyText);

    return {
      sessionId: session.id,
      message: replyText,
      state: session.state,
      context: ctx,
    };
  }

  // Dúvida de uso que o assistente não sabe resolver conversando ("onde vejo
  // meu recibo?"): responde com a página da documentação, sem sair do início.
  // Pedidos com intenção (agendar, cancelar...) seguem para os fluxos acima.
  if (
    nlu.intent === "FALLBACK" &&
    session.state === BotState.INICIO &&
    !ctx.pendingPrompt &&
    isHowToQuestion(trimmedMessage)
  ) {
    const docsReply = await answerFromDocs(trimmedMessage);
    if (docsReply) {
      await BotSessionManager.saveSession(session, BotState.INICIO, ctx);
      await BotSessionManager.createMessage(session.id, "bot", docsReply);
      return {
        sessionId: session.id,
        message: docsReply,
        state: BotState.INICIO,
        context: ctx,
      };
    }
  }

  // 3. Verifica redirecionamento explícito
  const isContextualAvailabilityQuestion =
    session.state === BotState.COLETANDO_HORARIO &&
    nlu.intent === "CONSULTAR" &&
    isAvailableTimesQuestion(trimmedMessage);
  const isContextualDateAnswer =
    session.state === BotState.COLETANDO_DATA &&
    nlu.intent === "CONSULTAR" &&
    !/\b(?:agenda|agendamento|agendamentos|reserva|reservas|compromisso|compromissos)\b/.test(
      normalizedMessage,
    ) &&
    Boolean(parsePortugueseDate(trimmedMessage, { timeZone: ctx.timeZone }));
  const isExplicitIntent =
    !isCollectingTicket &&
    !isContextualAvailabilityQuestion &&
    !isContextualDateAnswer &&
    !isContextualTimeAnswer &&
    ["AGENDAR", "ALTERAR", "CANCELAR", "CONSULTAR", "SUPORTE"].includes(
      nlu.intent,
    );
  let shouldRedirectToInicio = false;
  if (isExplicitIntent) {
    if (nlu.intent === "AGENDAR") {
      const schedulingStates: BotSessionState[] = [
        BotState.COLETANDO_SERVICO,
        BotState.COLETANDO_DATA,
        BotState.COLETANDO_HORARIO,
        BotState.SELECIONANDO_PROFISSIONAL,
        BotState.CONFIRMACAO,
      ];
      const isContinuingCurrentBooking =
        ctx.pendingAction === "CREATE" &&
        schedulingStates.includes(session.state);
      const requestedService = nlu.entities.service
        ? normalizeText(nlu.entities.service)
        : "";
      const currentServiceTitle = ctx.serviceName
        ? normalizeText(ctx.serviceName)
        : "";
      const currentSubcategory = ctx.serviceSubcategoryName
        ? normalizeText(ctx.serviceSubcategoryName)
        : "";
      const currentCategory = ctx.serviceCategoryName
        ? normalizeText(ctx.serviceCategoryName)
        : "";

      const matchesCurrent =
        (currentServiceTitle.length > 0 &&
          (currentServiceTitle.includes(requestedService) ||
            requestedService.includes(currentServiceTitle))) ||
        (currentSubcategory.length > 0 &&
          (currentSubcategory.includes(requestedService) ||
            requestedService.includes(currentSubcategory))) ||
        (currentCategory.length > 0 &&
          (currentCategory.includes(requestedService) ||
            requestedService.includes(currentCategory)));

      const isGenericOrDate =
        requestedService.length <= 2 ||
        /^(?:uma?|o|a|para|dia|dias|semana|proxima|prox)$/.test(requestedService) ||
        Boolean(parsePortugueseDate(trimmedMessage, { timeZone: ctx.timeZone }));

      const requestsDifferentService =
        requestedService.length > 0 &&
        !isGenericOrDate &&
        (currentServiceTitle.length === 0 || !matchesCurrent);

      shouldRedirectToInicio =
        !isContinuingCurrentBooking || requestsDifferentService;
    } else {
      // Cancelar, alterar, consultar ou pedir suporte representam uma nova ação explícita;
      // portanto também interrompem confirmações e pedidos de ID anteriores.
      shouldRedirectToInicio = true;
    }
  }

  if (shouldRedirectToInicio) {
    session.state = BotState.INICIO;
    session.context = {};
    // Um novo pedido não deve manter o vínculo com o agendamento que estava
    // sendo acompanhado antes da mudança de intenção.
    session.appointment_id = null;
  }

  // 4. Roteia para o handler correspondente
  let result;
  try {
    result = await BotMessageRouter.route(
      session.state as BotState,
      trimmedMessage,
      nlu,
      session,
      userId,
      selectedTimeIso,
    );
  } catch (error) {
    logError("Bot: erro inesperado no roteamento de mensagem", error, {
      userId,
      sessionId: session.id,
      state: session.state,
    });
    result = {
      reply:
        "Desculpe, ocorreu um erro inesperado. Por favor, tente novamente.",
      nextState: session.state,
      contextUpdate: {},
    };
  }

  // Dúvida de uso que a busca de serviço não resolveu ("como chamar um
  // profissional?", "como virar profissional?"). O NLU costuma ler essas
  // perguntas como pedido de agendamento e a busca recebe só a palavra
  // extraída, então a checagem usa a mensagem original: com página na
  // documentação, ela responde e a conversa volta ao início.
  if (result.serviceSearchOutcome === "NOT_FOUND" && isHowToQuestion(trimmedMessage)) {
    const docsReply = await answerFromDocs(trimmedMessage);
    if (docsReply) {
      session.context = {};
      result = { reply: docsReply, nextState: BotState.INICIO, contextUpdate: {} };
    }
  }

  // 5. Salva resposta do bot no histórico
  await BotSessionManager.createMessage(session.id, "bot", result.reply);

  // 6. Atualiza contexto e estado final
  const mergedContext: BotSessionContext = {
    ...(session.context ?? {}),
    ...result.contextUpdate,
    timeZone: ctx.timeZone,
  };

  let finalState = result.nextState;
  let finalStatus = session.status;
  let finalEndedAt = session.ended_at;

  if (result.appointmentId) {
    mergedContext.appointmentId = result.appointmentId;
  }
  if (result.finalize) {
    finalStatus = "completed";
    finalEndedAt = new Date();
  }

  // Se finalizou e transicionou para INICIO na mesma rota, cuida do encerramento e inicializa nova sessão
  if (
    result.nextState === BotState.FINALIZADO ||
    (result.finalize && result.nextState === BotState.INICIO)
  ) {
    session.status = "completed";
    session.ended_at = new Date();
    await session.save();

    const newSession = await BotSessionManager.getOrCreateSession(
      userId,
      authSessionId,
      session.channel,
    );
    await BotSessionManager.createMessage(newSession.id, "bot", result.reply);

    return {
      sessionId: newSession.id,
      message: result.reply,
      state: BotState.INICIO,
      context: {},
    };
  }

  session.status = finalStatus;
  session.ended_at = finalEndedAt;
  await BotSessionManager.saveSession(
    session,
    finalState,
    mergedContext,
    result.appointmentId,
  );

  return {
    sessionId: session.id,
    message: result.reply,
    state: finalState,
    context: mergedContext,
  };
}

export async function getSessionHistory(
  sessionId: number,
  userId: number,
): Promise<BotSessionHistory> {
  const history = await BotSessionManager.getHistoryBySessionId(
    sessionId,
    userId,
  );
  if (!history) {
    throw new Error(
      "Histórico de sessão não encontrado ou não pertence a este usuário",
    );
  }
  return history;
}

/** Returns the latest conversation owned by the authenticated user. */
export async function getActiveSessionHistory(
  userId: number,
): Promise<BotSessionHistory | null> {
  return BotSessionManager.getHistory(userId);
}
