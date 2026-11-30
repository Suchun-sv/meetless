/** 工作台「拆到新窗口」: one pane of a project's workspace in its own window (Gleeok's satellite window). */
import { useEffect } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useApp } from '@/state';
import { wsPrefs } from '@/features/workbench/model';
import { WorkspaceHost } from '@/features/workbench/ws/Workspace';

export default function WorkspacePaneWindow() {
  const { projectId, pane } = useLocalSearchParams<{ projectId: string; pane: string }>();
  const { snapshot, live } = useApp();
  const pid = String(projectId);
  const i = Math.max(0, Math.min(2, Number(pane) || 0));
  // Held while open (a heartbeat every 10 s); given back when the window closes.
  useEffect(() => {
    wsPrefs.detach(pid, i);
    const beat = setInterval(() => wsPrefs.detach(pid, i), 10_000);
    const back = () => wsPrefs.attach(pid, i);
    window.addEventListener('pagehide', back);
    window.addEventListener('beforeunload', back);
    return () => {
      clearInterval(beat);
      window.removeEventListener('pagehide', back);
      window.removeEventListener('beforeunload', back);
      back();
    };
  }, [pid, i]);
  useEffect(() => {
    const name = live.projects[pid]?.name;
    if (name) document.title = `${name} · ${['AI区', '草稿区', '产出区'][i]}`;
  }, [live, pid, i]);
  if (!snapshot.session) return null;
  return (
    <View style={{ flex: 1 }}>
      <WorkspaceHost projectIds={[pid]} current={pid} shown only={i} />
    </View>
  );
}
