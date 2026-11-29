import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { noDots } from '@meetless/core';
import { Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space, tones } from '@/theme';
import { Icon, type IconName } from '../../chat/ui/icons';
import type { CardKind, InboxCard } from '../model/api';
import { sourceShort } from '../model/source';
import { projectColor } from './MaterialCard';

const ICON: Record<CardKind, IconName> = { text: 'pen', pdf: 'file', docx: 'file', image: 'image', mail: 'mail', chat: 'chat', proposal: 'sparkles' };

/** Today and yesterday: 「10:20」; earlier: 「11月26日」. */
function rowTime(iso: string, fmtDay: (d: string) => string, fmtClock: (iso: string) => string): string {
  if (iso.length <= 10) return fmtDay(iso);
  const d = new Date(iso);
  const now = new Date();
  const y = new Date(now.getTime() - 864e5);
  if (d.toDateString() === now.toDateString() || d.toDateString() === y.toDateString()) return fmtClock(iso);
  return fmtDay(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
}

/** The edit-mode circle at the far left. */
function Check({ on }: { on: boolean }) {
  return <View style={[styles.check, on && styles.checkOn]}>{on && <Icon name="check" size={14} color={colors.textInverse} />}</View>;
}

function More({ onPress, label }: { onPress: () => void; label: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6} style={({ pressed }) => [styles.more, pressed && styles.morePressed]} testID="card-more">
      <Icon name="more" size={18} color={colors.textTertiary} />
    </Pressable>
  );
}

export interface RowProps {
  c: InboxCard;
  /** Batch edit: a check circle, the whole row toggles, no buttons. */
  edit?: boolean;
  selected?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  onMore: () => void;
}

/**
 * A 待你确认 row (V4): icon, title and time; then 「来源 N 条 → 项目」 with an amber tag for duplicates or
 * conflicts. On the right 「放进」 (as suggested, one tap) or 「去处理」 (to B4 or B7), then 「⋯」.
 */
export function PendingRow({ c, edit, selected, onPress, onLongPress, onMore, onPlace, onFix, busy }: RowProps & { onPlace?: () => void; onFix?: () => void; busy?: boolean }) {
  const { t, live, fmtDay, fmtClock } = useApp();
  const name = (id: string) => noDots(live.projects[id]?.name ?? '');
  const tag = c.counts.duplicates ? t('inb.dup', { n: c.counts.duplicates }) : c.counts.conflicts ? t('v4.conflict', { n: c.counts.conflicts }) : null;
  const first = c.projectIds[0];
  return (
    <Pressable accessibilityRole="button" onPress={onPress} onLongPress={onLongPress} delayLongPress={400} style={({ pressed }) => [styles.row, selected && styles.rowOn, pressed && !edit && styles.pressed]} testID={edit ? 'inbox-select-row' : 'inbox-card'}>
      {edit && <Check on={!!selected} />}
      <View style={styles.main}>
        <View style={styles.line}>
          <Icon name={ICON[c.kind]} size={15} color={c.kind === 'proposal' ? colors.ai : colors.textTertiary} />
          <Text size="md" weight="semibold" numberOfLines={1} style={styles.title}>
            {noDots(c.title)}
          </Text>
          <Text size="sm" color="textTertiary" numberOfLines={1} style={styles.fixed}>
            {rowTime(c.addedAt, fmtDay, fmtClock)}
          </Text>
        </View>
        <View style={styles.line}>
          <Text size="sm" color="textTertiary" numberOfLines={1} style={styles.fixed}>
            {sourceShort(t, c)}
          </Text>
          <Text size="sm" weight="medium" numberOfLines={1} style={styles.fixed}>
            {['reference', 'context'].includes((c as InboxCard & { nature?: string }).nature ?? '') ? t('v4.refNature') : t('inb.items', { n: c.counts.items })}
          </Text>
          {first && (
            <>
              <Text size="sm" color="textTertiary">
                →
              </Text>
              <View style={[styles.dot, { backgroundColor: projectColor(first) }]} />
              <Text size="sm" numberOfLines={1} style={styles.shrink}>
                {name(first)}
              </Text>
              {c.projectIds.length > 1 && (
                <Text size="sm" color="textTertiary" numberOfLines={1} style={styles.fixed}>
                  {t('v4.andN', { n: c.projectIds.length })}
                </Text>
              )}
            </>
          )}
          {tag && (
            <View style={[styles.tag, styles.fixed]}>
              <Text size="xs" weight="medium" color="warning" tight numberOfLines={1}>
                {tag}
              </Text>
            </View>
          )}
        </View>
      </View>
      {!edit && onPlace && (
        <Pressable accessibilityRole="button" disabled={busy} onPress={onPlace} style={({ pressed }) => [styles.place, pressed && styles.pressed]} testID="row-place">
          {busy ? (
            <ActivityIndicator size="small" color={colors.textSecondary} />
          ) : (
            <Text size="sm" weight="semibold" tight>
              {t('v4.place')}
            </Text>
          )}
        </Pressable>
      )}
      {!edit && onFix && (
        <Pressable accessibilityRole="button" onPress={onFix} style={({ pressed }) => [styles.fix, pressed && styles.pressed]} testID="row-fix">
          <Text size="sm" weight="semibold" color="warning" tight>
            {t('v4.fix')}
          </Text>
        </Pressable>
      )}
      {!edit && <More onPress={onMore} label={t('del.more')} />}
    </Pressable>
  );
}

