import { useRef } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useProjectId } from '@/state';
import { setChatDraft, setMode } from './cc/model';
import { ChatPanel } from './ui/ChatPanel';

/**
 * The project agent full screen (phones): the thread fills the page, the composer at the bottom.
 * `?mode=cc` opens it on Claude Code and `?draft=` puts text in the input (not sent), once per visit.
 */
export function ChatScreen() {
  const projectId = useProjectId();
  const q = useLocalSearchParams<{ mode?: string; draft?: string }>();
  const done = useRef<string | null>(null);
  if (done.current !== projectId && (q.mode || q.draft)) {
    done.current = projectId;
    if (q.mode === 'cc' || q.mode === 'ds') setMode(projectId, q.mode);
    if (q.draft) setChatDraft(projectId, q.draft);
  }
  return <ChatPanel key={projectId} scope={projectId} onDash={false} full />;
}
