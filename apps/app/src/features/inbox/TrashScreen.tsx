import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { noDots } from '@meetless/core';
import { Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, space, useLayout } from '@/theme';
import { Icon, type IconName } from '../chat/ui/icons';
import { ConfirmDialog, RED, SwipeRow, type ConfirmSpec } from './delete/parts';
import { listTrash, purgeMaterial, restoreMaterial, type ApiFn, type CardKind, type InboxTrashCard } from './model/api';
import { inboxChanged } from './model/watch';

const ICON: Record<CardKind, IconName> = { text: 'pen', pdf: 'file', docx: 'file', image: 'image', mail: 'mail', chat: 'chat', proposal: 'sparkles' };

/**
 * D6 最近删除 (需求页): deleted materials kept 30 days. Each row: what it was, when and how it was
 * deleted, what restoring does, days left (amber within 3) and 恢复. Swipe left to delete for good
 * (with a confirm); 全部恢复 and 全部永久删除 at the bottom.
 */
export function TrashScreen() {
  const { t, live, api, fmtDay, notify, errorText } = useApp();
  const { phone } = useLayout();
  const call = api as unknown as ApiFn;
  const [items, setItems] = useState<InboxTrashCard[] | null>(null);
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const load = useCallback(async () => {
    try {
      setItems((await listTrash(call)).items);
    } catch (e) {
      setItems([]);
      notify('error', errorText((e as { code?: string }).code ?? 'ERROR'));
    }
  }, [call, notify, errorText]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const restore = async (ids: string[]) => {
    for (const id of ids) await restoreMaterial(call, id).catch((e: { code?: string }) => notify('error', errorText(e.code ?? 'ERROR')));
    inboxChanged();
    notify('info', t('del.restored', { n: ids.length }));
    void load();
  };
  const purge = (ids: string[], one?: InboxTrashCard) =>
    setConfirm({
      title: one ? t('del.purgeOne', { title: noDots(one.title) }) : t('del.purgeAll', { n: ids.length }),
      lines: [t('del.purgeBody')],
      confirm: t('del.purge'),
      onConfirm: async () => {
        for (const id of ids) await purgeMaterial(call, id).catch(() => undefined);
        void load();
      },
    });

  const name = (id: string) => noDots(live.projects[id]?.name ?? '');
  const how = (x: InboxTrashCard) => (x.status === 'empty' ? t('del.how.empty') : t(`del.how.${x.mode}`));
  const note = (x: InboxTrashCard) => {
    const p = (x.committed?.projectIds ?? x.projectIds).map(name).filter(Boolean).join('、');
    if (x.mode === 'undo') return t('del.note.undo', { n: x.counts.items, p });
    if (x.mode === 'hide') return t('del.note.hide');
    return null;
  };
  const left = (x: InboxTrashCard) => Math.max(0, Math.ceil((Date.parse(x.purgeAt) - Date.now()) / 864e5));
  const deleted = (x: InboxTrashCard) => {
    const d = x.deletedAt.slice(0, 10);
    return d === new Date().toISOString().slice(0, 10) ? t('del.today') : fmtDay(d);
  };

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: phone ? space[4] : space[8] }]} testID="inbox-trash">
        <View style={styles.column}>
          <Text size="sm" color="textSecondary">
            {t('del.trashIntro')}
          </Text>
          {items && items.length === 0 && (
            <Text size="sm" color="textTertiary" style={styles.empty}>
              {t('del.trashEmpty')}
            </Text>
          )}
          {items && items.length > 0 && (
            <View style={styles.list}>
              {items.map((x, i) => {
                const n = left(x);
                const nt = note(x);
                return (
                  <SwipeRow key={x.id} actions={[{ label: t('del.purge'), icon: 'x', tone: 'red', onPress: () => purge([x.id], x), testID: 'trash-purge' }]}>
                    <View style={[styles.row, i > 0 && styles.sep]} testID="trash-row">
                      <View style={styles.icon}>
                        <Icon name={ICON[x.kind]} size={20} color={colors.textSecondary} />
                      </View>
                      <View style={styles.main}>
                        <Text size="md" weight="semibold" numberOfLines={1}>
                          {noDots(x.title)}
                        </Text>
                        <Text size="sm" color="textTertiary">{`${t('del.deletedOn', { d: deleted(x) })}　${how(x)}`}</Text>
                        {nt && (
                          <Text size="sm" color="textSecondary">
                            {nt}
                          </Text>
                        )}
                      </View>
                      <View style={styles.side}>
                        <Text size="sm" color={n <= 3 ? 'warning' : 'textTertiary'} weight={n <= 3 ? 'medium' : 'regular'}>
                          {t('del.daysLeft', { n })}
                        </Text>
                        <Pressable accessibilityRole="button" onPress={() => void restore([x.id])} style={styles.restore} testID="trash-restore">
                          <Text size="md" weight="medium">
                            {t('del.restore')}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  </SwipeRow>
                );
              })}
            </View>
          )}
          {items && items.length > 0 && (
            <View style={styles.bottom}>
              <Pressable accessibilityRole="button" onPress={() => void restore(items.map((x) => x.id))} style={styles.restoreAll} testID="trash-restore-all">
                <Text size="md" weight="medium">
                  {t('del.restoreAll')}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => purge(items.map((x) => x.id))} testID="trash-purge-all">
                <Text size="md" weight="medium" style={{ color: RED }}>
                  {t('del.purgeAllBtn')}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>
      <ConfirmDialog spec={confirm} onClose={() => setConfirm(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingTop: space[2], paddingBottom: 120 },
  column: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: space[4] },
  empty: { paddingVertical: space[6], textAlign: 'center' },
  list: { borderWidth: 1, borderColor: colors.border, borderRadius: 16, backgroundColor: colors.textInverse, overflow: 'hidden' },
  row: { flexDirection: 'row', gap: 14, padding: space[3] + 2, backgroundColor: colors.textInverse },
  sep: { borderTopWidth: 1, borderTopColor: colors.border },
  icon: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  main: { flex: 1, minWidth: 0, gap: 2 },
  side: { alignItems: 'flex-end', gap: space[2] },
  restore: { backgroundColor: colors.surface, borderRadius: 10, paddingHorizontal: space[4], paddingVertical: space[2] },
  bottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  restoreAll: { backgroundColor: colors.surface, borderRadius: 12, paddingHorizontal: space[5], paddingVertical: space[3] },
});
