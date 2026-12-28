import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type { Id } from '@meetless/core';
import { useGlobalSearchParams, usePathname, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, layout, scheme, useLayout } from '@/theme';
import { LayoutOverride } from '@/theme/layout';
import { Notices } from '@/components/ui';
import { ChatDock } from '@/slots/ChatDock';
import { ReminderSync } from '@/features/reminders/ui/sync';
import { InboxDoneBar } from '@/features/inbox/ui/DoneBar';
import { useTabsHidden } from './chrome';
import { PhoneHeader, phoneHeaderKind } from './PhoneHeader';
import { Sidebar } from './Sidebar';
import { TabBar } from './TabBar';
import { Topbar } from './Topbar';
import { useCurrent } from './useCurrent';
import { injectDragCss, layer, openWs, useOpenWs, MAC_INSET, matchShortcut, RAIL_W, TOP_STRIP, useLayer, wsPrefs, wsShortcuts, type WsShortcut } from '@/features/workbench/model';
import { MeetlessRail, TopStrip } from '@/features/workbench/layer';
import { WorkspaceHost } from '@/features/workbench/ws/Workspace';
import { SwitcherHost } from '@/features/switcher/Switcher';
import { switcher } from '@/features/switcher/model';

const MAC_KEYS = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform ?? '');
import { useApp } from '@/state';