/** A 最近收进来 row, one line: icon, title, the result (✓ 项目, 分析中, 没找到需求, 没读出来), 「⋯」. */
export function DoneRow({ c, edit, selected, onPress, onLongPress, onMore }: RowProps) {
  const { t, live } = useApp();
  const pids = c.committed?.projectIds ?? c.projectIds;
  const name = (id: string) => noDots(live.projects[id]?.name ?? '');
  let status: React.ReactNode;
  switch (c.status) {
    case 'committed': {
      // Added as a reference (S2's committed.reference), not as needs: 「✓ X 的上下文」.
      const ref = (c.committed as { reference?: { projectId?: string } } | null | undefined)?.reference;
      status = (
        <>
          <Icon name="check" size={15} color={colors.success} />
          <Text size="sm" color="success" numberOfLines={1} style={styles.result}>
            {ref ? t('v4.refOf', { p: name(ref.projectId ?? pids[0] ?? '') }) : pids.length > 1 ? `${name(pids[0] ?? '')} ${t('v4.andN', { n: pids.length })}` : name(pids[0] ?? '')}
          </Text>
        </>
      );
      break;
    }
    case 'analyzing':
      status = (
        <>
          <ActivityIndicator size="small" color={colors.info} />
          <Text size="sm" color="info">
            {t('v4.analyzing')}
          </Text>
        </>
      );
      break;
    case 'failed':
      status = (
        <Text size="sm" color="textTertiary">
          {t('v4.failed')}
        </Text>
      );
      break;
    default:
      status = (
        <Text size="sm" color="textTertiary">
          {t('inb.none')}
        </Text>
      );
  }
  return (
    <Pressable accessibilityRole="button" onPress={onPress} onLongPress={onLongPress} delayLongPress={400} style={({ pressed }) => [styles.done, selected && styles.rowOn, pressed && !edit && styles.pressed]} testID={edit ? 'inbox-select-row' : 'inbox-card'}>
      {edit && <Check on={!!selected} />}
      <Icon name={ICON[c.kind]} size={15} color={colors.textTertiary} />
      <Text size="md" weight="medium" color="textSecondary" numberOfLines={1} style={styles.title}>
        {noDots(c.title)}
      </Text>
      <View style={styles.status}>{status}</View>
      {!edit && <More onPress={onMore} label={t('del.more')} />}
    </Pressable>
  );
}

/** The thin line between rows, inset from the left like iOS lists. */
export function RowSep() {
  return <View style={styles.sep} />;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 66, paddingVertical: 10, paddingLeft: 18, paddingRight: space[2], backgroundColor: colors.textInverse },
  rowOn: { backgroundColor: colors.infoBg },
  pressed: { backgroundColor: colors.hover },
  main: { flex: 1, minWidth: 0, gap: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  title: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  fixed: { flexShrink: 0 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  tag: { backgroundColor: tones.warning.bg, borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 2 },
  place: { minWidth: 60, height: 32, paddingHorizontal: space[3], borderRadius: radius.full, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.textInverse, alignItems: 'center', justifyContent: 'center' },
  fix: { minWidth: 60, height: 32, paddingHorizontal: space[3], borderRadius: radius.full, borderWidth: 1, borderColor: tones.warning.bg, backgroundColor: tones.warning.bg, alignItems: 'center', justifyContent: 'center' },
  more: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  morePressed: { backgroundColor: colors.hover },
  done: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 46, paddingLeft: 18, paddingRight: space[2] },
  status: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 150 },
  result: { flexShrink: 1 },
  check: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center', marginRight: space[1] },
  checkOn: { backgroundColor: colors.info, borderColor: colors.info },
  sep: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 18 },
});
