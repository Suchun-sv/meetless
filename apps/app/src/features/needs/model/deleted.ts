/**
 * Deleting a need (mobile-v2-delete D7/D8), per S2's routes: need.delete (cascade or not),
 * need.restore within 30 days, and the project's deleted-needs list. Plus the after-delete toast's
 * store (the project page shows it with 撤销).
 */
import { useSyncExternalStore } from 'react';
import type { Id } from '@meetless/core';

export interface DeletedNeedCard {
  id: Id;
  code: string;
  kind: 'ext' | 'hyp';
  title: string;
  /** The status it had before deletion. */
  status: string;
  parentId: Id | null;
  deletedAt: string;
  deletedBy: Id;
  /** Deleted together with its hypotheses and sub-needs (`with`). */
  cascade: boolean;
  with: { id: Id; code: string; kind: 'ext' | 'hyp'; title: string }[];
  restoreUntil: string;
}

type R<T> = { ok: true; data: T } | { ok: false; code: string; details?: unknown };
/** The app's `api`, loosely typed until the delete routes are in @meetless/api. */
export type ApiFn = (name: string, input: Record<string, unknown>) => Promise<R<unknown>>;

export class DeleteError extends Error {}

async function call<T>(api: ApiFn, name: string, input: Record<string, unknown>): Promise<T> {
  const r = await api(name, input);
  if (!r.ok) throw new DeleteError(r.code);
  return r.data as T;
}

export const deleteNeed = (api: ApiFn, projectId: Id, needId: Id, cascade: boolean) => call<{ deleted: Id[] }>(api, 'need.delete', { projectId, needId, cascade });
export const restoreNeed = (api: ApiFn, projectId: Id, needId: Id) => call<{ restored: Id[] }>(api, 'need.restore', { projectId, needId });
export const deletedNeeds = (api: ApiFn, projectId: Id) => call<{ needs: DeletedNeedCard[] }>(api, 'needs.deleted', { projectId });

// ---------------------------------------------------------------- the after-delete toast (D8)

export interface DeleteToast {
  projectId: Id;
  needId: Id;
  text: string;
  at: number;
}

let current: DeleteToast | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function showDeleteToast(t: Omit<DeleteToast, 'at'>): void {
  current = { ...t, at: Date.now() };
  emit();
}

export function clearDeleteToast(): void {
  current = null;
  emit();
}

export function useDeleteToast(): DeleteToast | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
    () => current,
  );
}
