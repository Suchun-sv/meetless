import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import type { Workbench, WorkLayout, WorkLink, WorkLinkInput, WorkLinkKind, WorkPane } from '@meetless/api';
import type { Id } from '@meetless/core';
import { useApp } from '@/state';

/*
 * 工作台 (workbench-v3): the project's workspace (Gleeok's panes, each with its own tabs) under the
 * Meetless layer. Links are the user's own (workbench.* routes); managed ones come from the Paseo
 * plugin. A tab is a link id; the layout says which pane holds it.
 */

type RawApi = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; code: string }>;

export const PANE_NAMES = ['AI区', '草稿区', '产出区'];
export const MAX_PANES = 3;

export function useWorkbench(projectId: Id | null) {
  const { api: apiNow } = useApp();
  // The app context's `api` is a new function on every sync update: read it through a ref, or each
  // update would refetch and, clearing the data meanwhile, unmount (reload) every page of the workspace.
  const apiRef = useRef(apiNow);
  apiRef.current = apiNow;
  const api = useCallback(((name: string, input: Record<string, unknown>) => (apiRef.current as unknown as RawApi)(name, input)) as unknown as typeof apiNow, []);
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
  // Links the plugin changed (a project's folder moved) arrive without a restart: read again on focus
  // and every 2 minutes.
  useEffect(() => {
    if (!projectId || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const again = () => void reload();
    window.addEventListener('focus', again);
    const t = setInterval(again, 120_000);
    return () => {
      window.removeEventListener('focus', again);
      clearInterval(t);
    };
  }, [projectId, reload]);
  const shownFor = useRef<Id | null>(null);
  useEffect(() => {
    // Cleared only when the project changes; a refetch keeps the pages up.
    if (shownFor.current !== projectId) setData(null);
    shownFor.current = projectId;
    void reload();
  }, [reload, projectId]);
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
  // Layout changes are saved shortly after the last one (dragging a divider sends one).
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveLayout = useCallback(
    (layout: WorkLayout) => {
      setData((d) => (d ? { ...d, layout } : d));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        if (projectId) void (api as unknown as RawApi)('workbench.setLayout', { projectId, layout });
      }, 600);
    },
    [api, projectId],
  );
  return { data, error, reload, saveOwn, saveLayout };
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

/** Where a link with no pane yet goes: Paseo to the first, code to the second, pages to the last shown. */
function homePane(kind: WorkLinkKind, visible: number): number {
  if (kind === 'paseo') return 0;
  if (kind === 'code') return Math.min(1, visible - 1);
  return visible - 1;
}

/** The stored layout made whole: three panes, unknown tabs dropped, every link placed once. */
export function reconcile(links: WorkLink[], stored: WorkLayout | null): Required<WorkLayout> {
  const ids = new Set(links.map((l) => l.id));
  const panes: WorkPane[] = Array.from({ length: MAX_PANES }, (_, i) => {
    const p = stored?.panes[i];
    const tabs = (p?.tabs ?? []).filter((t) => ids.has(t));
    return { id: p?.id ?? `p${i}`, name: p?.name || PANE_NAMES[i]!, tabs, active: p?.active && tabs.includes(p.active) ? p.active : (tabs[0] ?? null), flex: p?.flex ?? 1 };
  });
  const visible = Math.max(1, Math.min(MAX_PANES, stored?.visible ?? MAX_PANES));
  const closed = (stored?.closed ?? []).filter((id) => ids.has(id));
  const placed = new Set([...panes.flatMap((p) => p.tabs), ...closed]);
  for (const l of links) {
    if (placed.has(l.id)) continue;
    const p = panes[homePane(l.kind, visible)]!;
    p.tabs.push(l.id);
    p.active ??= l.id;
  }
  return { panes, visible, closed };
}

