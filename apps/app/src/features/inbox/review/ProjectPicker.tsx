/**
 * The project picker (mobile-v2, the user picks the project): search, 「建议」 (the AI's projects with
 * their reasons), 「全部项目」 (current deadline and days left), 「已归档 N 个」 folded, and 新建项目.
 * Opened from B3's suggested project, B4's 「放进」 chip and B6's ⇄.
 */
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Icon, Sheet, Text, TextField } from '@/components/ui';
import { useApp } from '@/state';
import { colors, space } from '@/theme';
import { urgencyTone } from '@/ui/urgency';
import { daysBetween, myProjectIds, type Id } from '@meetless/core';
import { deadlineOf } from '../../needs/model/mobile';
import { projectColors } from '../../home/model/mine';
import type { ReviewMaterial } from './types';

export function ProjectPicker({ open, onClose, material: m, current, onPick, onNew }: {
  open: boolean;
  onClose: () => void;
  material: ReviewMaterial;
  /** The project the item(s) are in now (marked). */
  current: string | null;
  onPick: (projectId: string) => void;
  onNew: () => void;
}) {
  const { t, live, me, today, fmtDay } = useApp();
  const [q, setQ] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const all = useMemo(() => myProjectIds(live, me, { includeArchived: true }), [live, me]);
  // Colours over the active projects only, as everywhere else; archived ones fall back to grey.
  const tones = useMemo(() => projectColors(all.filter((p) => !live.projects[p]?.archived)), [all, live]);
  const color = (pid: string) => colors.avatar[(tones.get(pid) ?? 8) - 1]!;
  const name = (pid: string) => live.projects[pid]?.name ?? pid;
  const match = (pid: string) => !q.trim() || name(pid).toLowerCase().includes(q.trim().toLowerCase());
  const active = all.filter((p) => !live.projects[p]?.archived);
  const archived = all.filter((p) => live.projects[p]?.archived).filter(match);
  const suggested = (m.routing?.candidates ?? []).filter((c) => active.includes(c.projectId)).slice(0, 3);
  const sugIds = new Set(suggested.map((c) => c.projectId));
  const dueOf = (pid: Id) => deadlineOf(live, pid);
  const others = active
    .filter((p) => !sugIds.has(p) && match(p))
    .sort((a, b) => (dueOf(a)?.due ?? '9999') < (dueOf(b)?.due ?? '9999') ? -1 : 1);

  const row = (pid: string, sub: React.ReactNode, k: number) => {
    const on = pid === current;
    return (
      <Pressable key={pid} testID="rv-picker-row" accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => onPick(pid)} style={({ pressed }) => [styles.row, k > 0 && styles.hair, pressed && styles.pressed]}>
        <View style={[styles.bar, { backgroundColor: color(pid) }]} />
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text size="md" weight="medium" numberOfLines={1}>
            {name(pid)}
          </Text>
          {sub}
        </View>
        {on ? <Icon name="check" size={16} color="text" /> : null}
      </Pressable>
    );
  };
  const deadline = (pid: string) => {
    const r = dueOf(pid);
    if (!r) return <Text size="sm" color="textTertiary">{t('rv.picker.noRound')}</Text>;
    const n = daysBetween(today, r.due);
    return (
      <Text size="sm" color="textTertiary" numberOfLines={1}>
        {`${r.title || t('round', { n: r.n })}  ${fmtDay(r.due)}  `}
        <Text size="sm" style={{ color: urgencyTone(n).fg }}>
          {n < 0 ? t('round.over', { n: -n }) : t('round.left', { n })}
        </Text>
      </Text>
    );
  };

  const shownSug = suggested.filter((c) => match(c.projectId));
  return (
    <Sheet open={open} onClose={onClose} title={t('rv.pickProject')} height={0.85}>
      <View testID="rv-picker" style={{ gap: space[3] }}>
        <TextField testID="rv-picker-search" placeholder={t('rv.picker.search')} value={q} onChangeText={setQ} />
        {shownSug.length ? (
          <View style={{ gap: space[1] }}>
            <Text size="sm" weight="semibold" color="textSecondary">
              {t('rv.picker.suggest')}
            </Text>
            <View style={styles.group}>
              {shownSug.map((c, k) =>
                row(
                  c.projectId,
                  <Text size="sm" color="textTertiary" numberOfLines={2}>
                    {c.reason}
                  </Text>,
                  k,
                ),
              )}
            </View>
          </View>
        ) : null}
        {others.length ? (
          <View style={{ gap: space[1] }}>
            <Text size="sm" weight="semibold" color="textSecondary">
              {t('rv.picker.all')}
            </Text>
            <View style={styles.group}>{others.map((pid, k) => row(pid, deadline(pid), k))}</View>
          </View>
        ) : null}
        {archived.length ? (
          <View style={{ gap: space[1] }}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: showArchived }} onPress={() => setShowArchived((v) => !v)} style={styles.fold}>
              <Text size="sm" weight="semibold" color="textSecondary" style={{ flex: 1 }}>
                {t('rv.picker.archived', { n: archived.length })}
              </Text>
              <Icon name={showArchived ? 'down' : 'chevron'} size={14} color="textTertiary" />
            </Pressable>
            {showArchived ? <View style={styles.group}>{archived.map((pid, k) => row(pid, deadline(pid), k))}</View> : null}
          </View>
        ) : null}
        <Pressable testID="rv-picker-new" accessibilityRole="button" onPress={onNew} style={[styles.group, styles.row]}>
          <View style={styles.plus}>
            <Icon name="plus" size={14} color="textSecondary" />
          </View>
          <View style={{ flex: 1 }}>
            <Text size="md" weight="medium">
              {t('rv.newProject')}
            </Text>
            <Text size="sm" color="textTertiary">
              {t('rv.newProjectSub')}
            </Text>
          </View>
        </Pressable>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: colors.textInverse, borderWidth: 1, borderColor: colors.border, borderRadius: 14, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 11 },
  hair: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderStrong },
  pressed: { backgroundColor: colors.hover },
  bar: { width: 5, height: 22, borderRadius: 3 },
  fold: { flexDirection: 'row', alignItems: 'center', paddingVertical: 4 },
  plus: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
});
