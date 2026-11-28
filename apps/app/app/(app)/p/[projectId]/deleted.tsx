/**
 * Owner: A2 features/needs (mobile-v2-delete). Route: the project's 最近删除 of needs, from the ⋯ menu.
 * The owner replaces only this body with the screen.
 */
import { useProjectId } from '@/state';
import { DeletedNeedsScreen } from '@/features/needs/mobile/DeletedNeedsScreen';

export default function DeletedNeedsRoute() {
  return <DeletedNeedsScreen projectId={useProjectId()} />;
}
