import { randomUUID } from 'node:crypto';
import type { ApiName, PaseoAgentInfo, PaseoRequest, PaseoSnapshot, PaseoView, PaseoWorkspaceInfo } from '@meetless/api';
import type { Id } from '@meetless/core';
import { ApiError, type ApiDeps, type Handler } from './frame';
import { optString, reqString } from './fields';

/**
 * Needs ↔ Paseo workspaces (2026-12-07): a need has zero or more workspaces bound; each workspace's
 * sessions are what was done for it. Per user, in their settings doc under `paseo`: the plugin's last
 * snapshot of the daemon, the bindings, and create requests the plugin picks up (it runs the Paseo
 * CLI next to the daemon, then reports the new workspace, which gets bound).
 */
interface Stored {
  snap?: PaseoSnapshot & { at: string };
  binds?: Record<Id, Record<Id, string[]>>;
  reqs?: PaseoRequest[];
}

const MAX_WS = 300;
const MAX_AGENTS = 40;
const STATUSES = new Set(['initializing', 'idle', 'running', 'error', 'closed']);
const WKS = /^[\w-]{1,64}$/;
const FAILED_KEEP_MS = 24 * 3600_000;

/**
 * The plugin pushes its snapshot every 30 s and after events; most pushes change nothing, and each
 * write rewrites the whole settings doc. So (2026-12-25): an unchanged snapshot is not written, only
 * when it was last seen is kept here; a changed one is written at most once per SNAP_WRITE_MS per
 * user, and a later write carries the last one. Until then `load` reads the newer snapshot from here.
 */
const SNAP_WRITE_MS = 60_000;
interface SnapMem {
  seen: Map<Id, string>;
  pending: Map<Id, PaseoSnapshot>;
  wrote: Map<Id, number>;
  timers: Map<Id, ReturnType<typeof setTimeout>>;
}
const snapMem = new WeakMap<object, SnapMem>();
function mem(deps: ApiDeps): SnapMem {
  let m = snapMem.get(deps.accounts);
  if (!m) snapMem.set(deps.accounts, (m = { seen: new Map(), pending: new Map(), wrote: new Map(), timers: new Map() }));
  return m;
}

/** JSON with object keys sorted (the stored doc comes back from jsonb in another key order). */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x,
  );
}

function snapKey(s: PaseoSnapshot | undefined): string {
  if (!s) return '';
  const { at: _at, ...rest } = s as PaseoSnapshot & { at?: string };
  return stable(rest);
}

async function load(deps: ApiDeps, userId: Id) {
  const doc = (await deps.accounts.userSettings(userId)) ?? {};
  let cur = (doc.paseo && typeof doc.paseo === 'object' ? doc.paseo : {}) as Stored;
  const m = mem(deps);
  const pending = m.pending.get(userId);
  const seen = m.seen.get(userId);
  const base = pending ?? cur.snap;
  if (base && seen) {
    const stored = cur.snap?.at ?? '';
    cur = { ...cur, snap: { ...base, at: seen > stored ? seen : stored } };
  }
  const save = (next: Stored) => deps.accounts.putUserSettings(userId, { ...doc, paseo: next });
  return { cur, save };
}

function member(deps: ApiDeps, userId: Id, projectId: Id) {
  if (!deps.service.readable(userId).has(projectId)) throw new ApiError('NOT_A_MEMBER');
}

