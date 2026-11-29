import { Pressable, StyleSheet, View } from 'react-native';
import type { MessageKey } from '@meetless/i18n';
import { Icon as UiIcon, Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius } from '@/theme';
import type { Actor, Badge } from '../model/context';

/** 「今天 08:40」「昨天 21:10」「11月27日 18:30」. */
export function whenText(t: (k: MessageKey, p?: Record<string, string | number>) => string, fmtDay: (d: string) => string, iso: string, today: string, withTime = true): string {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${local}T00:00:00Z`)) / 86_400_000);
  if (days === 0) return withTime ? t('ctx.today' as MessageKey, { t: hm }) : t('ref.ago.today');
  if (days === 1) return withTime ? t('ctx.yesterday' as MessageKey, { t: hm }) : t('ref.ago.yesterday');
  return withTime ? `${fmtDay(local)} ${hm}` : fmtDay(local);
}

/** Who did it: an agent in violet with the sparkle, Claude Code with its prompt mark, a person plainly. */
export function ActorTag({ by, size = 'sm' }: { by: Actor; size?: 'xs' | 'sm' }) {
  const ai = by.kind !== 'user';
  return (
    <View style={st.actor}>
      {by.kind === 'agent' ? <UiIcon name="sparkle" size={size === 'xs' ? 13 : 15} color="ai" /> : null}
      {by.kind === 'cc' ? (
        <Text size={size} weight="semibold" mono tight>
          {'>_'}
        </Text>
      ) : null}
      <Text size={size} weight="semibold" color={by.kind === 'agent' ? 'ai' : ai ? 'text' : 'text'} tight>
        {by.name}
      </Text>
    </View>
  );
}

/** C1's status tag on a row: 「Agent 刚改过 08:40」 (violet) or 「整理版已更新 昨天」 (grey). */
export function BadgeTag({ badge }: { badge: Badge }) {
  const { t, fmtDay, today } = useApp();
  const agent = badge.kind === 'agentEdited';
  return (
    <View style={[st.badge, { backgroundColor: agent ? colors.aiBg : colors.surface }]} testID={`ref-badge-${badge.kind}`}>
      {agent ? <UiIcon name="sparkle" size={13} color="ai" /> : null}
      <Text size="xs" weight="semibold" color={agent ? 'ai' : 'textSecondary'} tight>
        {agent ? t('ctx.badge.agent' as MessageKey) : t('ctx.badge.digest' as MessageKey)}
      </Text>
      <Text size="xs" color={agent ? 'ai' : 'textTertiary'} tight>
        {agent ? whenText(t, fmtDay, badge.at, today).replace(/^\S+\s/, '') : whenText(t, fmtDay, badge.at, today, false)}
      </Text>
    </View>
  );
}

/** A cited reference number `[1]` in info blue; opens that reference. */
export function RefCite({ n, onPress }: { n: number; onPress?: () => void }) {
  return (
    <Pressable hitSlop={6} onPress={onPress} disabled={!onPress}>
      <Text size="sm" mono weight="semibold" color="info" tight>
        {`[${n}]`}
      </Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  actor: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: radius.sm, paddingHorizontal: 7, paddingVertical: 2 },
});
