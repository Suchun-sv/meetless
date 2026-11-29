import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PanResponder, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Id } from '@meetless/core';
import { useGlobalSearchParams, usePathname, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, layout, useLayout } from '@/theme';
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
import { WorkbenchPane } from '@/features/workbench/WorkbenchPane';
import { workbenchUi, useWorkbenchUi } from '@/features/workbench/model';

/** Wide screens: sidebar plus content (unchanged). Phones: mobile-v1, tab bar and per-page headers, no drawer. */
export function Shell({ children }: { children: ReactNode }) {
  const { phone } = useLayout();
  const insets = useSafeAreaInsets();
  const path = usePathname();
  const router = useRouter();
  const params = useGlobalSearchParams();
  const tabsHidden = useTabsHidden();
  // The wide 看板 (/p/:pid) has no phone segment: phones open the project on 需求, keeping the query
  // (?ask=1). Replaced in an effect: returning a <Redirect> here unmounts the stack and lands on /.
  const bare = phone ? /^\/p\/([^/]+)\/?$/.exec(path)?.[1] : undefined;
  useEffect(() => {
    if (!bare) return;
    const q = Object.entries(params)
      .filter(([k, v]) => k !== 'projectId' && typeof v === 'string')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v as string)}`)
      .join('&');
    router.replace(`/p/${encodeURIComponent(bare)}/board${q ? `?${q}` : ''}` as Href);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bare]);

  if (!phone) {
    return (
      <View style={styles.row}>
        <ReminderSync />
        <View style={styles.sidebar}>
          <Sidebar />
        </View>
        <View style={styles.main}>
          <Topbar />
          <View style={styles.content}>{children}</View>
          <ChatDock />
        </View>
        <WorkbenchSide />
        <Notices />
      </View>
    );
  }

  // Phones (mobile-v1): a header per page, the content, the Agent ask bar (A3's ChatDock) on 我的 and
  // the project segments, and the tab bar. The bars sit in the layout flow, so pages are never covered.
  const kind = phoneHeaderKind(path);
  return (
    <View style={[styles.main, { paddingTop: insets.top }]}>
      <ReminderSync />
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
 * Wide screens: the project's 工作台 on the right (⌘J), resizable by its left edge. The panes of the
 * last three projects stay mounted (hidden), so Paseo and code pages are not reloaded on switching.
 */
function WorkbenchSide() {
  const ui = useWorkbenchUi();
  const cur = useCurrent();
  const win = useWindowDimensions();
  const [recent, setRecent] = useState<Id[]>([]);
  const [drag, setDrag] = useState(false);
  const pid = cur.projectId;
  useEffect(() => {
    if (ui.open && pid) setRecent((r) => [pid, ...r.filter((x) => x !== pid)].slice(0, 3));
  }, [ui.open, pid]);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        workbenchUi.toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const max = Math.max(320, win.width - layout.sidebar - 420);
  const width = Math.min(ui.width, max);
  const start = useRef(width);
  start.current = drag ? start.current : width;
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => setDrag(true),
      onPanResponderMove: (_e, g) => workbenchUi.setWidth(start.current - g.dx),
      onPanResponderRelease: () => setDrag(false),
      onPanResponderTerminate: () => setDrag(false),
    }),
  ).current;
  if (recent.length === 0) return null;
  const shown = ui.open && !!pid;
  return (
    <View style={[styles.wb, shown ? { width } : styles.wbHidden]}>
      {shown ? <View style={styles.grip} {...pan.panHandlers} /> : null}
      {recent.map((p) => (
        <View key={p} style={[StyleSheet.absoluteFill, { left: 1 }, p === pid ? styles.on : styles.off]} pointerEvents={p === pid ? 'auto' : 'none'}>
          <WorkbenchPane projectId={p} onClose={() => workbenchUi.setOpen(false)} />
        </View>
      ))}
      {/* While dragging, the frames would swallow the mouse: a cover catches it. */}
      {drag ? <View style={[StyleSheet.absoluteFill, { zIndex: 5 }]} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wb: { borderLeftWidth: 1, borderLeftColor: colors.border, position: 'relative', backgroundColor: colors.bg },
  wbHidden: { width: 0, borderLeftWidth: 0, overflow: 'hidden' },
  grip: { position: 'absolute', left: -4, top: 0, bottom: 0, width: 8, zIndex: 10, ...(Platform.OS === 'web' ? ({ cursor: 'col-resize' } as object) : {}) },
  on: { zIndex: 1, opacity: 1 },
  off: { zIndex: 0, opacity: 0 },
  row: { flex: 1, flexDirection: 'row', backgroundColor: colors.bg },
  sidebar: { width: layout.sidebar, borderRightWidth: 1, borderRightColor: colors.border },
  main: { flex: 1, backgroundColor: colors.bg },
  content: { flex: 1 },
});
