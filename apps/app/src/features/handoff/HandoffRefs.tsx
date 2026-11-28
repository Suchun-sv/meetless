import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { noDots, type Id } from '@meetless/core';
import type { Translator } from '@meetless/i18n';
import { Text } from '@/components/ui';
import { routeToHref, useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import { useReferences } from '../references/model/client';
import type { Reference } from '../references/model/types';

/** 「[4] 标题」: a reference by its permanent number (S2's `seq`), or the title alone before it has one. */
export function refCite(r: Reference): string {
  const seq = (r as Reference & { seq?: number }).seq;
  return seq != null ? `[${seq}] ${noDots(r.title)}` : noDots(r.title);
}

/** 「参考：[4] 标题，[7] 标题」 for the handoff summary and the text copied for an agent; null with none. */
export function refsLine(t: Translator['t'], refs: readonly Reference[]): string | null {
  return refs.length ? t('hx.refsLine', { list: refs.map(refCite).join('，') }) : null;
}

/** The references linked to `needId` (A4's library, refreshed on writes). */
export function useNeedRefs(projectId: Id, needId: Id): Reference[] {
  const { data } = useReferences(projectId);
  return (data?.references ?? []).filter((r) => r.needIds.includes(needId));
}

/**
 * 「参考」 on the handoff page: the references linked to this need, each as 「[4] 标题」; a tap opens
 * the reference (/p/:pid/references/:id). Nothing when the need has none.
 */
export function HandoffRefs({ projectId, needId }: { projectId: Id; needId: Id }) {
  const { t } = useApp();
  const router = useRouter();
  const refs = useNeedRefs(projectId, needId);
  if (refs.length === 0) return null;
  return (
    <View style={styles.wrap} testID="ho-refs">
      <Text size="xs" color="textTertiary">
        {t('hx.refs')}
      </Text>
      {refs.map((r) => (
        <Pressable
          key={r.id}
          accessibilityRole="link"
          onPress={() => router.push(routeToHref({ view: 'references', projectId, focusId: r.id }) as Href)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          testID="ho-ref"
        >
          <Text size="sm" numberOfLines={1} style={styles.grow}>
            {refCite(r)}
          </Text>
          <Text size="sm" color="textTertiary">
            {'›'}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 36, paddingHorizontal: space[2], borderRadius: radius.md },
  pressed: { backgroundColor: colors.hover },
  grow: { flex: 1, minWidth: 0 },
});
