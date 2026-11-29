/**
 * Owner: A4 features/references. Route: one context item (R5/R6 detail, C2/C3 reading),
 * ?history=1 (C5), ?diff=<v>[&from=<v>] (C6); the id `brief` is the brief [0] (C7).
 */
import { useLocalSearchParams } from 'expo-router';
import { ReferenceDetailScreen } from '@/features/references/ui/ReferenceDetailScreen';

export default function ReferenceRoute() {
  const { referenceId, history, diff, from } = useLocalSearchParams<{ referenceId: string; history?: string; diff?: string; from?: string }>();
  const num = (x?: string) => (x != null && x !== '' && Number.isFinite(Number(x)) ? Number(x) : undefined);
  return <ReferenceDetailScreen referenceId={String(referenceId)} history={history === '1'} diff={num(diff)} from={num(from)} />;
}
