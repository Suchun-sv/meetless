import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { noDots, type NeedStatus } from '@meetless/core';
import type { Translator } from '@meetless/i18n';
import { Sheet, Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space, tones } from '@/theme';
import { Icon } from '../../chat/ui/icons';
import { getMaterial, undoPreview, type ApiFn, type InboxCard, type InboxMaterial, type InboxUndoPreview } from '../model/api';
import { projectColor } from '../ui/MaterialCard';
import { undoImpact, type ImpactRow } from './impact';
import { RED } from './parts';

const ACTION_KEY = { delete: 'del.act.delete', restore: 'del.act.restore', unmerge: 'del.act.restore' } as const;

/** The rows, counts and warnings D4 shows, from the server's preview. */
function fromPreview(t: Translator['t'], p: InboxUndoPreview, fmtDay: (d: string) => string, name: (id: string) => string) {
  const rows: ImpactRow[] = p.items.map((x, i) => ({
    key: `${x.needId}:${i}`,
    code: x.code,
    text: x.action === 'revert-due' ? (x.to ? t('del.dueBack', { d: fmtDay(x.to) }) : t('del.dueNone')) : noDots(x.title),
    action: x.action === 'delete' ? 'delete' : 'restore',
    gone: false,
    projectId: x.projectId,
  }));
  for (const d of p.deadlines) rows.push({ key: `dl:${d.roundId}`, code: null, text: t('del.dlRow', { title: noDots(d.title), d: fmtDay(d.due) }), action: 'delete', gone: false, projectId: d.projectId });
  // Someone else's change since the commit: one warning per need, its latest status if that changed.
  const byNeed = new Map<string, InboxUndoPreview['changedSince'][number]>();
  for (const c of p.changedSince) if (!c.byMe && (c.what === 'status' || !byNeed.has(c.needId) || byNeed.get(c.needId)!.what !== 'status')) byNeed.set(c.needId, c);
  const warnings = [...byNeed.values()].map((c) =>
    c.what === 'status' && c.status ? t('del.changedBy', { code: c.code, name: c.byName, status: t(`st.${c.status as NeedStatus}`) }) : t('del.changedByWhat', { code: c.code, name: c.byName }),
  );
  if (p.newProject) warnings.push(t('del.projArchive', { name: name(p.newProject) }));
  return { rows, projects: p.projectIds.length, warnings, count: p.items.length };
}

/**
 * D4 移除已放进项目的材料, for one material or a batch: 「只从列表移除」 (project content stays, sources
 * still open) or 「撤销并删除」 (undo the commit, then delete), with what the undo does item by item
 * and amber warnings for items changed since. 撤销并删除 is off once the undo window has passed.
 */
export function RemoveSheet({ cards, onClose, onRemove }: { cards: InboxCard[] | null; onClose: () => void; onRemove: (mode: 'hide' | 'undo') => void }) {
  const { t, live, api, fmtDay } = useApp();
  const [m, setM] = useState<InboxMaterial | null>(null);
  const [preview, setPreview] = useState<InboxUndoPreview | null>(null);
  const single = cards?.length === 1 ? cards[0]! : null;
  useEffect(() => {
    setM(null);
    setPreview(null);
    if (!single) return;
    let on = true;
    const call = api as unknown as ApiFn;
    // The server's preview when it has one; otherwise the material, worked out here.
    void Promise.resolve()
      .then(() => undoPreview(call, single.id))
      .then((p) => on && setPreview(p))
      .catch(() =>
        getMaterial(call, single.id)
          .then((x) => on && setM(x))
          .catch(() => undefined),
      );
    return () => {
      on = false;
    };
  }, [single, api]);
  if (!cards) return null;
  const name = (id: string) => noDots(live.projects[id]?.name ?? '');
  const projectIds = [...new Set(cards.flatMap((c) => c.committed?.projectIds ?? c.projectIds))];
  const count = cards.reduce((n, c) => n + (c.committed?.count ?? c.counts.items), 0);
  const impact = preview ? fromPreview(t, preview, fmtDay, name) : m ? { ...undoImpact(t, live, m, fmtDay), count: m.items.length } : null;
  const undoUntil = preview?.undoUntil ?? (m?.committed as { undoUntil?: string } | null | undefined)?.undoUntil;
  // Only whoever brought it in may undo it in a shared project: no option at all for anyone else.
  const showUndo = preview?.reason !== 'addedBy';
  const canUndo = preview ? preview.allowed : !undoUntil || Date.parse(undoUntil) > Date.now();
  const codes = !!impact?.rows.some((r) => r.code);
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

      {showUndo && (
        <Pressable accessibilityRole="button" disabled={!canUndo} onPress={() => onRemove('undo')} style={({ pressed }) => [styles.option, pressed && styles.pressed, !canUndo && styles.off]} testID="del-undo">
          <View style={styles.optHead}>
            <Icon name="undo" size={18} color={RED} />
            <Text size="md" weight="semibold" style={{ color: RED }}>
              {t('del.undo')}
            </Text>
          </View>
          <Text size="sm" color="textSecondary">
            {!canUndo ? t('del.undoExpired') : t('del.undoBody', { p: impact?.projects ?? projectIds.length, n: impact?.count || count })}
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
      )}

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
