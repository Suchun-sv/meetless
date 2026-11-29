import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import type { Workbench, WorkLink, WorkLinkInput, WorkLinkKind } from '@meetless/api';
import type { Id } from '@meetless/core';
import { useApp } from '@/state';

/*
 * 工作台 (from Gleeok's project workspace): the project's Paseo workspace, code-server and any page,
 * opened next to the project instead of in another app. Links are the user's own (workbench.* routes);
 * the managed ones come from the Paseo plugin.
 */

type RawApi = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; code: string }>;

export function useWorkbench(projectId: Id | null) {
  const { api } = useApp();
  const [data, setData] = useState<Workbench | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    if (!projectId) return;
    const r = await (api as unknown as RawApi)('workbench.get', { projectId });
    if (r.ok) {
      setData(r.data as Workbench);
      setError(null);
    } else setError(r.code);
  }, [api, projectId]);
  useEffect(() => {
    setData(null);
    void reload();
  }, [reload]);
  const saveOwn = useCallback(
    async (links: (WorkLinkInput & { id?: string })[]): Promise<{ error: string } | { data: Workbench }> => {
      if (!projectId) return { error: 'BAD_REQUEST' };
      const r = await (api as unknown as RawApi)('workbench.set', { projectId, links });
      if (!r.ok) return { error: r.code };
      setData(r.data as Workbench);
      return { data: r.data as Workbench };
    },
    [api, projectId],
  );
  return { data, error, reload, saveOwn };
}

/** Guesses a link's kind from its address (Paseo workspace, code-server folder, else a page). */
export function kindOf(url: string): WorkLinkKind {
  if (/\/h\/[^/]+\/workspace\//.test(url)) return 'paseo';
  if (/[?&]folder=/.test(url)) return 'code';
  return 'web';
}

export function ownLinks(w: Workbench | null): WorkLink[] {
  return (w?.links ?? []).filter((l) => !l.managed);
}

/* The pane's open flag and width (wide screens), kept across reloads on web. */
const KEY = 'meetless.workbench';
let state: { open: boolean; width: number } = { open: false, width: 560 };
try {
  if (Platform.OS === 'web' && typeof localStorage !== 'undefined') state = { ...state, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
} catch {
  /* defaults */
}
const subs = new Set<() => void>();
function set(next: Partial<typeof state>) {
  state = { ...state, ...next };
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* not kept */
  }
  for (const f of subs) f();
}
export const workbenchUi = {
  toggle: () => set({ open: !state.open }),
  setOpen: (open: boolean) => set({ open }),
  setWidth: (width: number) => set({ width: Math.round(Math.max(320, Math.min(1400, width))) }),
};
export function useWorkbenchUi() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => state,
  );
}