/* The Meetless layer's state (wide screens): full (Meetless over everything), rail or side (the workspace shows). */
export type LayerMode = 'full' | 'rail' | 'side';
const KEY = 'meetless.layer';
/** back: where full returns to; fromWs: full was entered from the workspace (Esc goes back only then). */
let state: { mode: LayerMode; back: 'rail' | 'side'; fromWs: boolean } = { mode: 'full', back: 'rail', fromWs: false };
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
export const layer = {
  get: () => state,
  /** ⌘⇧M: into full, or back to where it was. */
  toggleFull: () => (state.mode === 'full' ? set({ mode: state.back, fromWs: false }) : set({ mode: 'full', back: state.mode, fromWs: true })),
  /** Esc in full: back to the workspace (only when it came from there). */
  back: () => state.mode === 'full' && state.fromWs && set({ mode: state.back, fromWs: false }),
  /** ⌘\\: rail ⇄ side (from full, straight to side). */
  toggleSide: () => set(state.mode === 'side' ? { mode: 'rail' } : { mode: 'side', fromWs: false }),
  set: (mode: LayerMode) =>
    state.mode === mode ? undefined : set(mode === 'full' ? { mode, back: state.mode === 'full' ? state.back : state.mode, fromWs: true } : { mode, fromWs: false }),
};
export function useLayer() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => state,
    () => state,
  );
}

/**
 * The workspaces kept mounted (at most `max`), in a fixed order: a <webview> whose element moves among
 * its siblings reloads (a flash, and the page starts over), so a project is never moved; when room is
 * needed the least recently used one leaves.
 */
export function keepMounted(order: string[], used: string[], pid: string, max = 3): { order: string[]; used: string[] } {
  const u = [pid, ...used.filter((x) => x !== pid)];
  if (order.includes(pid)) return { order, used: u };
  if (order.length < max) return { order: [...order, pid], used: u };
  const drop = [...order].sort((a, b) => u.indexOf(b) - u.indexOf(a))[0]!;
  return { order: order.map((x) => (x === drop ? pid : x)), used: u.filter((x) => x !== drop) };
}

/** Shortcut names shared by the window keydown handler and the desktop's webview forwarding. */
export type WsShortcut = 'toggleFull' | 'toggleSide' | 'back' | 'pane1' | 'pane2' | 'pane3' | 'maximize' | 'focusExpand' | 'cols2' | 'cols3' | 'switcher' | 'cycle' | 'cycleBack';
const MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform ?? '');
/** Linux (not Android): Alt+Tab is free there (niri binds Super+Tab), so it steps as well as Alt+Q. */
const LINUX = typeof navigator !== 'undefined' && /Linux/.test(navigator.platform ?? '') && !/Android/.test(navigator.userAgent ?? '');
/** Matches a keydown (window, or one forwarded from a webview) to a workspace shortcut. */
export function matchShortcut(e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }): WsShortcut | null {
  // Alt+Tab-like project cycling: ⌥Tab on macOS (⌘Tab is the system's), Alt+Tab or Alt+Q on Linux,
  // Alt+Q on Windows (Windows keeps Alt+Tab).
  const tab = e.code === 'Tab' || e.key === 'Tab';
  if (e.altKey && !e.metaKey && !e.ctrlKey && (MAC ? tab : e.code === 'KeyQ' || (LINUX && tab))) return e.shiftKey ? 'cycleBack' : 'cycle';
  const primary = MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!primary) return null;
  const code = e.code ?? '';
  if (e.shiftKey && !e.altKey && (code === 'KeyM' || e.key.toLowerCase() === 'm')) return 'toggleFull';
  if (!e.shiftKey && !e.altKey && (code === 'Backslash' || e.key === '\\')) return 'toggleSide';
  if (!e.shiftKey && !e.altKey && code === 'KeyL') return 'switcher';
  if (e.altKey && !e.shiftKey && code === 'KeyZ') return 'maximize';
  if (e.altKey && !e.shiftKey && code === 'KeyF') return 'focusExpand';
  if (!e.shiftKey && !e.altKey && /^Digit[123]$/.test(code)) return `pane${code.slice(5)}` as WsShortcut;
  return null;
}
export const PRIMARY = MAC ? '⌘' : 'Ctrl+';

