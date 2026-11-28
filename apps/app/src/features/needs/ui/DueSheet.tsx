/**
 * 选截止 (every need gets a date when it comes in): shortcuts, the project's open deadlines, a date,
 * one date for all (default) or one per item, and the new deadline's title. No skip: closing the
 * sheet submits nothing. Used by the inbox review (before a commit) and 新需求.
 */
import { useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { DateField } from '../../projects/ui/fields';
import { NativeDate } from './NativeDate';
import { Button, Segmented, Sheet, Text, TextField } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import { projectRounds, type Id, type IsoDate, type Round } from '@meetless/core';
import { dueShortcuts, type DuePick } from '../model/due';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SHORT_KEY = { today: 'due.today', tomorrow: 'due.tomorrow', friday: 'due.friday', nextFriday: 'due.nextFriday', monday: 'due.monday', monthEnd: 'due.monthEnd', nextMonthEnd: 'due.nextMonthEnd' } as const;

/** One item's choice: shortcuts and deadlines as chips, plus a date; a new date shows the title field. */
function Picker({ rounds, value, onChange, title, setTitle, compact }: {
  rounds: Round[];
  value: DuePick | null;
  onChange: (p: DuePick) => void;
  title: string;
  setTitle?: (t: string) => void;
  compact?: boolean;
}) {
  const { t, today, fmtDay, locale } = useApp();
  const pickDate = (due: IsoDate) => {
    const r = rounds.find((x) => x.due === due);
    onChange(r ? { kind: 'round', roundId: r.id, due } : { kind: 'new', due, title });
  };
  const on = (due: IsoDate) => value?.due === due;
  return (
    <View style={{ gap: space[2] }}>
      <View style={styles.chips}>
        {dueShortcuts(today).map((s) => (
          <Pressable key={s.key} testID={`due-${s.key}`} accessibilityRole="button" accessibilityState={{ selected: on(s.due) }} onPress={() => pickDate(s.due)} style={[styles.chip, on(s.due) && styles.chipOn]}>
            <Text size="sm" color={on(s.due) ? 'textInverse' : 'text'} tight>
              {`${t(SHORT_KEY[s.key])} ${fmtDay(s.due)}`}
            </Text>
          </Pressable>
        ))}
      </View>
      {rounds.length ? (
        <View style={compact ? styles.chips : styles.list}>
          {rounds.map((r) => {
            const sel = value?.kind === 'round' && value.roundId === r.id;
            return compact ? (
              <Pressable key={r.id} accessibilityRole="button" onPress={() => onChange({ kind: 'round', roundId: r.id, due: r.due })} style={[styles.chip, sel && styles.chipOn]}>
                <Text size="sm" color={sel ? 'textInverse' : 'text'} tight numberOfLines={1}>{`${r.title || t('round', { n: r.n })} ${fmtDay(r.due)}`}</Text>
              </Pressable>
            ) : (
              <Pressable key={r.id} testID="due-round" accessibilityRole="radio" accessibilityState={{ selected: sel }} onPress={() => onChange({ kind: 'round', roundId: r.id, due: r.due })} style={[styles.row, sel && styles.rowOn]}>
                <Text size="md" style={{ flex: 1 }} numberOfLines={1}>
                  {r.title || t('round', { n: r.n })}
                </Text>
                <Text size="sm" color="textTertiary">
                  {fmtDay(r.due)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {compact ? null : Platform.OS === 'web' ? (
        <View style={styles.dateRow}>
          <Text size="sm" color="textSecondary">
            {t('due.otherDay')}
          </Text>
          <DateField testID="due-date" label={t('due.otherDay')} value={value?.due ?? ''} onChange={(v) => DAY.test(v) && pickDate(v)} />
        </View>
      ) : (
        <View style={styles.dateRow}>
          <Text size="sm" color="textSecondary">
            {t('due.otherDay')}
          </Text>
          <NativeDate testID="due-date" value={value?.due ?? null} minimum={today} locale={locale} onChange={pickDate} />
        </View>
      )}
      {value?.kind === 'new' && setTitle ? (
        <View style={{ gap: 4 }}>
          <Text size="sm" color="textSecondary">
            {t('due.newTitle', { d: fmtDay(value.due) })}
          </Text>
          <TextField testID="due-title" value={title} onChangeText={setTitle} />
        </View>
      ) : null}
    </View>
  );
}

export function DueSheet({ open, onClose, projectId, items, defaultTitle, onConfirm, confirmLabel }: {
  open: boolean;
  onClose: () => void;
  /** Whose deadlines to offer (null: a new project, dates only). */
  projectId: Id | null;
  items: { id: string; text: string }[];
  /** The new deadline's title: the overall task's text, or the first item's. */
  defaultTitle: string;
  onConfirm: (picks: Map<string, DuePick>) => void;
  confirmLabel?: string;
}) {
  const { t, live } = useApp();
  const rounds = useMemo(
    () => (projectId ? projectRounds(live, projectId).filter((r) => r.status !== 'delivered' && !r.span && !r.removed).sort((a, b) => (a.due < b.due ? -1 : 1)) : []),
    [live, projectId],
  );
  const [mode, setMode] = useState<'all' | 'each'>('all');
  const [all, setAll] = useState<DuePick | null>(null);
  const [each, setEach] = useState<Map<string, DuePick>>(new Map());
  const [title, setTitle] = useState(defaultTitle);
  useEffect(() => {
    if (!open) return;
    setMode('all');
    setAll(null);
    setEach(new Map());
    setTitle(defaultTitle);
  }, [open, defaultTitle]);
  const withTitle = (p: DuePick): DuePick => (p.kind === 'new' ? { ...p, title: title.trim() || defaultTitle } : p);
  const ready = mode === 'all' ? !!all : items.every((i) => each.has(i.id));
  const confirm = () => {
    const out = new Map<string, DuePick>();
    for (const i of items) {
      const p = mode === 'all' ? all : each.get(i.id);
      if (p) out.set(i.id, withTitle(p));
    }
    onConfirm(out);
  };
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('due.title')}
      footer={<Button testID="due-confirm" variant="primary" label={confirmLabel ?? t('due.confirm')} disabled={!ready} onPress={confirm} style={{ flex: 1, minHeight: 48 }} />}
    >
      <View testID="due-sheet" style={{ gap: space[3] }}>
        <Text size="sm" color="textSecondary">
          {t('due.sub', { n: items.length })}
        </Text>
        {items.length > 1 ? (
          <Segmented size="sm" value={mode} onChange={setMode} options={[{ value: 'all', label: t('due.all') }, { value: 'each', label: t('due.each') }]} />
        ) : null}
        {mode === 'all' ? (
          <Picker rounds={rounds} value={all} onChange={(p) => setAll(withTitle(p))} title={title} setTitle={setTitle} />
        ) : (
          <View style={{ gap: space[4] }}>
            {items.map((i) => (
              <View key={i.id} style={{ gap: space[1] }}>
                <Text size="md" weight="medium" numberOfLines={2}>
                  {i.text}
                </Text>
                <Picker rounds={rounds} value={each.get(i.id) ?? null} onChange={(p) => setEach((m) => new Map(m).set(i.id, withTitle(p)))} title={title} compact />
              </View>
            ))}
          </View>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: radius.full, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.bg },
  chipOn: { backgroundColor: colors.text, borderColor: colors.text },
  list: { borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2], paddingHorizontal: space[3], paddingVertical: 11, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, backgroundColor: colors.textInverse },
  rowOn: { backgroundColor: colors.selected },
  dateRow: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
});
