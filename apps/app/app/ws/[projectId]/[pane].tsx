/** 工作台「拆到新窗口」: one pane of a project's workspace in its own window (Gleeok's satellite window). */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useApp } from '@/state';
import { injectDragCss, keepMounted, useWsPrefs, wsPrefs } from '@/features/workbench/model';
import { WorkspaceHost } from '@/features/workbench/ws/Workspace';

export default function WorkspacePaneWindow() {
  const { projectId, pane } = useLocalSearchParams<{ projectId: string; pane: string }>();
  const { snapshot, live } = useApp();
  const i = Math.max(0, Math.min(2, Number(pane) || 0));
  // Follows the main window: this slot of whichever project its workspace is on (Gleeok's satellites).
  const pid = useWsPrefs().current ?? String(projectId);
  const [kept, setKept] = useState<{ order: string[]; used: string[] }>({ order: [], used: [] });
  useEffect(() => setKept((k) => (k.used[0] === pid ? k : keepMounted(k.order, k.used, pid))), [pid]);
  const recent = kept.order;
  // Held while open (a heartbeat every 10 s); given back when the window closes.
  useEffect(() => {
    wsPrefs.detach(i);
    const beat = setInterval(() => wsPrefs.detach(i), 10_000);
    const back = () => wsPrefs.attach(i);
    window.addEventListener('pagehide', back);
    window.addEventListener('beforeunload', back);
    return () => {
      clearInterval(beat);
      window.removeEventListener('pagehide', back);
      window.removeEventListener('beforeunload', back);
      back();
    };
  }, [i]);
  useEffect(() => {
    const name = live.projects[pid]?.name;
    if (name) document.title = `${name} · ${['AI区', '草稿区', '产出区'][i]}`;
  }, [live, pid, i]);
  injectDragCss();
  if (!snapshot.session) return null;
  return (
    <View style={{ flex: 1 }}>
      <WorkspaceHost projectIds={recent.length ? recent : [pid]} current={pid} shown only={i} />
    </View>
  );
}
