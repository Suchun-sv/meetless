/** Route: 会话 (the project's needs with their Paseo workspaces and sessions). */
import { SessionsScreen } from '@/features/paseo/NeedPaseo';
import { useProjectId } from '@/state';

export default function SessionsRoute() {
  return <SessionsScreen projectId={useProjectId()} />;
}
