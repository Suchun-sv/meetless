import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE, type ReactNode } from 'react';
import type { WorkLayout, WorkLink } from '@meetless/api';
import type { Id } from '@meetless/core';
import { codeSleepPref, detachedPanes, kindOf, MAC_INSET, MAX_PANES, ownLinks, publishCols, reconcile, useLinkMap, useWorkbench, useWsPrefs, wsOpen, wsPrefs, wsShortcuts } from '../model';
import { injectWsCss } from './css';
import { WsIcon } from './icons';
import { WsFrame, type FrameHandle, type FrameState } from './WsFrame';
import { setCover } from './views';
import { useApp } from '@/state';
import { usePaseo, wksOf } from '../../paseo/model';

/*
 * The workspace layer (workbench-v3 W1), a port of Gleeok's panes: 1–3 cards side by side, each with
 * its tab strip (name, tabs, +), an address bar, and the page. Pages are frames in one layer over the
 * panes (moving a tab between panes never re-parents its frame, so it does not reload).
 */

type Layout = Required<WorkLayout>;
const PANES_AT = 'meetless.ws.panesAt';
const LAYOUT_BUMP = 'meetless.ws.layoutBump';
type Rect = { l: number; t: number; w: number; h: number };
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function normalizeUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^[a-z][\w+.-]*:\/\//i.test(s)) return s;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(s) || /^localhost(:\d+)?/.test(s)) return `${/^(localhost|127\.|100\.|192\.168\.|10\.)/.test(s) ? 'http' : 'https'}://${s}`;
  return null;
}
const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};
const favOf = (u: string) => {
  try {
    return `${new URL(u).origin}/favicon.ico`;
  } catch {
    return '';
  }
};

function Fav({ link }: { link: WorkLink }) {
  const [bad, setBad] = useState(false);
  if (link.kind === 'code')
    return (
      <span className="fav" style={{ display: 'grid', placeItems: 'center' }}>
        <WsIcon name="code" size={13} />
      </span>
    );
  if (bad) return <span className="fav none" />;
  return <img className="fav" src={favOf(link.url)} alt="" onError={() => setBad(true)} />;
}

export function WorkspaceHost({ projectIds, current, shown, only }: { projectIds: (Id | null)[]; current: Id | null; shown: boolean; only?: number }) {
  return (
    <>
      {projectIds.map((p, i) =>
        p === null ? (
          <div key={`hole-${i}`} style={{ display: 'none' }} />
        ) : (
        <div key={p} style={{ position: 'absolute', inset: 0, visibility: shown && p === current ? 'visible' : 'hidden', zIndex: p === current ? 1 : 0 }}>
          <Workspace projectId={p} active={shown && p === current} only={only} />
        </div>
        ),
      )}
    </>
  );
}