/** Listeners for pane shortcuts (the focused project's workspace registers one). */
const paneSubs = new Set<(s: WsShortcut) => void>();
export const wsShortcuts = {
  emit: (s: WsShortcut) => paneSubs.forEach((f) => f(s)),
  on: (f: (s: WsShortcut) => void) => {
    paneSubs.add(f);
    return () => void paneSubs.delete(f);
  },
};

export function useLinkMap(links: WorkLink[]) {
  return useMemo(() => new Map(links.map((l) => [l.id, l])), [links]);
}

/*
 * Workspace preferences of this device (Gleeok keeps them per device too): address bars collapsed (by
 * pane id), focus expand, and the panes moved out to their own window (by project). Shared with those
 * windows through localStorage and its storage event.
 */
const WS_KEY = 'meetless.ws';
/**
 * slots: pane index → when its own window last said it is open (a heartbeat, so a crashed window gives
 * the pane back). As in Gleeok, a window owns a slot, not a project's pane: it shows that pane of
 * `current`, the project the main window's workspace is on.
 */
type WsPrefs = { collapsedBars: string[]; focusExpand: boolean; slots: Record<string, number>; current: string | null };
let prefs: WsPrefs = { collapsedBars: [], focusExpand: false, slots: {}, current: null };
const readPrefs = () => {
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') prefs = { ...prefs, ...JSON.parse(localStorage.getItem(WS_KEY) ?? '{}') };
  } catch {
    /* defaults */
  }
};
readPrefs();
const prefSubs = new Set<() => void>();
if (Platform.OS === 'web' && typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key !== WS_KEY) return;
    readPrefs();
    prefSubs.forEach((f) => f());
  });
function setPrefs(f: (p: WsPrefs) => WsPrefs) {
  readPrefs();
  prefs = f(prefs);
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') localStorage.setItem(WS_KEY, JSON.stringify(prefs));
  } catch {
    /* not kept */
  }
  prefSubs.forEach((g) => g());
}
export const wsPrefs = {
  toggleBar: (paneId: string) => setPrefs((p) => ({ ...p, collapsedBars: p.collapsedBars.includes(paneId) ? p.collapsedBars.filter((x) => x !== paneId) : [...p.collapsedBars, paneId] })),
  toggleFocus: () => setPrefs((p) => ({ ...p, focusExpand: !p.focusExpand })),
  detach: (i: number) => setPrefs((p) => ({ ...p, slots: { ...(p.slots ?? {}), [i]: Date.now() } })),
  attach: (i: number) =>
    setPrefs((p) => {
      const slots = { ...(p.slots ?? {}) };
      delete slots[i];
      return { ...p, slots };
    }),
  /** The main window's workspace project (its pane windows follow it). */
  setCurrent: (projectId: string) => prefs.current !== projectId && setPrefs((p) => ({ ...p, current: projectId })),
};
export function useWsPrefs(): WsPrefs {
  return useSyncExternalStore(
    (f) => {
      prefSubs.add(f);
      return () => prefSubs.delete(f);
    },
    () => prefs,
    () => prefs,
  );
}

/** Pane indexes now in a window of their own (heard from in the last 30 s). */
export function detachedPanes(p: WsPrefs, now: number): number[] {
  return Object.entries(p.slots ?? {})
    .filter(([, at]) => typeof at === 'number' && now - at < 30_000)
    .map(([i]) => Number(i));
}

/** macOS desktop: the window has no title bar (hiddenInset); the rail is wider for the traffic lights. */
export const MAC_INSET =
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  (((window as unknown as { meetlessShell?: { host?: string; platform?: string } }).meetlessShell?.host === 'electron' &&
    (window as unknown as { meetlessShell?: { platform?: string } }).meetlessShell?.platform === 'darwin') ||
    // Layout checks elsewhere (no Mac at hand): the macOS chrome in any browser.
    (() => {
      try {
        return localStorage.getItem('meetless.debug.macChrome') === '1';
      } catch {
        return false;
      }
    })());
