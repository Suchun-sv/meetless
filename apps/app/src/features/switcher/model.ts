import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import PinyinMatch from 'pinyin-match';
import type { NavPrefs } from '@meetless/api';
import { currentDeadline, type Id, type State } from '@meetless/core';
import { useApp } from '@/state';

/*
 * ⌘L 切换器 (switcher-v1): the caller's groups and recent projects (nav.* routes, one shared copy),
 * every project's Paseo state (paseo.overview), the open/closed state, and search ranking.
 */
type RawApi = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; code: string }>;

const EMPTY: NavPrefs = { groups: [], collapsed: [], recent: [], lastTemplate: null, needDefaults: {} };
let prefs: NavPrefs | null = null;
let overview: Record<Id, { waiting: number; running: number; lastAt: string | null }> = {};
let apiNow: RawApi | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pending: Partial<NavPrefs> = {};
const queued: Id[] = [];
const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

/** The groups agreed on 2026-12-10, seeded once by project name when the caller has none. */
const SEED: { name: string; match: RegExp }[] = [
  { name: '论文', match: /论文|certain answer/i },
  { name: '课程', match: /课程|PPT制作/ },
  { name: '审稿', match: /审稿|期刊|Tutorial/i },
  { name: '实习与工作', match: /实习|采访|^Meetless$/ },
  { name: '个人', match: /行程|滑雪|驾照/ },
];

async function load() {
  if (!apiNow) return;
  const [n, o] = await Promise.all([apiNow('nav.get', {}), apiNow('paseo.overview', {})]);
  if (o.ok) overview = (o.data as { byProject: typeof overview }).byProject;
  // Changes made before the load (a visit on start) are not lost: unsaved ones win.
  if (n.ok) prefs = { ...EMPTY, ...(n.data as NavPrefs), ...pending };
  for (const id of queued.splice(0)) nav.visit(id);
  notify();
}

/** The agreed groups, by project name, once the caller has projects and no group holds any. */
function seed(live: State, me: Id) {
  if (!prefs || prefs.groups.some((g) => g.projectIds.length)) return;
  const mine = Object.values(live.projects).filter((p) => !p.archived && !p.sample && p.memberIds.includes(me));
  if (!mine.length) return;
  setPrefs({ groups: SEED.map((g, i) => ({ id: `g${i + 1}`, name: g.name, projectIds: mine.filter((p) => g.match.test(p.name)).map((p) => p.id) })) });
}

function setPrefs(patch: Partial<NavPrefs>) {
  prefs = { ...(prefs ?? EMPTY), ...patch };
  pending = { ...pending, ...patch };
  notify();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const body = pending;
    pending = {};
    void apiNow?.('nav.set', body as Record<string, unknown>);
  }, 800);
}

export const nav = {
  get: () => prefs ?? EMPTY,
  set: setPrefs,
  /** The project was entered: it goes to the top of 最近. */
  visit(projectId: Id) {
    // Before the first load a visit waits: applied to the saved list, not to an empty one.
    if (!prefs) return void queued.push(projectId);
    const p = prefs;
    if (p.recent[0]?.projectId === projectId) return;
    setPrefs({ recent: [{ projectId, at: new Date().toISOString() }, ...p.recent.filter((r) => r.projectId !== projectId)].slice(0, 30) });
  },
  toggleGroup(id: string) {
    const c = (prefs ?? EMPTY).collapsed;
    setPrefs({ collapsed: c.includes(id) ? c.filter((x) => x !== id) : [...c, id] });
  },
  /** Puts a project in the named group (made if missing), out of any other. */
  place(projectId: Id, groupName: string | null) {
    const gs = (prefs ?? EMPTY).groups.map((g) => ({ ...g, projectIds: g.projectIds.filter((x) => x !== projectId) }));
    if (groupName) {
      const g = gs.find((x) => x.name === groupName);
      if (g) g.projectIds.push(projectId);
      else gs.push({ id: `g${Date.now().toString(36)}`, name: groupName, projectIds: [projectId] });
    }
    setPrefs({ groups: gs });
  },
  overview: () => overview,
  refreshOverview: async () => {
    const o = await apiNow?.('paseo.overview', {});
    if (o?.ok) {
      overview = (o.data as { byProject: typeof overview }).byProject;
      notify();
    }
  },
};

/** Loads the prefs once per session; keeps the api fresh. */
export function useNav(): NavPrefs | null {
  const { api, live, me } = useApp();
  apiNow = api as unknown as RawApi;
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !me) return;
    started.current = true;
    if (!loading) loading = load();
  }, [me]);
  const value = useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => prefs,
    () => prefs,
  );
  const count = Object.keys(live.projects).length;
  useEffect(() => seed(live, me), [value, count]); // eslint-disable-line react-hooks/exhaustive-deps
  return value;
}
let loading: Promise<void> | null = null;
export function useOverview() {
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => overview,
    () => overview,
  );
  return overview;
}

