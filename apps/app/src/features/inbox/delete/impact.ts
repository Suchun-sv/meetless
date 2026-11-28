import { noDots, type Need, type State } from '@meetless/core';
import type { Translator } from '@meetless/i18n';
import type { InboxItem, InboxMaterial } from '../model/api';

/*
 * D4 「撤销并删除」 without the server's preview (inbox.undoPreview, which RemoveSheet asks first):
 * what undoing a committed material does to each item, worked out from its items and the live record:
 *   删除    a need or hypothesis the material created;
 *   还原    an existing need it revised (`revNeedId`), or a deadline it moved (`conflict`);
 *   还原    an item merged into an existing need (`duplicateOf`): the need loses what was merged in.
 * A created need that was edited since (its status moved on) gets an amber warning; a need it
 * revised or merged into that is no longer in the project shows grey 「已不在项目里」. Created items
 * are matched by title, so no match does not mean the need is gone.
 */

export type ImpactAction = 'delete' | 'restore' | 'unmerge';

export interface ImpactRow {
  key: string;
  code: string | null;
  text: string;
  action: ImpactAction;
  gone: boolean;
  projectId: string | null;
}

export interface Impact {
  rows: ImpactRow[];
  projects: number;
  warnings: string[];
}

const START: Record<string, string> = { ext: 'todo', hyp: 'untested' };

/**
 * The need a created item became. The commit keeps the item's id as the extract id and the material's
 * title as the source, so match on those; a `needId` on the item (if the server sends one) wins, and a
 * same-title need in the project is the last resort.
 */
function createdNeed(live: State, it: InboxItem, projectIds: string[], title: string): Need | undefined {
  if (typeof it.needId === 'string' && live.needs[it.needId]) return live.needs[it.needId];
  const pids = it.projectId ? [it.projectId] : projectIds;
  const mine = Object.values(live.needs).filter((n) => pids.includes(n.projectId));
  return mine.find((n) => n.source?.extractId === it.id && n.source.ref === title) ?? mine.find((n) => n.title.trim() === it.text.trim());
}

export function undoImpact(t: Translator['t'], live: State, m: Pick<InboxMaterial, 'title' | 'items' | 'projectIds' | 'committed'>, fmtDay: (d: string) => string): Impact {
  const projectIds = (m.committed as { projectIds?: string[] } | null | undefined)?.projectIds ?? m.projectIds;
  const rows: ImpactRow[] = [];
  const warnings: string[] = [];
  for (const it of m.items) {
    const dup = typeof it.duplicateOf === 'string' ? live.needs[it.duplicateOf] : undefined;
    const revId = typeof it.revNeedId === 'string' ? it.revNeedId : undefined;
    const conflict = it.conflict as { needId?: string; old?: string | null } | undefined;
    if (it.duplicateOf) {
      rows.push({ key: it.id, code: dup?.code ?? null, text: dup ? noDots(dup.title) : noDots(it.text), action: 'unmerge', gone: !dup, projectId: dup?.projectId ?? null });
    } else if (revId || it.type === 'rev') {
      const n = revId ? live.needs[revId] : undefined;
      rows.push({ key: it.id, code: n?.code ?? null, text: noDots(it.text), action: 'restore', gone: !!revId && !n, projectId: n?.projectId ?? null });
    } else if (conflict?.needId) {
      const n = live.needs[conflict.needId];
      const text = conflict.old ? t('del.dueBack', { d: fmtDay(conflict.old) }) : noDots(it.text);
      rows.push({ key: it.id, code: n?.code ?? null, text, action: 'restore', gone: !n, projectId: n?.projectId ?? null });
    } else {
      const n = createdNeed(live, it, projectIds, m.title);
      rows.push({ key: it.id, code: n?.code ?? null, text: noDots(n?.title ?? it.text), action: 'delete', gone: false, projectId: n?.projectId ?? null });
      if (n && START[n.kind] && n.status !== START[n.kind]) warnings.push(t('del.changed', { code: n.code, status: t(`st.${n.status}`) }));
    }
  }
  const projects = new Set(rows.map((r) => r.projectId).filter(Boolean)).size || projectIds.length;
  return { rows, projects, warnings };
}
