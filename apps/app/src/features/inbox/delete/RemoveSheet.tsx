import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { noDots } from '@meetless/core';
import { Sheet, Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space, tones } from '@/theme';
import { Icon } from '../../chat/ui/icons';
import { getMaterial, type ApiFn, type InboxCard, type InboxMaterial } from '../model/api';
import { projectColor } from '../ui/MaterialCard';
import { undoImpact } from './impact';
import { RED } from './parts';

const ACTION_KEY = { delete: 'del.act.delete', restore: 'del.act.restore', unmerge: 'del.act.unmerge' } as const;

/**
 * D4 移除已放进项目的材料, for one material or a batch: 「只从列表移除」 (project content stays, sources
 * still open) or 「撤销并删除」 (undo the commit, then delete), with what the undo does item by item
 * and amber warnings for items changed since. 撤销并删除 is off once the undo window has passed.
 */
export function RemoveSheet({ cards, onClose, onRemove }: { cards: InboxCard[] | null; onClose: () => void; onRemove: (mode: 'hide' | 'undo') => void }) {
  const { t, live, api, fmtDay } = useApp();
  const [m, setM] = useState<InboxMaterial | null>(null);
  const single = cards?.length === 1 ? cards[0]! : null;
  useEffect(() => {
    setM(null);
    if (!single) return;
    let live = true;
    void getMaterial(api as unknown as ApiFn, single.id)
      .then((x) => live && setM(x))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [single, api]);
  if (!cards) return null;
  const name = (id: string) => noDots(live.projects[id]?.name ?? '');
  const projectIds = [...new Set(cards.flatMap((c) => c.committed?.projectIds ?? c.projectIds))];
  const count = cards.reduce((n, c) => n + (c.committed?.count ?? c.counts.items), 0);
  const impact = m ? undoImpact(t, live, m, fmtDay) : null;
  const undoUntil = (m?.committed as { undoUntil?: string } | null | undefined)?.undoUntil;
  const codes = !!impact?.rows.some((r) => r.code);
  const canUndo = !undoUntil || Date.parse(undoUntil) > Date.now();
  const title = single ? t('del.removeTitle', { title: noDots(single.title) }) : t('del.removeMany', { n: cards.length });

  return (
    <Sheet open onClose={onClose} title={title} height="auto">
      <View style={styles.sub}>
        <Text size="sm" color="textSecondary">
          {t('del.putInto')}
        </Text>
        {projectIds.map((id) => (
          <View key={id} style={styles.chip}>
            <View style={[styles.bar, { backgroundColor: projectColor(id) }]} />
            <Text size="sm">{name(id)}</Text>
          </View>
        ))}
      </View>

      <Pressable accessibilityRole="button" onPress={() => onRemove('hide')} style={({ pressed }) => [styles.option, pressed && styles.pressed]} testID="del-hide">
        <View style={styles.optHead}>
          <Icon name="x" size={18} color={colors.text} />
          <Text size="md" weight="semibold">
            {t('del.hide')}
          </Text>
        </View>
        <Text size="sm" color="textSecondary">
          {t('del.hideBody', { p: projectIds.map(name).join('、'), n: count })}
        </Text>
      </Pressable>

      <Pressable accessibilityRole="button" disabled={!canUndo} onPress={() => onRemove('undo')} style={({ pressed }) => [styles.option, pressed && styles.pressed, !canUndo && styles.off]} testID="del-undo">
        <View style={styles.optHead}>
          <Icon name="left" size={18} color={RED} />
          <Text size="md" weight="semibold" style={{ color: RED }}>
            {t('del.undo')}
          </Text>
        </View>
        <Text size="sm" color="textSecondary">
          {!canUndo ? t('del.undoExpired') : t('del.undoBody', { p: impact?.projects ?? projectIds.length, n: impact?.rows.length || count })}
        </Text>
        {canUndo &&
          impact?.rows.map((r) => (
            <View key={r.key} style={styles.row}>
              {codes && (
                <Text size="sm" mono color="textTertiary" style={styles.code}>
                  {r.code ?? ''}
                </Text>
              )}
              <Text size="md" color={r.gone ? 'textTertiary' : 'text'} numberOfLines={1} style={styles.grow}>
                {r.gone ? `${r.text}　${t('del.gone')}` : r.text}
              </Text>
              <Text size="sm" color="textTertiary">
                {t(ACTION_KEY[r.action])}
              </Text>
            </View>
          ))}
        {canUndo &&
          impact?.warnings.map((w) => (
            <View key={w} style={styles.warn}>
              <Text size="sm" color="warning">
                {w}
              </Text>
            </View>
          ))}
      </Pressable>

      <Pressable accessibilityRole="button" onPress={onClose} style={styles.cancel} testID="del-sheet-cancel">
        <Text size="md" weight="medium">
          {t('common.cancel')}
        </Text>
      </Pressable>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  sub: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.surface, borderRadius: radius.md, paddingHorizontal: space[2], paddingVertical: 3 },
  bar: { width: 3, height: 13, borderRadius: 2 },
  option: { borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: space[4], gap: space[2], backgroundColor: colors.textInverse },
  pressed: { backgroundColor: colors.hover },
  off: { opacity: 0.55 },
  optHead: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingVertical: 2 },
  code: { width: 32 },
  grow: { flex: 1 },
  warn: { backgroundColor: tones.warning.bg, borderRadius: radius.lg, padding: space[3] },
  cancel: { backgroundColor: colors.surface, borderRadius: 14, alignItems: 'center', paddingVertical: space[3] + 2, marginTop: space[1] },
});
