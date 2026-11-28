/**
 * Owner: A2 features/needs (mobile-v2-delete). Route: the project's 最近删除 of needs, from the ⋯ menu.
 * The owner replaces only this body with the screen.
 */
import { Placeholder } from '@/components/ui';
import { useT } from '@/i18n';

export default function DeletedNeedsRoute() {
  const t = useT();
  return <Placeholder title={t('xp.recentlyDeleted')} owner="A2 features/needs" />;
}