export const RAIL_W = 56;
/** workbench-v5 plan A: on the macOS desktop a 40px strip on the canvas holds the traffic lights and the window controls. */
export const TOP_STRIP = MAC_INSET ? 40 : 0;

/** Where the window can be dragged by (no title bar): the rail, the sidebar, the top bar, the tab rows. */
let dragCss = false;
export function injectDragCss() {
  if (dragCss || !MAC_INSET || typeof document === 'undefined') return;
  dragCss = true;
  const el = document.createElement('style');
  el.textContent = `
[data-testid="top-strip"],[data-testid="meetless-rail"],[data-testid="sidebar-shell"],[data-testid="topbar"],.ws-tabs{-webkit-app-region:drag}
.ws-peek{-webkit-app-region:no-drag}
[data-testid="top-strip"] *,[data-testid="meetless-rail"] *,[data-testid="sidebar-shell"] *,[data-testid="topbar"] *,.ws-tabs>*{-webkit-app-region:no-drag}
.ws-root.satellite .ws-tabs{padding-left:76px}
.ws-root.mac:not(.satellite) .ws-panes{padding-top:0}
`;
  document.head.appendChild(el);
}

/** The shown workspace's column count, for the top strip's 二栏 / 三栏 (published by the active workspace). */
let wsCols = { visible: 3, maxed: false };
const colSubs = new Set<() => void>();
export function publishCols(v: { visible: number; maxed: boolean }) {
  if (v.visible === wsCols.visible && v.maxed === wsCols.maxed) return;
  wsCols = v;
  colSubs.forEach((f) => f());
}
export function useCols() {
  return useSyncExternalStore(
    (f) => {
      colSubs.add(f);
      return () => colSubs.delete(f);
    },
    () => wsCols,
    () => wsCols,
  );
}

/** Open a page in the project's workspace (a need's Paseo workspace); no listener = no workspace here. */
/** `pane`: which pane (0 AI区, 1 草稿区, 2 产出区; default the focused one); `label`: the tab's name (also how a file tab is found again). */
export type WsOpenReq = { projectId: string; url: string; pane?: number; label?: string };
const openSubs = new Set<(v: WsOpenReq) => void>();
export const wsOpen = {
  has: () => openSubs.size > 0,
  emit: (v: WsOpenReq) => openSubs.forEach((f) => f(v)),
  on: (f: (v: WsOpenReq) => void) => {
    openSubs.add(f);
    return () => void openSubs.delete(f);
  },
};

/**
 * Open workspaces (2026-12-11): a project's workspace, once opened, stays loaded (also across a
 * restart) until the user closes it. Slots keep their place (a closed one leaves a hole the next
 * project fills): a webview moved among its siblings would reload.
 */
