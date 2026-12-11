import type { Id } from '@meetless/core';

/** Phones have no workspace layer (the 工作台 is /p/:pid/work). */
export function WorkspaceHost(_: { projectIds: (Id | null)[]; current: Id | null; shown: boolean; only?: number }) {
  return null;
}
