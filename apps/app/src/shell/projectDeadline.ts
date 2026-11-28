import { currentDeadline, daysBetween, progressCard, type Id, type Round, type State } from '@meetless/core';

/**
 * The project's deadline line (header meta, the 项目 list): core's progressCard, except that a span
 * round (a period, not a deadline) is never the deadline (core's currentDeadline). Then it shows the next real one, without
 * the 外部需求 a/b of the span.
 */
export function projectDeadline(s: State, projectId: Id, today: string): { round: Round | null; daysLeft: number | null; ext: { done: number; total: number } | null } {
  const pc = progressCard(s, projectId, today);
  if (pc.round && !pc.round.span) return { round: pc.round, daysLeft: pc.daysLeft, ext: { done: pc.done, total: pc.ext } };
  const r = currentDeadline(s, projectId);
  return { round: r, daysLeft: r ? daysBetween(today, r.due) : null, ext: null };
}
