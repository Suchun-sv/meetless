import { Pressable, StyleSheet, View } from 'react-native';
import type { Id } from '@meetless/core';
import { Text } from '@/components/ui';
import { useApp, useGo } from '@/state';
import { colors, radius } from '@/theme';
import { ARTIFACT_ICON, Icon, type IconName } from '../../inputs/ui/icons';
import type { ReferenceKind } from '../model/types';

export const KIND_ICON: Record<ReferenceKind, IconName> = { doc: 'file-text', link: 'link', repo: ARTIFACT_ICON.code };

/** `[n]`, the reference's permanent number (mono, secondary). */
export function SeqLabel({ seq, big }: { seq?: number; big?: boolean }) {
  if (seq == null) return <View style={{ width: big ? 0 : 34 }} />;
  return (
    <Text mono weight="semibold" color="textSecondary" size={big ? 'lg' : 'base'} tight style={!big ? { width: 34, paddingTop: 1 } : undefined}>
      {`[${seq}]`}
    </Text>
  );
}

/** 「只读」 after a repo's title. */
export function ReadOnlyBadge() {
  const { t } = useApp();
  return (
    <View style={st.ro}>
      <Icon name="lock" size={11} color={colors.textSecondary} />
      <Text size="xs" weight="semibold" color="textSecondary" tight>
        {t('ref.ro')}
      </Text>
    </View>
  );
}

/** A linked need code as a small chip; opens the need. */
export function NeedCode({ projectId, id, code }: { projectId: Id; id: Id; code: string }) {
  const go = useGo();
  return (
    <Pressable hitSlop={6} accessibilityRole="link" onPress={() => go({ view: 'board', projectId, needId: id })} style={st.nch}>
      <Text size="xs" mono weight="semibold" color="textSecondary" tight>
        {code}
      </Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  ro: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: colors.surface, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1, marginLeft: 6 },
  nch: { backgroundColor: colors.surface, borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 1 },
});