function Workspace({ projectId, active, only }: { projectId: Id; active: boolean; only?: number }) {
  injectWsCss();
  const { data, saveOwn, saveLayout, reload } = useWorkbench(projectId);
  const prefs = useWsPrefs();
  const satellite = only !== undefined;
  // Re-read every 15 s, so a pane whose window stopped answering comes back.
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (satellite) return;
    const t = setInterval(() => setTick(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [satellite]);
  const detached = satellite ? [] : detachedPanes(prefs, Math.max(tick, Date.now() - 1000));
  const links = useMemo(() => data?.links ?? [], [data]);
  const map = useLinkMap(links);
  // A Paseo tab shows its workspace's title and the needs it is bound to (N12).
  const { live: state } = useApp();
  const px = usePaseo(projectId).data;
  const paseoTag = useMemo(() => {
    const out = new Map<string, { title: string | null; codes: string[] }>();
    if (!px) return out;
    for (const l of links) {
      const w = l.kind === 'paseo' ? wksOf(l.url) : null;
      if (!w) continue;
      const codes = Object.entries(px.binds).filter(([, ids]) => ids.includes(w)).map(([nid]) => state.needs[nid]?.code).filter((c): c is string => !!c);
      out.set(l.id, { title: px.workspaces.find((x) => x.id === w)?.title || null, codes });
    }
    return out;
  }, [px, links, state.needs]);
  const base = useMemo(() => reconcile(links, data?.layout ?? null), [links, data?.layout]);
  const [live, setLive] = useState<Layout | null>(null);
  const L = live ?? base;
  const [focused, setFocused] = useState(0);
  const [maxed, setMaxed] = useState<number | null>(null);
  const [adding, setAdding] = useState<Record<string, boolean>>({});
  const [opened, setOpened] = useState<string[]>([]);
  const [fs, setFs] = useState<Record<string, FrameState>>({});
  const [gen, setGen] = useState<Record<string, number>>({});
  const [rects, setRects] = useState<Record<string, Rect>>({});
  const [drag, setDrag] = useState<{ tabId: string; from: number; x: number; y: number; target: number | null; out?: number | null } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [peek, setPeek] = useState<Record<string, boolean>>({});
  const root = useRef<HTMLDivElement>(null);
  const contentEls = useRef<Record<string, HTMLDivElement | null>>({});
  const cardEls = useRef<Record<number, HTMLElement | null>>({});
  const frames = useRef<Record<string, FrameHandle | null>>({});
  const peekTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Panes in their own window (拆到新窗口) are not shown here; this window keeps at least one.
  const here: number[] = satellite ? [only] : range(L.visible).filter((i) => !detached.includes(i));
  const kept = here.length ? here : [0];
  const slots = maxed !== null && kept.includes(maxed) ? [maxed] : kept;
  // A pane back from its window may have changed there: read the layout again.
  const detKey = detached.join(',');
  const prevDet = useRef(detKey);
  useEffect(() => {
    if (detKey.length < prevDet.current.length) void reload();
    prevDet.current = detKey;
  }, [detKey, reload]);
  const ready = data !== null;
  const empty = (i: number) => adding[L.panes[i]!.id] || !L.panes[i]!.active;

  // A page loads the first time its tab shows, and then stays (hidden) while others show.
  const shownTabs = slots.map((i) => (empty(i) ? null : L.panes[i]!.active)).filter((x): x is string => !!x);
  const shownKey = shownTabs.join(',');
  // Open workspaces load their shown pages in the background too (they stay open), except code pages
  // (code-server, heavy on the server): those load when their project shows, and a code page that
  // slept after being idle (asleep) waits for 恢复.
  const [asleep, setAsleep] = useState<string[]>([]);
  const isCode = (id: string) => map.get(id)?.kind === 'code';
  useEffect(() => {
    const want = shownTabs.filter((t) => !asleep.includes(t) && (active || !isCode(t)));
    setOpened((o) => (want.every((t) => o.includes(t)) ? o : [...o, ...want.filter((t) => !o.includes(t))]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, shownKey, asleep]);
  // Idle code pages sleep after 设置 › 代码页闲置休眠 minutes out of sight.
  const seenAt = useRef<Record<string, number>>({});
  const onNow = useRef<(id: string) => boolean>(() => false);
  useEffect(() => {
    if (satellite) return;
    const t = setInterval(() => {
      const mins = codeSleepPref.get();
      const now = Date.now();
      for (const id of opened) if (onNow.current(id) || seenAt.current[id] === undefined) seenAt.current[id] = now;
      if (!mins) return;
      const tired = opened.filter((id) => isCode(id) && !onNow.current(id) && now - (seenAt.current[id] ?? now) > mins * 60_000);
      if (!tired.length) return;
      setOpened((o) => o.filter((id) => !tired.includes(id)));
      setAsleep((a) => [...a, ...tired.filter((id) => !a.includes(id))]);
      for (const id of tired) delete seenAt.current[id];
    }, 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened, satellite]);
  const wake = (id: string) => {
    seenAt.current[id] = Date.now();
    setAsleep((a) => a.filter((x) => x !== id));
  };

  const measure = useCallback(() => {
    const r = root.current?.getBoundingClientRect();
    if (!r) return;
    const next: Record<string, Rect> = {};
    for (const [id, el] of Object.entries(contentEls.current)) {
      if (!el) continue;
      const b = el.getBoundingClientRect();
      next[id] = { l: b.left - r.left, t: b.top - r.top, w: b.width, h: b.height };
    }
    setRects((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);
  useLayoutEffect(measure);
  useEffect(() => {
    const ro = new ResizeObserver(() => measure());
    if (root.current) ro.observe(root.current);
    for (const el of Object.values(contentEls.current)) if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [measure, L.visible, maxed, shownKey]);

  const commit = useCallback((next: Layout) => saveLayout(next), [saveLayout]);
  const withPanes = (f: (panes: Layout['panes']) => void): Layout => {
    const panes = L.panes.map((p) => ({ ...p, tabs: [...p.tabs] }));
    f(panes);
    return { ...L, panes };
  };
  const focusPane = (i: number) => {
    setFocused(i);
    const t = L.panes[i]?.active;
    if (t && !empty(i)) frames.current[t]?.focus();
  };
  const activate = (i: number, tabId: string) => {
    setAdding((a) => ({ ...a, [L.panes[i]!.id]: false }));
    commit(withPanes((ps) => void (ps[i]!.active = tabId)));
    setFocused(i);
  };
  const closeTab = (i: number, tabId: string) => {
    const next = withPanes((ps) => {
      const p = ps[i]!;
      const at = p.tabs.indexOf(tabId);
      p.tabs.splice(at, 1);
      if (p.active === tabId) p.active = p.tabs[Math.min(at, p.tabs.length - 1)] ?? null;
    });
    // A tab from Paseo (自动) stays closed instead of coming back with the next sync.
    commit(map.get(tabId)?.managed ? { ...next, closed: [...(L.closed ?? []).filter((x) => x !== tabId), tabId] } : next);
  };
  const moveTab = (tabId: string, from: number, to: number) => {
    setAdding((a) => ({ ...a, [L.panes[to]!.id]: false }));
    commit(
      withPanes((ps) => {
        const f = ps[from]!;
        const at = f.tabs.indexOf(tabId);
        if (at >= 0) f.tabs.splice(at, 1);
        if (f.active === tabId) f.active = f.tabs[Math.min(at, f.tabs.length - 1)] ?? null;
        const t = ps[to]!;
        const ai = t.active ? t.tabs.indexOf(t.active) : -1;
        t.tabs.splice(ai + 1, 0, tabId);
        t.active = tabId;
      }),
    );
    setFocused(to);
  };
  const openHere = (i: number, id: string) => {
    const from = L.panes.findIndex((p) => p.tabs.includes(id));
    if (from === i) activate(i, id);
    else if (from >= 0) moveTab(id, from, i);
    else {
      setAdding((a) => ({ ...a, [L.panes[i]!.id]: false }));
      const next = withPanes((ps) => (ps[i]!.tabs.push(id), void (ps[i]!.active = id)));
      commit({ ...next, closed: (L.closed ?? []).filter((x) => x !== id) });
    }
  };
  const addLink = async (i: number, raw: string, label?: string, visible?: number): Promise<boolean> => {
    const url = normalizeUrl(raw);
    if (!url) return false;
    const before = new Set(links.map((l) => l.id));
    const r = await saveOwn([...ownLinks(data), { kind: kindOf(url), label: (label ?? hostOf(url)).slice(0, 60), url }]);
    if ('error' in r) return false;
    const added = r.data.links.find((l) => !before.has(l.id));
    if (added) {
      const next = reconcile(r.data.links, { ...L, visible: Math.max(L.visible, visible ?? 0), panes: L.panes.map((p, j) => (j === i ? { ...p, tabs: [...p.tabs, added.id], active: added.id } : p)) });
      setAdding((a) => ({ ...a, [L.panes[i]!.id]: false }));
      commit(next);
    }
    return true;
  };
  const removeLink = (id: string) => void saveOwn(ownLinks(data).filter((l) => l.id !== id));
  const setVisible = (n: number) => {
    setMaxed(null);
    commit({ ...L, visible: n });
  };

  // Shortcuts (window keydown, or forwarded from a webview by the desktop shell).
  useEffect(() => {
    if (!active) return;
    return wsShortcuts.on((s) => {
      if (s === 'maximize') setMaxed((m) => (m === null && slots.length > 1 ? focused : null));
      else if (s === 'focusExpand') wsPrefs.toggleFocus();
      else if (s === 'cols2' || s === 'cols3') setVisible(s === 'cols2' ? 2 : 3);
      else if (s.startsWith('pane')) {
        const i = Number(s.slice(4)) - 1;
        if (i < L.visible) {
          if (maxed !== null && maxed !== i) setMaxed(null);
          focusPane(i);
        }
      }
    });
  });
  // Pane windows: where this window's panes are on screen (for a tab dragged back in), and a reload
  // when a pane window moved a tab here.
  useEffect(() => {
    if (satellite || !active) return;
    const publish = () => {
      const panes = slots
        .map((i) => {
          const el = cardEls.current[i];
          if (!el) return null;
          const b = el.getBoundingClientRect();
          return { i, x: Math.round(window.screenX + b.left), y: Math.round(window.screenY + b.top), w: Math.round(b.width), h: Math.round(b.height) };
        })
        .filter(Boolean);
      try {
        const v = JSON.stringify({ pid: projectId, panes });
        if (localStorage.getItem(PANES_AT) !== v) localStorage.setItem(PANES_AT, v);
      } catch {
        /* not shared */
      }
    };
    publish();
    const t = detached.length ? setInterval(publish, 1000) : null;
    const onBump = (e: StorageEvent) => {
      if (e.key === LAYOUT_BUMP && e.newValue?.startsWith(`${projectId}:`)) void reload();
    };
    window.addEventListener('resize', publish);
    window.addEventListener('storage', onBump);
    return () => {
      if (t) clearInterval(t);
      window.removeEventListener('resize', publish);
      window.removeEventListener('storage', onBump);
    };
  });
  // A need's Paseo workspace or session (NeedPaseo): show its tab in the focused pane, adding it if new.
  useEffect(() => {
    if (satellite) return;
    return wsOpen.on((v) => {
      if (v.projectId !== projectId) return;
      const bare = (u: string) => u.split('?')[0]!.replace(/\/+$/, '');
      const file = /\/v1\/(open|view)\//.test(v.url);
      // A file link changes with each signing: the same file is its tab with the same name.
      const hit = links.find((l) => (file ? /\/v1\/(open|view)\//.test(l.url) && l.label === v.label : bare(l.url) === bare(v.url)));
      const want = v.pane !== undefined && v.pane < L.panes.length ? v.pane : null;
      const i = want ?? (slots.includes(focused) ? focused : (slots[0] ?? 0));
      const visible = Math.max(L.visible, i + 1);
      if (!hit) return void addLink(i, v.url, v.label, visible);
      // Into pane i (moved there if it sits elsewhere), shown, with the pane itself shown.
      const panes = L.panes.map((p) => ({ ...p, tabs: p.tabs.filter((x) => x !== hit.id || p === L.panes[i]) }));
      const to = panes[i]!;
      if (!to.tabs.includes(hit.id)) to.tabs.push(hit.id);
      to.active = hit.id;
      for (const p of panes) if (p !== to && p.active === hit.id) p.active = p.tabs[0] ?? null;
      setAdding((a) => ({ ...a, [to.id]: false }));
      setMaxed(null);
      commit({ ...L, visible, panes });
      setFocused(i);
      if (v.url !== hit.url) setTimeout(() => frames.current[hit.id]?.load(v.url), 300);
    });
  });
  // An iframe taking focus blurs the window: the pane it sits in becomes the focused one.
  useEffect(() => {
    if (!active) return;
    const onBlur = () =>
      setTimeout(() => {
        const id = document.activeElement?.getAttribute('data-ws-pane');
        const i = L.panes.findIndex((p) => p.id === id);
        if (i >= 0) setFocused(i);
      }, 0);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [active, L.panes]);

  // A pane window: a tab dragged out of it goes to the main window's pane under the pointer (the main
  // window publishes where its panes are on screen), else its first pane still in the main window.
  const outTarget = (ev: PointerEvent): number | null => {
    if (!satellite) return null;
    if (ev.clientX >= 0 && ev.clientY >= 0 && ev.clientX <= window.innerWidth && ev.clientY <= window.innerHeight) return null;
    let at: { pid: string; panes: { i: number; x: number; y: number; w: number; h: number }[] } | null = null;
    try {
      at = JSON.parse(localStorage.getItem(PANES_AT) ?? 'null');
    } catch {
      at = null;
    }
    const panes = at && at.pid === projectId ? at.panes : [];
    const hit = panes.find((r) => ev.screenX >= r.x && ev.screenX <= r.x + r.w && ev.screenY >= r.y && ev.screenY <= r.y + r.h);
    if (hit && hit.i !== only) return hit.i;
    return panes.find((r) => r.i !== only)?.i ?? (only === 0 ? 1 : 0);
  };
  const targetAt = (x: number, y: number, from: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest('[data-ws-idx]');
    const i = el ? Number(el.getAttribute('data-ws-idx')) : NaN;
    return Number.isFinite(i) && i !== from && slots.includes(i) ? i : null;
  };
  const startTabDrag = (e: RPE<HTMLDivElement>, i: number, tabId: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const sx = e.clientX;
    const sy = e.clientY;
    let started = false;
    let lastOut: number | null = null;
    const move = (ev: PointerEvent) => {
      lastOut = outTarget(ev);
      if (!started) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
        started = true;
        document.body.classList.add('ws-dragging');
      }
      setDrag({ tabId, from: i, x: ev.clientX, y: ev.clientY, target: targetAt(ev.clientX, ev.clientY, i), out: outTarget(ev) });
    };
    const finish = (ev: PointerEvent | null) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', esc, true);
      document.body.classList.remove('ws-dragging');
      if (!started) {
        if (ev) activate(i, tabId);
        return;
      }
      // Released outside the window, the release itself may not arrive (a cancel does): the last position counts.
      const out = ev ? outTarget(ev) : lastOut;
      const t = ev ? targetAt(ev.clientX, ev.clientY, i) : null;
      setDrag(null);
      if (out !== null) {
        moveTab(tabId, i, out);
        // The layout is saved shortly after; then the main window reads it again.
        setTimeout(() => localStorage.setItem(LAYOUT_BUMP, `${projectId}:${Date.now()}`), 1200);
      } else if (t !== null) moveTab(tabId, i, t);
    };
    const up = (ev: PointerEvent) => finish(ev);
    const cancel = () => finish(null);
    const esc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        lastOut = null;
        try {
          el.releasePointerCapture(e.pointerId);
        } catch {
          /* already released */
        }
        finish(null);
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', esc, true);
  };
  const startResize = (e: RPE<HTMLDivElement>, a: number, b: number) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.classList.add('active');
    const wa = cardEls.current[a]?.getBoundingClientRect().width ?? 0;
    const wb = cardEls.current[b]?.getBoundingClientRect().width ?? 0;
    const total = wa + wb;
    const sum = L.panes[a]!.flex + L.panes[b]!.flex;
    const sx = e.clientX;
    let latest: Layout = L;
    setResizing(true);
    document.body.classList.add('ws-resizing');
    const move = (ev: PointerEvent) => {
      const w = Math.max(220, Math.min(total - 220, wa + ev.clientX - sx));
      const ga = (sum * w) / total;
      latest = { ...L, panes: L.panes.map((p, j) => (j === a ? { ...p, flex: ga } : j === b ? { ...p, flex: sum - ga } : p)) };
      setLive(latest);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.classList.remove('active');
      document.body.classList.remove('ws-resizing');
      setResizing(false);
      commit(latest);
      setLive(null);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const equalize = () => commit({ ...L, panes: L.panes.map((p) => ({ ...p, flex: 1 })) });

  // Focus expand (⌘⌥F): the focused pane twice as wide.
  const fx = prefs.focusExpand && slots.length > 1 && !satellite;
  const weightOf = (i: number) => L.panes[i]!.flex * (fx && i === focused ? 2 : 1);
  const growOf = (i: number) => {
    const total = slots.reduce((s, j) => s + weightOf(j), 0) || 1;
    return (weightOf(i) * slots.length) / total;
  };
  const detach = (i: number) => {
    setMaxed(null);
    wsPrefs.detach(i);
    window.open(`/ws/${encodeURIComponent(projectId)}/${i}`, `ws-${projectId}-${i}`, 'popup,width=1100,height=900');
  };
  /** Gleeok's window buttons: maximize / restore, move to a new window; in a pane's own window, merge back. */
  const windowButtons = (i: number): ReactNode[] => {
    if (satellite)
      return [
        <button key="merge" title="合并回主窗口" onClick={() => window.close()}>
          <WsIcon name="min" size={14} />
        </button>,
      ];
    const out: ReactNode[] = [];
    if (kept.length > 1 || maxed === i)
      out.push(
        <button key="max" className={maxed === i ? 'on' : ''} title={maxed === i ? '还原，显示所有栏（⌘⌥Z）' : '最大化这一栏，其他栏暂时收起（⌘⌥Z）'} onClick={() => setMaxed((m) => (m === i ? null : i))}>
          <WsIcon name={maxed === i ? 'min' : 'max'} size={14} />
        </button>,
      );
    if (kept.length > 1)
      out.push(
        <button key="detach" title="拆到新窗口（可放到另一块屏幕）" onClick={() => detach(i)}>
          <WsIcon name="detach" size={14} />
        </button>,
      );
    return out;
  };
  const busy = drag !== null || resizing;
  // The top strip (macOS) shows this workspace's column count.
  useEffect(() => {
    if (active && !satellite) publishCols({ visible: L.visible, maxed: maxed !== null });
  }, [active, satellite, L.visible, maxed]);
  // Desktop: native pages would sit over the drag ghost and drop zones; their screenshots stand in.
  useEffect(() => {
    if (!active) return;
    setCover(`busy:${projectId}`, busy);
    return () => setCover(`busy:${projectId}`, false);
  }, [active, busy, projectId]);

  return (
    <div className={`ws-root${satellite ? ' satellite' : ''}${MAC_INSET ? ' mac' : ''}`} ref={root} data-testid="workspace">
      <div className={`ws-panes${resizing ? ' resizing' : ''}`}>
        {slots.flatMap((i, k) => {
          const p = L.panes[i]!;
          const cur = p.active ? map.get(p.active) : undefined;
          const isNew = empty(i);
          const code = !isNew && cur?.kind === 'code';
          const st = p.active ? fs[p.active] : undefined;
          const showPeek = code && !peek[p.id] && !drag;
          const last = k === slots.length - 1;
          const collapsed = prefs.collapsedBars.includes(p.id);
          const tools = windowButtons(i);
          const card = (
            <section
              key={p.id}
              ref={(el) => void (cardEls.current[i] = el)}
              data-ws-idx={i}
              className={`ws-pane${focused === i ? ' focused' : ''}${drag?.target === i ? ' drop-target' : ''}`}
              style={{ flexGrow: growOf(i) }}
              onPointerDownCapture={(e) => {
                // The strip's own controls (layout, focus expand, bar toggle) leave the focus where it is.
                if (!(e.target as HTMLElement).closest('.ws-trailing')) setFocused(i);
              }}
            >
              {showPeek ? (
                <div
                  className="ws-peek"
                  title="显示标签"
                  onPointerEnter={() => (clearTimeout(peekTimers.current[p.id]), setPeek((x) => ({ ...x, [p.id]: true })))}
                  onClick={() => (clearTimeout(peekTimers.current[p.id]), setPeek((x) => ({ ...x, [p.id]: true })))}
                />
              ) : (
                <div
                  className="ws-tabs"
                  onPointerEnter={() => clearTimeout(peekTimers.current[p.id])}
                  onPointerLeave={() => {
                    if (!code) return;
                    peekTimers.current[p.id] = setTimeout(() => setPeek((x) => ({ ...x, [p.id]: false })), 1000);
                  }}
                >
                  <span className="ws-name">{p.name}</span>
                  {p.tabs.map((id) => {
                    const l = map.get(id);
                    if (!l) return null;
                    const on = !isNew && p.active === id;
                    return (
                      <div key={id} className={`ws-tab${on ? ' active' : ''}`} title={`${paseoTag.get(id)?.title || l.label}\n${l.url}`} onPointerDown={(e) => startTabDrag(e, i, id)} onAuxClick={(e) => e.button === 1 && closeTab(i, id)}>
                        <Fav link={l} />
                        <span className="title">{paseoTag.get(id)?.title || l.label}</span>
                        {paseoTag.get(id)?.codes.length ? <span className="need">{paseoTag.get(id)!.codes.join(' ')}</span> : l.managed ? <span className="auto">自动</span> : null}
                        <button className="close" title="关闭" onClick={(e) => (e.stopPropagation(), closeTab(i, id))}>
                          <WsIcon name="x" size={13} />
                        </button>
                      </div>
                    );
                  })}
                  {isNew ? (
                    <div className="ws-tab active">
                      <span className="fav none" />
                      <span className="title">新标签页</span>
                      {p.tabs.length > 0 ? (
                        <button className="close" title="关闭" onClick={() => setAdding((a) => ({ ...a, [p.id]: false }))}>
                          <WsIcon name="x" size={13} />
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  <button className="ws-add" title="新标签页" onClick={() => (setAdding((a) => ({ ...a, [p.id]: true })), setFocused(i))}>
                    <WsIcon name="plus" size={15} />
                  </button>
                  <div className="ws-trailing">
                    {/* Maximize and new window always sit on the tab row, whatever the address bar does. */}
                    {tools.length ? <span className="ws-tools">{tools}</span> : null}
                    {!isNew && !code ? (
                      <button className="ws-add ws-bartoggle" title={collapsed ? '展开地址栏' : '收起地址栏'} onClick={() => wsPrefs.toggleBar(p.id)}>
                        <WsIcon name={collapsed ? 'barOpen' : 'barClose'} size={15} />
                      </button>
                    ) : null}
                    {last && !satellite && !MAC_INSET ? (
                      <>
                        {[2, 3].map((n) => (
                          <button key={n} className={`ws-icon${L.visible === n && maxed === null ? ' on' : ''}`} title={`${n === 2 ? '二' : '三'}栏`} onClick={() => setVisible(n)}>
                            <WsIcon name={n === 2 ? 'cols2' : 'cols3'} size={15} />
                          </button>
                        ))}
                        <button className={`ws-icon${prefs.focusExpand ? ' on' : ''}`} title="焦点放大：焦点所在的一栏更宽（⌘⌥F）" onClick={wsPrefs.toggleFocus}>
                          <WsIcon name="focus" size={15} />
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              )}
              {!isNew && !code && cur && !collapsed ? <PaneBar key={cur.id} state={st} fallbackUrl={cur.url} frame={() => frames.current[cur.id] ?? null} /> : null}
              <div className="ws-content" ref={(el) => void (contentEls.current[p.id] = el)}>
                {isNew && ready ? <NewTab focus={active && !!adding[p.id]} links={links} here={p.tabs} onOpen={(id) => openHere(i, id)} onAdd={(u) => addLink(i, u)} onRemove={removeLink} /> : null}
                {!isNew && cur && st?.failed ? (
                  <div className="ws-asleep">
                    <p className="title">打不开 {st.failed.host}</p>
                    <p className="hint">{st.failed.reason}</p>
                    <button className="primary" onClick={() => frames.current[cur.id]?.reload()}>
                      重试
                    </button>
                  </div>
                ) : null}
                {!isNew && cur && asleep.includes(cur.id) ? (
                  <div className="ws-asleep">
                    <p className="title">{cur.label}</p>
                    <p className="hint">代码页闲置已休眠，以释放服务器内存</p>
                    <button className="primary" onClick={() => wake(cur.id)}>
                      恢复
                    </button>
                  </div>
                ) : null}
                {!isNew && cur && st?.crashed ? (
                  <div className="ws-asleep">
                    <p className="title">{cur.label}</p>
                    <p className="hint">网页进程停止了（{st.crashed}）</p>
                    <button className="primary" onClick={() => (setFs((x) => ({ ...x, [cur.id]: { ...x[cur.id]!, crashed: null } })), setGen((g) => ({ ...g, [cur.id]: (g[cur.id] ?? 0) + 1 })))}>
                      重新加载
                    </button>
                  </div>
                ) : null}
              </div>
            </section>
          );
          if (k === 0) return [card];
          const prev = slots[k - 1]!;
          return [<div key={`d-${p.id}`} className="ws-divider" title="拖动调整宽度，双击恢复等宽" onPointerDown={(e) => startResize(e, prev, i)} onDoubleClick={equalize} />, card];
        })}
      </div>
      {(() => {
        onNow.current = (id: string) => {
          const pi = L.panes.findIndex((p) => p.tabs.includes(id));
          return pi >= 0 && active && slots.includes(pi) && !empty(pi) && L.panes[pi]!.active === id;
        };
        return null;
      })()}
      {opened.map((id) => {
        const l = map.get(id);
        const pi = L.panes.findIndex((p) => p.tabs.includes(id));
        if (!l || pi < 0) return null;
        const p = L.panes[pi]!;
        const r = rects[p.id];
        const on = active && slots.includes(pi) && !empty(pi) && p.active === id && !!r && !fs[id]?.failed && !fs[id]?.crashed;
        const box = r && slots.includes(pi) ? r : { l: 0, t: 0, w: 800, h: 600 };
        return (
          <div key={id} className={`ws-frame ${on ? 'on' : 'off'}`} style={{ left: box.l, top: box.t, width: box.w, height: box.h, pointerEvents: busy || !on ? 'none' : undefined }}>
            <WsFrame
              key={gen[id] ?? 0}
              ref={(h) => void (frames.current[id] = h)}
              frameId={`${projectId}/${id}/${gen[id] ?? 0}`}
              visible={on}
              url={l.url}
              title={l.label}
              paneId={p.id}
              passThrough={busy}
              onState={(s) => setFs((x) => (JSON.stringify(x[id]) === JSON.stringify(s) ? x : { ...x, [id]: s }))}
              onFocus={() => setFocused(L.panes.findIndex((q) => q.tabs.includes(id)))}
            />
          </div>
        );
      })}
      {drag
        ? slots
            .filter((i) => i !== drag.from)
            .map((i) => {
              const p = L.panes[i]!;
              const r = rects[p.id];
              if (!r) return null;
              return (
                <div key={`drop-${p.id}`} data-ws-idx={i} className={`ws-drop${drag.target === i ? ' target' : ''}`} style={{ left: r.l, top: r.t, width: r.w, height: r.h }}>
                  <span>移到{p.name}</span>
                </div>
              );
            })
        : null}
      {drag ? (
        <div className="ws-ghost" style={{ transform: `translate(${Math.min(Math.max(drag.x + 12, 0), window.innerWidth - 230)}px, ${Math.min(Math.max(drag.y + 8, 0), window.innerHeight - 30)}px)` }}>
          {drag.out != null ? `移回主窗口：${L.panes[drag.out]?.name || '主窗口'}` : map.get(drag.tabId)?.label}
        </div>
      ) : null}
    </div>
  );
}

function PaneBar({ state, fallbackUrl, frame }: { state: FrameState | undefined; fallbackUrl: string; frame: () => FrameHandle | null }) {
  const url = state?.url || fallbackUrl;
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="ws-bar">
      <button title="后退" disabled={!state?.canBack} onClick={() => frame()?.back()}>
        <WsIcon name="left" />
      </button>
      <button title="前进" disabled={!state?.canForward} onClick={() => frame()?.forward()}>
        <WsIcon name="right" />
      </button>
      <button title="刷新" onClick={() => frame()?.reload()}>
        <WsIcon name="reload" size={14} />
      </button>
      <input
        value={draft ?? url}
        placeholder="输入网址"
        spellCheck={false}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && draft) {
            const u = normalizeUrl(draft);
            if (u) frame()?.load(u);
            setDraft(null);
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/**
 * The new-tab page. Its field takes the focus only when the user opened it (+): an empty pane, or a
 * background project's workspace mounting, must never move the focus (on macOS that cancels the IME
 * composition in the page being typed in).
 */
function NewTab({ focus, links, here, onOpen, onAdd, onRemove }: { focus: boolean; links: WorkLink[]; here: string[]; onOpen: (id: string) => void; onAdd: (url: string) => Promise<boolean>; onRemove: (id: string) => void }) {
  const [v, setV] = useState('');
  const [bad, setBad] = useState(false);
  const list = links.filter((l) => !here.includes(l.id)).concat(links.filter((l) => here.includes(l.id)));
  return (
    <div className="ws-newtab">
      <input
        className="search"
        autoFocus={focus}
        value={v}
        placeholder="输入网址"
        spellCheck={false}
        style={bad ? { boxShadow: '0 0 0 1px #d64545' } : undefined}
        onChange={(e) => (setV(e.currentTarget.value), setBad(false))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !v.trim()) return;
          void onAdd(v).then((ok) => (ok ? setV('') : setBad(true)));
        }}
      />
      <div className="label">
        项目链接<span className="sub">{links.length}</span>
      </div>
      {list.length === 0 ? (
        <div className="empty">还没有链接</div>
      ) : (
        <div className="links">
          {list.map((l) => (
            <button key={l.id} className="link" title={l.url} onClick={() => onOpen(l.id)}>
              {l.kind === 'code' ? (
                <span className="ph" style={{ display: 'grid', placeItems: 'center' }}>
                  <WsIcon name="code" size={14} />
                </span>
              ) : (
                <LinkFav url={l.url} />
              )}
              <span className="name">{l.label}</span>
              <span className="sub">{l.managed ? `自动 · ${hostOf(l.url)}` : hostOf(l.url)}</span>
              {!l.managed ? (
                <span
                  className="rm"
                  role="button"
                  title="删除链接"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(l.id);
                  }}
                >
                  <WsIcon name="x" size={12} />
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LinkFav({ url }: { url: string }) {
  const [bad, setBad] = useState(false);
  return bad ? <span className="ph" /> : <img src={favOf(url)} alt="" onError={() => setBad(true)} />;
}

export { MAX_PANES };
