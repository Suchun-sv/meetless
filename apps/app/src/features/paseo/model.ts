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
/** One poller per project however many rows, sheets and tabs read it. */
const pollers = new Map<Id, { users: number; timer: ReturnType<typeof setTimeout> | null; api: RawApi }>();

async function fetchNow(projectId: Id, api: RawApi, name = 'paseo.get', input: Record<string, unknown> = {}): Promise<string | null> {
  const r = await api(name, { projectId, ...input });
  if (!r.ok) return r.code;
  cache.set(projectId, r.data as PaseoView);
  notify();
  return null;
}

function schedule(projectId: Id) {
  const p = pollers.get(projectId);
  if (!p) return;
  const pending = (cache.get(projectId)?.requests ?? []).some((r) => !r.error);
  p.timer = setTimeout(async () => {
    const q = pollers.get(projectId);
    if (!q) return;
    await fetchNow(projectId, q.api).catch(() => null);
    schedule(projectId);
  }, pending ? 3_000 : 10_000);
}

export function usePaseo(projectId: Id) {
  const { api: apiNow } = useApp();
  const apiRef = useRef(apiNow as unknown as RawApi);
  apiRef.current = apiNow as unknown as RawApi;
  const data = useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => cache.get(projectId) ?? null,
    () => cache.get(projectId) ?? null,
  );
  useEffect(() => {
    const api: RawApi = (n, i) => apiRef.current(n, i);
    const p = pollers.get(projectId);
    if (p) p.users++;
    else {
      pollers.set(projectId, { users: 1, timer: null, api });
      void fetchNow(projectId, api).then(() => schedule(projectId));
    }
    return () => {
      const q = pollers.get(projectId);
      if (!q) return;
      if (--q.users <= 0) {
        if (q.timer) clearTimeout(q.timer);
        pollers.delete(projectId);
      }
    };
  }, [projectId]);
  const call = useCallback((name: string, input: Record<string, unknown>) => fetchNow(projectId, apiRef.current, name, input), [projectId]);
  return {
    data,
    bind: (needId: Id, workspaceId: string, on: boolean) => call('paseo.bind', { needId, workspaceId, on }),
    create: (input: { needId: Id; title: string; cwd?: string; worktree: boolean; startAgent: boolean }) => call('paseo.create', input),
    dismiss: (requestId: string) => call('paseo.dismiss', { requestId }),
  };
}

/** The workspace id in a Paseo workspace page address. */
export function wksOf(url: string): string | null {
  return /\/workspace\/([\w-]+)/.exec(url)?.[1] ?? null;
}

/** needId → its bound workspaces' combined state, for list rows. */
export function needState(v: PaseoView | null, needId: Id): { state: WsState; sessions: number } | null {
  const ids = v?.binds[needId];
  if (!v || !ids?.length) return null;
  const ws = ids.map((id) => v.workspaces.find((w) => w.id === id));
  const states = ws.map(wsState);
  const state: WsState = states.includes('attention') ? 'attention' : states.includes('running') ? 'running' : states.includes('idle') ? 'idle' : 'gone';
  return { state, sessions: ws.reduce((n, w) => n + (w?.agents.length ?? 0), 0) };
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