/** Wide screens: sidebar plus content (unchanged). Phones: mobile-v1, tab bar and per-page headers, no drawer. */
export function Shell({ children }: { children: ReactNode }) {
  const { phone } = useLayout();
  const path = usePathname();
  const router = useRouter();
  const params = useGlobalSearchParams();
  // The workbench side panel (wide, ⌘\) renders this phone UI too.
  const side = useLayer().mode === 'side';
  // The wide 看板 (/p/:pid) has no phone segment: phones open the project on 需求, keeping the query
  // (?ask=1). Replaced in an effect: returning a <Redirect> here unmounts the stack and lands on /.
  const bare = phone || side ? /^\/p\/([^/]+)\/?$/.exec(path)?.[1] : undefined;
  useEffect(() => {
    if (!bare) return;
    const q = Object.entries(params)
      .filter(([k, v]) => k !== 'projectId' && typeof v === 'string')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v as string)}`)
      .join('&');
    router.replace(`/p/${encodeURIComponent(bare)}/board${q ? `?${q}` : ''}` as Href);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bare]);

  if (!phone) return <Wide>{children}</Wide>;

  return (
    <>
      <ReminderSync />
      <PhoneBody>{children}</PhoneBody>
      <SwitcherHost />
    </>
  );
}

/** Phones (mobile-v1), and the workbench side panel: a header per page, the content, the ask bar, the tab bar. */
function PhoneBody({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const tabsHidden = useTabsHidden();
  // Phones (mobile-v1): a header per page, the content, the Agent ask bar (A3's ChatDock) on 我的 and
  // the project segments, and the tab bar. The bars sit in the layout flow, so pages are never covered.
  const kind = phoneHeaderKind(path);
  return (
    <View style={[styles.main, { paddingTop: insets.top }]}>
      <PhoneHeader />
      <View style={styles.content}>{children}</View>
      {/* 「《…》分析完了」 shows on every page once: ChatDock and B1 mount it themselves, the rest get it here. */}
      {kind === 'mine' || kind === 'project' ? <ChatDock /> : kind === 'inbox' ? null : <InboxDoneBar />}
      {!tabsHidden && <TabBar />}
      <Notices bottom={56} />
    </View>
  );
}

/**
 * Wide screens (workbench-v3): two layers. Full: Meetless as before (sidebar and pages), with the W3b
 * strip on project pages. Rail / side: the project's workspace (Gleeok's panes) fills the window,
 * Meetless shrinks to the 60px rail or the 420 side panel. Pages stay mounted in every mode, and the
 * last three projects' workspaces too, so nothing reloads on switching.
 */
function Wide({ children }: { children: ReactNode }) {
  const cur = useCurrent();
  const { bridge } = useApp();
  const { mode } = useLayer();
  // The workspace stays on the last project while the side panel visits 我的 or 需求.
  const [last, setLast] = useState<Id | null>(null);
  useEffect(() => {
    if (cur.projectId) setLast(cur.projectId);
  }, [cur.projectId]);
  const pid = cur.projectId ?? last;
  const eff = pid ? mode : 'full';
  // Workspaces stay open once opened (closed from the ⌘L switcher), in fixed slots.
  const recent = useOpenWs();
  useEffect(() => {
    if (eff !== 'full' && pid) openWs.open(pid);
  }, [eff, pid]);
  // Only the most recent workspaces stay loaded (设置 › 常开工作区); the rest unload after an hour idle.
  useEffect(() => {
    if (pid) openWs.touch(pid);
  }, [pid]);
  useEffect(() => {
    const t = setInterval(() => openWs.prune(now.current.pid), 60_000);
    openWs.prune(now.current.pid);
    return () => clearInterval(t);
  }, []);
  // Pane windows (拆到新窗口) show this project's pane.
  useEffect(() => {
    if (pid) wsPrefs.setCurrent(pid);
  }, [pid]);
  const now = useRef({ pid, eff });
  now.current = { pid, eff };
  useEffect(() => {
    const run = (s: WsShortcut) => {
      const { pid: p, eff: e } = now.current;
      if (s === 'switcher') return switcher.isOpen() ? undefined : switcher.open();
      if (s === 'cycle' || s === 'cycleBack') return switcher.isOpen() ? switcher.step(s === 'cycle' ? 1 : -1) : switcher.open({ kind: 'cycle' });
      if (!p) return;
      if (s === 'toggleFull') layer.toggleFull();
      else if (s === 'toggleSide') layer.toggleSide();
      else if (s === 'back') layer.back();
      else if (e !== 'full') wsShortcuts.emit(s);
    };
    const offBridge = bridge.subscribe((ev) => {
      const e = ev as unknown as { type?: string; name?: WsShortcut };
      if (e.type === 'wsShortcut' && e.name) run(e.name);
    });
    if (Platform.OS !== 'web' || typeof window === 'undefined') return offBridge;
    const onKey = (e: KeyboardEvent) => {
      // ⌘N: a new need (and its workspace) in the current project. Pages keep their own ⌘N.
      if ((MAC_KEYS ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyN' && now.current.pid && !switcher.isOpen()) {
        e.preventDefault();
        switcher.open({ kind: 'newNeed', projectId: now.current.pid, title: '' });
        return;
      }
      const s = matchShortcut(e);
      if (s) {
        e.preventDefault();
        run(s);
        return;
      }
      // Esc in full returns to the workspace, unless something else (a sheet, a field) has it.
      if (e.key === 'Escape' && !e.defaultPrevented && now.current.eff === 'full') {
        const a = document.activeElement;
        const busy = (a && a !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || document.querySelector('[aria-modal="true"],[role="dialog"]');
        if (!busy) layer.back();
      }
    };
    window.addEventListener('keydown', onKey);
    // IME in the workspace pages (macOS): when the window loses the focus (a click into a page, the
    // IME candidate window, another app), a Meetless button or tab still holding the document focus
    // would get it back on re-activation and cancel the composition in the page. Drop it; text fields
    // keep theirs. (The pane windows, where nothing else holds the focus, never had the problem.)
    const onBlur = () => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body || a.tagName === 'WEBVIEW' || a.tagName === 'IFRAME') return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable) return;
      a.blur();
    };
    window.addEventListener('blur', onBlur);
    return () => {
      offBridge();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [bridge]);
  // workbench-v4: the sidebar sits on the canvas, the page is a white card (like a workspace pane).
  injectDragCss();
  const sideRef = useRef<View | null>(null);
  useCanvasPanel(sideRef, eff === 'side');
  const full = (
    <>
      <View style={styles.sidebarV4} testID="sidebar-shell">
        <Sidebar />
      </View>
      <View style={[styles.card, styles.mainCard]}>
        <Topbar layerSwitch={!!pid && !MAC_INSET} />
        <View style={styles.content}>{children}</View>
        <ChatDock />
      </View>
    </>
  );
  return (
    <View style={styles.col}>
      <ReminderSync />
      {MAC_INSET ? <TopStrip project={!!pid} mode={eff} /> : null}
      <View style={styles.row}>
        {eff !== 'full' && pid ? <MeetlessRail projectId={pid} /> : null}
        {/* ⌘\: Meetless as on a phone (mobile-v1/v2), the whole app in a 420 column next to the workspace. */}
        {eff === 'side' ? (
          <View ref={sideRef} style={styles.sidePanel} testID="meetless-side">
            <LayoutOverride.Provider value={SIDE_LAYOUT}>
              <PhoneBody>{children}</PhoneBody>
            </LayoutOverride.Provider>
          </View>
        ) : null}
        <View style={styles.stage}>
          {recent.length > 0 ? <WorkspaceHost projectIds={recent} current={pid} shown={eff !== 'full'} /> : null}
          {eff !== 'side' ? <View style={[StyleSheet.absoluteFill, styles.row, styles.meetless, eff !== 'full' && styles.gone]}>{full}</View> : null}
        </View>
      </View>
      <Notices />
      <SwitcherHost />
    </View>
  );
}

/** The side panel's place in the window (rail 56, card margins 8): its sheets open inside it. */
const SIDE_LAYOUT = { phone: true, wide: false, width: 420, frame: { left: RAIL_W, top: TOP_STRIP, width: 420, bottom: 0 } };

/**
 * workbench-v5 M2: the side panel lives on the canvas, not on a card (two cards side by side made a
 * notch of facing corners). The phone pages paint their own white page background (colors.bg), so in
 * the panel any white or bar background as wide as the panel (page roots, the tab bar) becomes canvas;
 * narrower white surfaces (cards, fields) stay white, as content on the shell.
 */
function useCanvasPanel(ref: { current: View | null }, on: boolean) {
  useEffect(() => {
    if (!on || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const root = ref.current as unknown as HTMLElement | null;
    if (!root) return;
    const probe = document.createElement('div');
    probe.style.backgroundColor = colors.bg;
    document.body.appendChild(probe);
    const white = getComputedStyle(probe).backgroundColor;
    probe.style.backgroundColor = colors.bar;
    const bar = getComputedStyle(probe).backgroundColor;
    probe.remove();
    let queued = false;
    const paint = () => {
      queued = false;
      const w = root.getBoundingClientRect().width - 2;
      root.querySelectorAll<HTMLElement>('div').forEach((el) => {
        if (el.dataset.canvas === '1' || el.offsetWidth < w) return;
        const bg = getComputedStyle(el).backgroundColor;
        if (bg === white || bg === bar) {
          el.style.backgroundColor = colors.sidebar;
          el.dataset.canvas = '1';
        }
      });
    };
    const mo = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(paint);
    });
    mo.observe(root, { childList: true, subtree: true });
    paint();
    return () => mo.disconnect();
  }, [ref, on]);
}

const styles = StyleSheet.create({
  col: { flex: 1, backgroundColor: colors.sidebar },
  stage: { flex: 1, position: 'relative' },
  meetless: { zIndex: 5, backgroundColor: colors.sidebar },
  gone: { display: 'none' },
  /** The phone UI as a white card like the panes: same radius and shadow, flush with the rail, 8 to the right and below; on macOS it starts under the top strip. */
  sidePanel: { width: 420, backgroundColor: colors.sidebar, overflow: 'hidden', zIndex: 3 },
  /** A white content card on the canvas (workbench-v4 --surface + --sh-pane, radius 12). */
  card: {
    backgroundColor: colors.bg,
    borderRadius: 12,
    overflow: 'hidden',
    ...(Platform.OS === 'web' ? ({ boxShadow: scheme === 'dark' ? '0 0 0 1px rgba(255,255,255,.06)' : '0 0 0 1px rgba(0,0,0,.05),0 1px 2px rgba(0,0,0,.04)' } as object) : { borderWidth: 1, borderColor: colors.border }),
  },
  mainCard: { flex: 1, margin: 8, marginLeft: 0, marginTop: MAC_INSET ? 0 : 8 },
  sidebarV4: { width: layout.sidebar, backgroundColor: colors.sidebar },
  row: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
  sidebar: { width: layout.sidebar, borderRightWidth: 1, borderRightColor: colors.border },
  main: { flex: 1, backgroundColor: colors.bg },
  content: { flex: 1 },
});
