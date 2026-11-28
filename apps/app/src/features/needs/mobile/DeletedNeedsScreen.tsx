/**
 * A project's 「最近删除」 for needs (mobile-v2-delete D8, laid out like D6): one row per deletion,
 * with what went with it, 还剩 N 天 (amber within 3 days) and 恢复; 全部恢复 at the bottom.
 */
import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, space } from '@/theme';
import { daysBetween, type Id } from '@meetless/core';
import { deletedNeeds, restoreNeed, type ApiFn, type DeletedNeedCard } from '../model/deleted';

export function DeletedNeedsScreen({ projectId }: { projectId: Id }) {
  const { t, api, today, fmtDay, live, notify, errorText } = useApp();
  const call = api as unknown as ApiFn;
  const [list, setList] = useState<DeletedNeedCard[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setList((await deletedNeeds(call, projectId)).needs);
    } catch (e) {
      setList([]);
      notify('error', errorText(e instanceof Error ? e.message : 'NETWORK'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);
  useEffect(() => void load(), [load]);

  const restore = async (ids: Id[]) => {
    setBusy(ids.length > 1 ? 'all' : ids[0]!);
    try {
      for (const id of ids) await restoreNeed(call, projectId, id);
      notify('info', t('nd.restored'));
      await load();
    } catch (e) {
      notify('error', errorText(e instanceof Error ? e.message : 'NETWORK'));
    } finally {
      setBusy(null);
    }
  };
  const day = (iso: string) => (iso.slice(0, 10) === today ? t('tl.today') : fmtDay(iso.slice(0, 10)));
  const who = (id: Id) => live.users[id]?.displayName ?? id;

  return (
    <ScrollView testID="page-deleted-needs" contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={false} onRefresh={() => void load()} />}>
      {/* The shell draws the large title 「最近删除」. */}
      <Text size="md" color="textSecondary" style={styles.intro}>
        {t('nd.recentIntro')}
      </Text>
      {list && list.length === 0 ? (
        <Text size="md" color="textSecondary" style={styles.intro}>
          {t('nd.recentEmpty')}
        </Text>
      ) : null}
      {list && list.length ? (
        <View style={styles.group}>
          {list.map((d, k) => {
            const left = daysBetween(today, d.restoreUntil.slice(0, 10));
            return (
              <View key={d.id} testID="nd-row" style={[styles.row, k > 0 && styles.hair]}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text size="md" weight="semibold" numberOfLines={2}>
                    <Text size="sm" mono color="textTertiary">{`${d.code}  `}</Text>
                    {d.title}
                  </Text>
                  <Text size="sm" color="textTertiary">{`${t('nd.deletedOn', { d: day(d.deletedAt) })}   ${who(d.deletedBy)}`}</Text>
                  {d.with.length ? (
                    <Text size="sm" color="textSecondary">
                      {t('nd.withLine', { codes: d.with.map((w) => w.code).join('、') })}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.right}>
                  <Text size="sm" tight style={{ color: left <= 3 ? colors.warning : colors.textTertiary }} weight={left <= 3 ? 'semibold' : 'regular'}>
                    {t('nd.left', { n: Math.max(0, left) })}
                  </Text>
                  <Button testID="nd-restore" size="sm" label={t('nd.restore')} busy={busy === d.id} disabled={!!busy} onPress={() => void restore([d.id])} />
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
      {list && list.length > 1 ? (
        <View style={{ paddingHorizontal: 16, paddingTop: space[4], flexDirection: 'row' }}>
          <Button testID="nd-restore-all" label={t('nd.restoreAll')} busy={busy === 'all'} disabled={!!busy} onPress={() => void restore(list.map((d) => d.id))} />
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 160 },
  intro: { paddingHorizontal: 20, paddingTop: space[2], paddingBottom: space[4], lineHeight: 22 },
  group: { marginHorizontal: 16, backgroundColor: colors.textInverse, borderWidth: 1, borderColor: colors.border, borderRadius: 14, overflow: 'hidden' },
  row: { flexDirection: 'row', gap: space[3], paddingHorizontal: 16, paddingVertical: 14 },
  hair: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderStrong },
  right: { alignItems: 'flex-end', gap: space[2] },
});