// --- open / closed -------------------------------------------------------------------------------

export type SwitcherMode = { kind: 'cycle' } | { kind: 'search' } | { kind: 'needs'; projectId: Id } | { kind: 'newProject'; name: string } | { kind: 'newNeed'; projectId: Id; title: string };
let open: SwitcherMode | null = null;
const openSubs = new Set<() => void>();
export const switcher = {
  open(m: SwitcherMode = { kind: 'search' }) {
    open = m;
    openSubs.forEach((f) => f());
  },
  close() {
    open = null;
    openSubs.forEach((f) => f());
  },
  isOpen: () => open !== null,
  /** ⌥Tab again while open (a key that reached a page, forwarded): move the selection. */
  step(d: 1 | -1) {
    stepSubs.forEach((f) => f(d));
  },
};
const stepSubs = new Set<(d: 1 | -1) => void>();
export function onStep(f: (d: 1 | -1) => void) {
  stepSubs.add(f);
  return () => void stepSubs.delete(f);
}
export function useSwitcher(): SwitcherMode | null {
  return useSyncExternalStore(
    (f) => (openSubs.add(f), () => void openSubs.delete(f)),
    () => open,
    () => open,
  );
}

// --- project facts -------------------------------------------------------------------------------

const DAY = 86_400_000;
/** Last activity: entered, a need's work, an input, a Paseo session. */
export function lastActivity(live: State, p: NavPrefs, projectId: Id): number {
  let t = Date.parse(p.recent.find((r) => r.projectId === projectId)?.at ?? '') || 0;
  for (const w of Object.values(live.work)) if (w.projectId === projectId) t = Math.max(t, Date.parse(w.recordedAt) || 0);
  for (const i of Object.values(live.inputs)) if (i.projectId === projectId) t = Math.max(t, Date.parse(i.date) || 0);
  const ov = overview[projectId];
  if (ov?.lastAt) t = Math.max(t, Date.parse(ov.lastAt) || 0);
  return t;
}
/** 7 天未活动: no visit, work, input or session for 7 days, no session waiting or running, and no deadline within the coming month or the past week. */
export function isIdle(live: State, p: NavPrefs, projectId: Id, now = Date.now()): boolean {
  const ov = overview[projectId];
  if (ov && (ov.waiting || ov.running)) return false;
  const due = currentDeadline(live, projectId)?.due;
  if (due) {
    const d = (Date.parse(due) - now) / DAY;
    if (d > -7 && d < 30) return false;
  }
  return now - lastActivity(live, p, projectId) > 7 * DAY;
}

export type Due = { text: string; tone: 'danger' | 'urgent' | 'muted' } | null;
export function dueOf(live: State, projectId: Id, today: string, t: (k: string, v?: Record<string, unknown>) => string): Due {
  const r = currentDeadline(live, projectId);
  if (!r?.due) return null;
  const d = Math.round((Date.parse(r.due) - Date.parse(today)) / DAY);
  if (d < 0) return { text: t('sw.overdue', { n: -d }), tone: 'danger' };
  if (d === 0) return { text: t('sw.today'), tone: 'urgent' };
  return { text: r.due.slice(5), tone: 'muted' };
}

// --- search ------------------------------------------------------------------------------------

export type Hit = { score: number; range: [number, number] | null; via: string | null };
/** Original prefix > substring > pinyin (initials or full) > word prefix in English > subsequence. */
export function match(q: string, text: string): Hit | null {
  const query = q.trim().toLowerCase();
  if (!query) return { score: 0, range: null, via: null };
  const low = text.toLowerCase();
  if (low.startsWith(query)) return { score: 100, range: [0, query.length - 1], via: null };
  const at = low.indexOf(query);
  if (at >= 0) return { score: /[\s\-_/]/.test(low[at - 1] ?? '') ? 85 : 80, range: [at, at + query.length - 1], via: null };
  if (/^[a-z]+$/.test(query) && /[一-鿿]/.test(text)) {
    const r = PinyinMatch.match(text, query);
    if (r) return { score: 60, range: r, via: query };
  }
  let i = 0;
  for (const ch of low) if (ch === query[i]) i++;
  if (i === query.length && query.length >= 2) return { score: 20, range: null, via: null };
  return null;
}

/** 设置 › 新建项目, with its defaults: a Paseo project in ~/projects, an agent reading the brief. */
export const NEW_PROJECT_DEFAULT = { paseo: true, root: '~/projects', agent: true };
export function newProjectPrefs(p: NavPrefs | null) {
  return { ...NEW_PROJECT_DEFAULT, ...(p?.newProject ?? {}) };
}

/** A filesystem-friendly folder name: spaces to '-', no slashes; Chinese kept. */
export const slug = (name: string) => name.trim().replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '-').slice(0, 60) || 'project';

export function useSwitcherApi() {
  const { api } = useApp();
  return useCallback((name: string, input: Record<string, unknown>) => (api as unknown as RawApi)(name, input), [api]);
}
