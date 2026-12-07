import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { PaseoView, PaseoWorkspaceInfo } from '@meetless/api';
import type { Id } from '@meetless/core';
import { useApp } from '@/state';

/*
 * Needs ↔ Paseo workspaces (paseo.* routes): one shared copy per project, refetched every 10 s while
 * shown (every 3 s while a create request is pending), so the need sheet and the board agree.
 */
type RawApi = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; code: string }>;

const cache = new Map<Id, PaseoView>();
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

export function usePaseo(projectId: Id) {
  const { api: apiNow } = useApp();
  const apiRef = useRef(apiNow as unknown as RawApi);
  apiRef.current = apiNow as unknown as RawApi;
  const data = useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => cache.get(projectId) ?? null,
    () => cache.get(projectId) ?? null,
  );
  const call = useCallback(
    async (name: string, input: Record<string, unknown>): Promise<string | null> => {
      const r = await apiRef.current(name, { projectId, ...input });
      if (!r.ok) return r.code;
      cache.set(projectId, r.data as PaseoView);
      notify();
      return null;
    },
    [projectId],
  );
  const pending = (data?.requests ?? []).some((r) => !r.error);
  useEffect(() => {
    void call('paseo.get', {});
    const t = setInterval(() => void call('paseo.get', {}), pending ? 3_000 : 10_000);
    return () => clearInterval(t);
  }, [call, pending]);
  return {
    data,
    bind: (needId: Id, workspaceId: string, on: boolean) => call('paseo.bind', { needId, workspaceId, on }),
    create: (input: { needId: Id; title: string; cwd?: string; worktree: boolean; startAgent: boolean }) => call('paseo.create', input),
    dismiss: (requestId: string) => call('paseo.dismiss', { requestId }),
  };
}

export function wsUrl(v: PaseoView, wks: string, agentId?: string): string | null {
  if (!v.webBase || !v.serverId) return null;
  return `${v.webBase}/h/${v.serverId}/workspace/${wks}${agentId ? `?open=agent:${encodeURIComponent(agentId)}` : ''}`;
}

export type WsState = 'attention' | 'running' | 'idle' | 'gone';
/** The workspace's state as one word: waiting on you, working, or quiet (gone = not in the snapshot). */
export function wsState(w: PaseoWorkspaceInfo | undefined): WsState {
  if (!w) return 'gone';
  if (w.agents.some((a) => a.attention)) return 'attention';
  if (w.agents.some((a) => a.status === 'running' || a.status === 'initializing')) return 'running';
  return 'idle';
}

export function lastActive(w: PaseoWorkspaceInfo): string | null {
  return w.agents.reduce<string | null>((m, a) => (a.updatedAt && (!m || a.updatedAt > m) ? a.updatedAt : m), null);
}

/** For the picker: this project's workspaces first, then the most recently active. */
export function pickOrder(v: PaseoView): PaseoWorkspaceInfo[] {
  const home = new Set(v.home);
  return [...v.workspaces].sort((a, b) => Number(home.has(b.id)) - Number(home.has(a.id)) || (lastActive(b) ?? '').localeCompare(lastActive(a) ?? ''));
}

/** Folders to create in: this project's first, then other recent ones. */
export function folders(v: PaseoView): string[] {
  const out: string[] = [];
  const home = new Set(v.home);
  // Another project's worktrees are not offered; this project's folder is, even when it is one.
  for (const w of pickOrder(v)) if (w.cwd && (home.has(w.id) || !w.cwd.includes('/.paseo/worktrees/')) && !out.includes(w.cwd)) out.push(w.cwd);
  return out.slice(0, 6);
}
