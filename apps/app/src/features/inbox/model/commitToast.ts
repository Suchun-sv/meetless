import { noDots, type State } from '@meetless/core';
import type { Translator } from '@meetless/i18n';
import { routeToHref } from '@/state';
import type { CommitResult } from './api';
import type { DoneToast } from './toast';

/**
 * B5's message after a commit, saying what really happened: 「6 条放进 VarIntern实习，新建了 1 个截止
 * 12月1日」 (and 「改了 N 个截止」 when deadlines moved). Items left under no deadline get the amber
 * line under it (`undated`): they won't show in 我的 until they have one. A material added as a reference
 * says 「已加为 X 的上下文」 instead.
 */
export function commitToast(t: Translator['t'], live: State, fmtDay: (d: string) => string, materialId: string, r: CommitResult): Omit<DoneToast, 'at'> {
  const n = r.created + r.merged + (r.revised ?? 0);
  const name = (pid: string) => noDots(live.projects[pid]?.name ?? '');
  // A reference, not needs: 「已加为 X 的上下文」; 撤销 takes it back the same way.
  if (r.reference) {
    const pid = r.projectIds[0] ?? '';
    // 去看看: the project's 参考 (A4's /p/:pid/references).
    return { materialId, text: t('inb.toastRef', { p: name(pid) }), projectIds: r.projectIds, ...(pid ? { lookHref: String(routeToHref({ view: 'references', projectId: pid })) } : {}) };
  }
  let text = r.projectIds.length > 1 ? t('inb.toastProjects', { n, p: r.projectIds.length }) : t('inb.toastOne', { n, p: name(r.projectIds[0] ?? '') });
  const rounds = r.createdRounds ?? [];
  if (rounds.length) text += t('inb.toastRounds', { n: rounds.length, d: [...new Set(rounds.map((x) => x.due))].sort().map(fmtDay).join('、') });
  if (r.changedDue > 0) text = t('inb.toastDue', { what: text, d: r.changedDue });
  const undated = r.undatedItems ?? [];
  return {
    materialId,
    text,
    projectIds: r.projectIds,
    ...(undated.length ? { undated: { n: undated.length, projectId: r.projectIds[0] ?? '' } } : {}),
  };
}
