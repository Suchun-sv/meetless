import { useSyncExternalStore } from 'react';

/** B5's toast after a commit, shown on B1: the result line, 撤销 and 去看看; the card it highlights. */
export interface DoneToast {
  materialId: string;
  text: string;
  projectIds: string[];
  at: number;
  /** Where 去看看 goes when not the project's 需求 (a reference: the project's 上下文). */
  lookHref?: string;
  /** Items the commit left under no deadline: the amber 「这 N 条没有截止」 line and 「设截止」. */
  undated?: { n: number; projectId: string };
  /** Replaces 撤销 / 去看看 (delete toasts: 撤销 = restore, or 重做 after a swipe undo). */
  action?: { label: string; run: () => void | Promise<void> };
}

let current: DoneToast | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function showDoneToast(t: Omit<DoneToast, 'at'>): void {
  current = { ...t, at: Date.now() };
  emit();
}

export function clearDoneToast(): void {
  current = null;
  emit();
}

export function useDoneToast(): DoneToast | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
    () => current,
  );
}
