/**
 * Trava de antecedencia minima para criar ou reagendar um atendimento.
 *
 * TEMPORARIAMENTE DESATIVADA: com `false`, qualquer horario futuro pode ser
 * agendado (horarios que ja passaram continuam bloqueados). Para reativar,
 * troque para `true` aqui e em `src/lib/booking.ts` do app.
 */
export const ADVANCE_LOCK_ENABLED = false;

/** Antecedencia exigida, em horas, quando a trava esta ativa. */
export const ADVANCE_LOCK_HOURS = 12;

/** Antecedencia minima aplicada de fato, em horas (0 com a trava desligada). */
export const MIN_ADVANCE_HOURS = ADVANCE_LOCK_ENABLED ? ADVANCE_LOCK_HOURS : 0;