const OPEN_KEY = 'meetless.ws.open';
let openSlots: (string | null)[] = (() => {
  try {
    const v = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') : [];
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' || x === null).slice(0, 40) : [];
  } catch {
    return [];
  }
})();
const openWsSubs = new Set<() => void>();
function saveOpen(next: (string | null)[]) {
  while (next.length && next[next.length - 1] === null) next.pop();
  openSlots = next;
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
  openWsSubs.forEach((f) => f());
}
/** When each open workspace was last shown (for keeping only the recent ones loaded). */
const USED_KEY = 'meetless.ws.used';
let usedAt: Record<string, number> = (() => {
  try {
    return typeof localStorage !== 'undefined' ? (JSON.parse(localStorage.getItem(USED_KEY) ?? '{}') as Record<string, number>) : {};
  } catch {
    return {};
  }
})();
const saveUsed = () => {
  try {
    localStorage.setItem(USED_KEY, JSON.stringify(usedAt));
  } catch {
    /* not kept */
  }
};
/** 设置 › 常开工作区: how many recent projects keep their workspace loaded (0 = all). */
const KEEP_KEY = 'meetless.ws.keep';
export const KEEP_CHOICES = [3, 5, 8, 0] as const;
let keep: number = (() => {
  try {
    const v = Number(typeof localStorage !== 'undefined' ? (localStorage.getItem(KEEP_KEY) ?? 5) : 5);
    return Number.isFinite(v) && v >= 0 ? v : 5;
  } catch {
    return 5;
  }
})();
const keepSubs = new Set<() => void>();
export const keepPref = {
  get: () => keep,
  set(n: number) {
    keep = n;
    try {
      localStorage.setItem(KEEP_KEY, String(n));
    } catch {
      /* not kept */
    }
    keepSubs.forEach((f) => f());
  },
};
export function useKeepPref(): number {
  return useSyncExternalStore(
    (f) => (keepSubs.add(f), () => void keepSubs.delete(f)),
    () => keep,
    () => keep,
  );
}
/** A workspace not among the `keep` most recent and unused this long is unloaded (reopens on return). */
const IDLE_MS = 60 * 60_000;
export const openWs = {
  isOpen: (pid: string) => openSlots.includes(pid),
  touch(pid: string) {
    usedAt = { ...usedAt, [pid]: Date.now() };
    saveUsed();
  },
  /** Unloads workspaces beyond the most recent `keep` that have been idle an hour; never the current one. */
  prune(current: string | null, now = Date.now()) {
    if (!keep) return;
    const open = openSlots.filter((x): x is string => !!x);
    // Workspaces open from before this was kept count as just used (nothing unloads at once).
    if (open.some((x) => usedAt[x] === undefined)) {
      for (const x of open) usedAt[x] ??= now;
      saveUsed();
    }
    const ranked = [...open].sort((a, b) => (usedAt[b] ?? 0) - (usedAt[a] ?? 0));
    const stay = new Set([...(current ? [current] : []), ...ranked.filter((x) => x !== current).slice(0, Math.max(0, keep - (current ? 1 : 0)))]);
    const drop = open.filter((x) => !stay.has(x) && now - (usedAt[x] ?? 0) > IDLE_MS);
    if (drop.length) saveOpen(openSlots.map((x) => (x && drop.includes(x) ? null : x)));
  },
  open(pid: string) {
    if (openSlots.includes(pid)) return;
    const hole = openSlots.indexOf(null);
    saveOpen(hole >= 0 ? openSlots.map((x, i) => (i === hole ? pid : x)) : [...openSlots, pid]);
  },
  close(pid: string) {
    if (openSlots.includes(pid)) saveOpen(openSlots.map((x) => (x === pid ? null : x)));
  },
};
export function useOpenWs(): (string | null)[] {
  return useSyncExternalStore(
    (f) => (openWsSubs.add(f), () => void openWsSubs.delete(f)),
    () => openSlots,
    () => openSlots,
  );
}

/**
 * Idle code pages sleep (2026-12-12): a code-server tab not shown for this many minutes is unloaded
 * (its extension host on the server then ends after code-server's reconnection grace) and stays
 * unloaded until the user wakes it. 0 = never. Per device.
 */
const SLEEP_KEY = 'meetless.ws.codeSleep';
export const CODE_SLEEP_CHOICES = [0, 10, 30, 60] as const;
let codeSleep: number = (() => {
  try {
    const v = Number(typeof localStorage !== 'undefined' ? (localStorage.getItem(SLEEP_KEY) ?? 30) : 30);
    return Number.isFinite(v) && v >= 0 ? v : 30;
  } catch {
    return 30;
  }
})();
const sleepSubs = new Set<() => void>();
export const codeSleepPref = {
  get: () => codeSleep,
  set(m: number) {
    codeSleep = m;
    try {
      localStorage.setItem(SLEEP_KEY, String(m));
    } catch {
      /* private mode */
    }
    sleepSubs.forEach((f) => f());
  },
};
export function useCodeSleep(): number {
  return useSyncExternalStore(
    (f) => (sleepSubs.add(f), () => void sleepSubs.delete(f)),
    () => codeSleep,
    () => codeSleep,
  );
}
