import type { DeletedNeed, Id, State } from '@meetless/core';

const DAYS_30 = 30 * 24 * 60 * 60 * 1000;

/**
 * A project's 最近删除 needs as the ⋯ menu counts them: one per deletion (a cascade's hypotheses and
 * sub-needs ride with their root), deleted within the last 30 days, newest first.
 */
export function recentlyDeletedNeeds(s: State, projectId: Id, now = Date.now()): DeletedNeed[] {
  return Object.values(s.deletedNeeds ?? {})
    .filter((d) => d.projectId === projectId && d.deleted.rootId === null && now - Date.parse(d.deleted.at) < DAYS_30)
    .sort((a, b) => b.deleted.seq - a.deleted.seq);
}
