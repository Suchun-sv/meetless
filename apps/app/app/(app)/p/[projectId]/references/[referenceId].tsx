/**
 * Owner: A4 features/references. Route: one reference (R5 doc, R6 repo).
 * The owner replaces only this body, to render the feature's screen component.
 */
import { useLocalSearchParams } from 'expo-router';
import { ReferenceDetailScreen } from '@/features/references/ui/ReferenceDetailScreen';

export default function ReferenceRoute() {
  const { referenceId } = useLocalSearchParams<{ referenceId: string }>();
  return <ReferenceDetailScreen referenceId={String(referenceId)} />;
}