function view(s: Stored, projectId: Id): PaseoView {
  const now = Date.now();
  return {
    serverId: s.snap?.serverId ?? null,
    webBase: s.snap?.webBase ?? null,
    at: s.snap?.at ?? null,
    workspaces: s.snap?.workspaces ?? [],
    home: s.snap?.homes?.[projectId] ?? [],
    binds: s.binds?.[projectId] ?? {},
    requests: (s.reqs ?? []).filter((r) => r.projectId === projectId && (!r.error || now - Date.parse(r.at) < FAILED_KEEP_MS)),
  };
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

function cleanSnap(raw: Record<string, unknown>): PaseoSnapshot {
  const ws = Array.isArray(raw.workspaces) ? raw.workspaces.slice(0, MAX_WS) : [];
  const workspaces: PaseoWorkspaceInfo[] = ws
    .map((x) => (x ?? {}) as Record<string, unknown>)
    .filter((w) => typeof w.id === 'string' && WKS.test(w.id))
    .map((w) => ({
      id: w.id as string,
      title: str(w.title, 120),
      cwd: str(w.cwd, 400),
      project: str(w.project, 120),
      agents: (Array.isArray(w.agents) ? w.agents.slice(0, MAX_AGENTS) : [])
        .map((a) => (a ?? {}) as Record<string, unknown>)
        .filter((a) => typeof a.id === 'string' && WKS.test(a.id))
        .map(
          (a): PaseoAgentInfo => ({
            id: a.id as string,
            title: typeof a.title === 'string' ? a.title.slice(0, 200) : null,
            status: (typeof a.status === 'string' && STATUSES.has(a.status) ? a.status : 'idle') as PaseoAgentInfo['status'],
            attention: a.attention === true,
            updatedAt: typeof a.updatedAt === 'string' ? a.updatedAt.slice(0, 40) : null,
          }),
        ),
    }));
  const homes: Record<Id, string[]> = {};
  if (raw.homes && typeof raw.homes === 'object')
    for (const [k, v] of Object.entries(raw.homes as Record<string, unknown>).slice(0, 200))
      if (Array.isArray(v)) homes[k.slice(0, 64)] = v.filter((x): x is string => typeof x === 'string' && WKS.test(x)).slice(0, 50);
  const base = str(raw.webBase, 300).replace(/\/+$/, '');
  if (base && !/^https?:\/\//.test(base)) throw new ApiError('BAD_REQUEST', { field: 'webBase' });
  return { serverId: str(raw.serverId, 64), webBase: base, workspaces, homes };
}

function setBind(s: Stored, projectId: Id, needId: Id, wks: string, on: boolean): Stored {
  const proj = { ...(s.binds?.[projectId] ?? {}) };
  const list = (proj[needId] ?? []).filter((x) => x !== wks);
  if (on) list.push(wks);
  if (list.length) proj[needId] = list;
  else delete proj[needId];
  return { ...s, binds: { ...(s.binds ?? {}), [projectId]: proj } };
}

export const PASEO_HANDLERS: Partial<{ [K in ApiName]: Handler<K> }> = {
  'paseo.overview': async ({ p, deps }) => {
    const { cur } = await load(deps, p.userId);
    const readable = deps.service.readable(p.userId);
    const ws = new Map((cur.snap?.workspaces ?? []).map((w) => [w.id, w]));
    const byProject: Record<Id, { waiting: number; running: number; lastAt: string | null }> = {};
    const pids = new Set([...Object.keys(cur.snap?.homes ?? {}), ...Object.keys(cur.binds ?? {})]);
    for (const pid of pids) {
      if (!readable.has(pid)) continue;
      const ids = new Set([...(cur.snap?.homes?.[pid] ?? []), ...Object.values(cur.binds?.[pid] ?? {}).flat()]);
      let waiting = 0;
      let running = 0;
      let lastAt: string | null = null;
      for (const id of ids)
        for (const a of ws.get(id)?.agents ?? []) {
          if (a.attention) waiting++;
          else if (a.status === 'running' || a.status === 'initializing') running++;
          if (a.updatedAt && (!lastAt || a.updatedAt > lastAt)) lastAt = a.updatedAt;
        }
      byProject[pid] = { waiting, running, lastAt };
    }
    return { byProject };
  },
  'paseo.get': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    member(deps, p.userId, projectId);
    return view((await load(deps, p.userId)).cur, projectId);
  },
  'paseo.bind': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    member(deps, p.userId, projectId);
    const needId = reqString(req.needId, 'needId');
    const wks = reqString(req.workspaceId, 'workspaceId');
    if (!WKS.test(wks)) throw new ApiError('BAD_REQUEST', { field: 'workspaceId' });
    if (!deps.service.current.needs[needId] || deps.service.current.needs[needId]!.projectId !== projectId) throw new ApiError('NOT_FOUND', { field: 'needId' });
    const { cur, save } = await load(deps, p.userId);
    const next = setBind(cur, projectId, needId, wks, req.on !== false);
    await save(next);
    return view(next, projectId);
  },
  'paseo.create': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    member(deps, p.userId, projectId);
    const needId = reqString(req.needId, 'needId');
    const need = deps.service.current.needs[needId];
    if (!need || need.projectId !== projectId) throw new ApiError('NOT_FOUND', { field: 'needId' });
    const title = reqString(req.title, 'title').trim().slice(0, 120) || `${need.code} ${need.title}`.slice(0, 120);
    const cwd = optString(req.cwd, 'cwd');
    const { cur, save } = await load(deps, p.userId);
    const r: PaseoRequest = {
      id: `pr-${randomUUID().slice(0, 8)}`,
      projectId,
      needId,
      needCode: need.code,
      needTitle: need.title,
      title,
      cwd: cwd ? cwd.slice(0, 400) : null,
      worktree: req.worktree === true,
      startAgent: req.startAgent !== false,
      link: `meetless://${projectId}/${need.code}`,
      at: new Date().toISOString(),
      error: null,
    };
    const next = { ...cur, reqs: [...(cur.reqs ?? []).slice(-30), r] };
    await save(next);
    return view(next, projectId);
  },
  'paseo.createProject': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    member(deps, p.userId, projectId);
    const proj = deps.service.current.projects[projectId]!;
    const cwd = reqString(req.cwd, 'cwd').trim();
    if (!/^~?\/[^\0]{1,300}$/.test(cwd) || cwd.includes('..')) throw new ApiError('BAD_REQUEST', { field: 'cwd' });
    const { cur, save } = await load(deps, p.userId);
    const r: PaseoRequest = {
      id: `pr-${randomUUID().slice(0, 8)}`,
      projectId,
      needId: '',
      needCode: '',
      needTitle: proj.name,
      title: (reqString(req.title, 'title').trim() || proj.name).slice(0, 120),
      cwd,
      worktree: false,
      startAgent: req.startAgent === true,
      mkdir: true,
      link: `meetless://${projectId}`,
      at: new Date().toISOString(),
      error: null,
    };
    const next = { ...cur, reqs: [...(cur.reqs ?? []).slice(-30), r] };
    await save(next);
    return view(next, projectId);
  },
  'paseo.dismiss': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    member(deps, p.userId, projectId);
    const id = reqString(req.requestId, 'requestId');
    const { cur, save } = await load(deps, p.userId);
    const next = { ...cur, reqs: (cur.reqs ?? []).filter((r) => r.id !== id) };
    await save(next);
    return view(next, projectId);
  },
  'paseo.agentSnapshot': async ({ p, req, deps }) => {
    const snap = cleanSnap(req as unknown as Record<string, unknown>);
    const m = mem(deps);
    const userId = p.userId;
    const at = new Date().toISOString();
    m.seen.set(userId, at);
    const { cur, save } = await load(deps, userId);
    if (snapKey(snap) !== snapKey(cur.snap)) {
      const wait = (m.wrote.get(userId) ?? 0) + SNAP_WRITE_MS - Date.now();
      if (wait <= 0) {
        m.pending.delete(userId);
        await save({ ...cur, snap: { ...snap, at } });
        m.wrote.set(userId, Date.now());
      } else {
        m.pending.set(userId, snap);
        if (!m.timers.has(userId)) {
          const t = setTimeout(() => {
            m.timers.delete(userId);
            const last = m.pending.get(userId);
            if (!last) return;
            void load(deps, userId)
              .then(async (l) => {
                await l.save({ ...l.cur, snap: { ...last, at: m.seen.get(userId) ?? new Date().toISOString() } });
                m.wrote.set(userId, Date.now());
                if (m.pending.get(userId) === last) m.pending.delete(userId);
              })
              .catch(() => undefined);
          }, wait);
          t.unref?.();
          m.timers.set(userId, t);
        }
      }
    }
    const binds: Record<Id, string[]> = {};
    for (const [pid, byNeed] of Object.entries(cur.binds ?? {})) {
      // Needs since deleted no longer hold their workspaces.
      const ids = Object.entries(byNeed).filter(([nid]) => deps.service.current.needs[nid]).flatMap(([, w]) => w);
      if (ids.length) binds[pid] = [...new Set(ids)];
    }
    return { binds };
  },
  'paseo.agentRequests': async ({ p, deps }) => {
    const { cur } = await load(deps, p.userId);
    return { items: (cur.reqs ?? []).filter((r) => !r.error) };
  },
  'paseo.agentDone': async ({ p, req, deps }) => {
    const id = reqString(req.requestId, 'requestId');
    const { cur, save } = await load(deps, p.userId);
    const r = (cur.reqs ?? []).find((x) => x.id === id);
    if (!r) return { ok: true };
    const wks = optString(req.workspaceId, 'workspaceId');
    let next: Stored;
    if (wks && WKS.test(wks) && !r.needId) {
      next = { ...cur, reqs: (cur.reqs ?? []).filter((x) => x.id !== id) };
    } else if (wks && WKS.test(wks)) {
      next = setBind({ ...cur, reqs: (cur.reqs ?? []).filter((x) => x.id !== id) }, r.projectId, r.needId, wks, true);
    } else {
      const error = (optString(req.error, 'error') ?? 'failed').slice(0, 300);
      next = { ...cur, reqs: (cur.reqs ?? []).map((x) => (x.id === id ? { ...x, error, at: new Date().toISOString() } : x)) };
    }
    await save(next);
    return { ok: true };
  },
};
