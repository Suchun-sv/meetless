import { useEffect, useMemo, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { Id } from '@meetless/core';
import type { WorkLink } from '@meetless/api';
import { Button, Icon, Sheet, Text, TextField } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import { kindOf, ownLinks, useWorkbench } from './model';
import { WorkFrame } from './WorkFrame';

const KIND_TAG: Record<WorkLink['kind'], string> = { paseo: 'Paseo', code: 'Code', web: '' };

/**
 * The project's 工作台: a tab per link (managed Paseo links first, then the user's own) and the page.
 * Pages already opened stay loaded (hidden) while another tab shows, so switching keeps their state.
 */
export function WorkbenchPane({ projectId, onClose }: { projectId: Id; onClose?: () => void }) {
  const { t } = useApp();
  const { data, error, saveOwn } = useWorkbench(projectId);
  const links = data?.links ?? [];
  const [active, setActive] = useState<string | null>(null);
  const [opened, setOpened] = useState<string[]>([]);
  const [reloads, setReloads] = useState<Record<string, number>>({});
  const [manage, setManage] = useState(false);
  const cur = links.find((l) => l.id === active) ?? links[0] ?? null;
  useEffect(() => {
    if (cur && !opened.includes(cur.id)) setOpened((o) => [...o, cur.id]);
  }, [cur, opened]);

  const openOut = (url: string) => {
    if (Platform.OS === 'web') globalThis.open?.(url, '_blank', 'noopener');
    else void Linking.openURL(url);
  };

  return (
    <View style={styles.pane} testID="workbench">
      <View style={styles.bar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs} style={{ flex: 1 }}>
          {links.map((l) => {
            const on = l.id === cur?.id;
            return (
              <Pressable key={l.id} onPress={() => setActive(l.id)} style={[styles.tab, on && styles.tabOn]} testID={`wb-tab-${l.id}`}>
                {KIND_TAG[l.kind] ? (
                  <Text size="xs" color="textTertiary" tight>
                    {KIND_TAG[l.kind]}
                  </Text>
                ) : null}
                <Text size="sm" weight={on ? 'semibold' : 'regular'} tight numberOfLines={1} style={{ maxWidth: 180 }}>
                  {l.label}
                </Text>
              </Pressable>
            );
          })}
          <Pressable onPress={() => setManage(true)} style={styles.tab} accessibilityLabel={t('wb.add')} testID="wb-manage">
            <Icon name="plus" size={16} color="textSecondary" />
          </Pressable>
        </ScrollView>
        {cur ? (
          <>
            <Pressable onPress={() => setReloads((r) => ({ ...r, [cur.id]: (r[cur.id] ?? 0) + 1 }))} hitSlop={6} style={styles.act} accessibilityLabel={t('wb.reload')}>
              <Text size="sm" color="textSecondary" tight>
                ↻
              </Text>
            </Pressable>
            <Pressable onPress={() => openOut(cur.url)} hitSlop={6} style={styles.act} accessibilityLabel={t('wb.openOut')}>
              <Text size="sm" color="textSecondary" tight>
                ↗
              </Text>
            </Pressable>
          </>
        ) : null}
        {onClose ? (
          <Pressable onPress={onClose} hitSlop={6} style={styles.act} accessibilityLabel={t('wb.close')} testID="wb-close">
            <Icon name="close" size={16} color="textSecondary" />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.body}>
        {links.length === 0 ? (
          <View style={styles.empty}>
            <Text weight="medium">{error ? t('wb.loadFail') : data ? t('wb.empty') : ' '}</Text>
            {data ? (
              <>
                <Text size="sm" color="textSecondary" align="center">
                  {t('wb.emptyHint')}
                </Text>
                <Button label={t('wb.add')} size="sm" onPress={() => setManage(true)} />
              </>
            ) : null}
          </View>
        ) : (
          links
            .filter((l) => opened.includes(l.id))
            .map((l) => (
              <View key={`${l.id}:${reloads[l.id] ?? 0}`} style={[StyleSheet.absoluteFill, l.id === cur?.id ? styles.shown : styles.hidden]} pointerEvents={l.id === cur?.id ? 'auto' : 'none'}>
                <WorkFrame url={l.url} title={l.label} />
              </View>
            ))
        )}
      </View>
      <ManageSheet open={manage} onClose={() => setManage(false)} links={links} save={saveOwn} onAdded={(id) => setActive(id)} />
    </View>
  );
}

function ManageSheet({ open, onClose, links, save, onAdded }: { open: boolean; onClose: () => void; links: WorkLink[]; save: ReturnType<typeof useWorkbench>['saveOwn']; onAdded: (id: string) => void }) {
  const { t, errorText } = useApp();
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const own = useMemo(() => ownLinks({ links, managedAt: null, layout: null }), [links]);
  const managed = links.filter((l) => l.managed);

  const add = async () => {
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) return setErr(t('wb.badUrl'));
    setBusy(true);
    const r = await save([...own, { kind: kindOf(u), label: label.trim(), url: u }]);
    setBusy(false);
    if ('error' in r) return setErr(r.error === 'BAD_REQUEST' ? t('wb.badUrl') : errorText(r.error));
    const added = ownLinks(r.data).pop();
    if (added) onAdded(added.id);
    setLabel('');
    setUrl('');
    setErr(null);
    onClose();
  };
  const remove = async (id: string) => {
    setBusy(true);
    const r = await save(own.filter((l) => l.id !== id));
    setBusy(false);
    if ('error' in r) setErr(errorText(r.error));
  };

  return (
    <Sheet open={open} onClose={onClose} title={t('wb.title')}>
      {managed.length > 0 ? (
        <View style={styles.group}>
          <Text size="xs" color="textTertiary">
            {t('wb.managedNote')}
          </Text>
          {managed.map((l) => (
            <View key={l.id} style={styles.row}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" weight="medium" numberOfLines={1}>
                  {l.label}
                </Text>
                <Text size="xs" color="textTertiary" numberOfLines={1}>
                  {l.url}
                </Text>
              </View>
              <Text size="xs" color="textTertiary">
                {t('wb.managed')}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {own.length > 0 ? (
        <View style={styles.group}>
          {own.map((l) => (
            <View key={l.id} style={styles.row}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" weight="medium" numberOfLines={1}>
                  {l.label}
                </Text>
                <Text size="xs" color="textTertiary" numberOfLines={1}>
                  {l.url}
                </Text>
              </View>
              <Pressable onPress={() => void remove(l.id)} hitSlop={6} disabled={busy}>
                <Text size="sm" color="danger">
                  {t('wb.remove')}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.group}>
        <TextField label={t('wb.url')} value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} placeholder="https://" testID="wb-url" />
        <TextField label={t('wb.label')} value={label} onChangeText={setLabel} error={err ?? undefined} onSubmitEditing={() => void add()} testID="wb-label" />
        <Button label={t('wb.add')} variant="primary" size="sm" busy={busy} onPress={() => void add()} style={{ alignSelf: 'flex-start' }} testID="wb-add" />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  pane: { flex: 1, backgroundColor: colors.bg },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space[1], paddingHorizontal: space[2], minHeight: 40, borderBottomWidth: 1, borderBottomColor: colors.border },
  tabs: { alignItems: 'center', gap: space[1], paddingRight: space[2] },
  tab: { flexDirection: 'row', alignItems: 'center', gap: space[1], paddingHorizontal: space[2], paddingVertical: 5, borderRadius: radius.md },
  tabOn: { backgroundColor: colors.selected },
  act: { paddingHorizontal: space[2], paddingVertical: 4 },
  body: { flex: 1, position: 'relative' },
  shown: { zIndex: 1, opacity: 1 },
  hidden: { zIndex: 0, opacity: 0 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[3], padding: space[6] },
  group: { gap: space[2], marginBottom: space[4] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingVertical: space[1] },
});
