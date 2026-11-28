/**
 * D7: deleting one need, in place of the need sheet. What hangs under it (hypotheses, sub-needs)
 * with 「保留，改挂到项目下」 (default) or 「一起删除」, how 删除 differs from 「不做」, then
 * 删除 N4（和 N 条假设）, 改成「不做」 and 取消. D8's toast (with 撤销) shows on the project page.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button, Sheet, Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import type { Id, Need } from '@meetless/core';
import { childrenOf } from '../../../../../desktop/src/renderer/needs/model';
import { runCmds } from '../../confirm/model/run';
import { statusCommand } from '../model/edit';
import { deleteNeed, showDeleteToast, type ApiFn } from '../model/deleted';

/** The delete red (#C4423A, mobile-v2-delete decision 1). */
export const DESTRUCTIVE = colors.destructive;

export function DeleteNeedSheet({ need: n, open, onBack, onDone }: { need: Need; open: boolean; onBack: () => void; onDone: () => void }) {
  const { t, live, api, submit, notify, errorText } = useApp();
  const kids = childrenOf(live, n.id);
  const hyps = kids.filter((k) => k.kind === 'hyp').length;
  const [cascade, setCascade] = useState(false);
  const [busy, setBusy] = useState(false);
  const project = live.projects[n.projectId]?.name ?? '';
  const label = cascade && kids.length ? t(hyps === kids.length ? 'nd.deleteWithHyps' : 'nd.deleteWith', { code: n.code, n: kids.length }) : t('nd.delete', { code: n.code });

  const del = async () => {
    setBusy(true);
    try {
      const r = await deleteNeed(api as unknown as ApiFn, n.projectId, n.id, cascade);
      const others = r.deleted.filter((id) => id !== n.id).length;
      showDeleteToast({ projectId: n.projectId, needId: n.id, text: others ? t(hyps === kids.length ? 'nd.doneWithHyps' : 'nd.doneWith', { code: n.code, n: others }) : t('nd.done', { code: n.code }) });
      onDone();
    } catch (e) {
      notify('error', errorText(e instanceof Error ? e.message : 'NETWORK'));
    } finally {
      setBusy(false);
    }
  };
  const notDoing = async () => {
    setBusy(true);
    try {
      if (await runCmds([statusCommand(n, n.kind === 'ext' ? 'dropped' : 'parked')], submit)) onBack();
    } catch {
      notify('error', errorText('NETWORK'));
    } finally {
      setBusy(false);
    }
  };

  const radio = (on: boolean, text: string, value: boolean, testID: string) => (
    <Pressable testID={testID} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setCascade(value)} style={styles.radioRow}>
      <View style={[styles.radio, on && styles.radioOn]} />
      <Text size="md">{text}</Text>
    </Pressable>
  );

  return (
    <Sheet open={open} onClose={onBack} header={<View />}>
      <View testID="nd-sheet" style={{ gap: space[4] }}>
        <View style={{ gap: 2 }}>
          <Text size="lg" weight="semibold" style={{ fontSize: 21, lineHeight: 28 }}>
            {t('nd.title', { code: n.code, title: n.title })}
          </Text>
          <Text size="sm" color="textSecondary">
            {project}
          </Text>
        </View>
        {kids.length ? (
          <View testID="nd-children" style={styles.box}>
            <Text size="sm" weight="semibold" color="textSecondary">
              {t(hyps === kids.length ? 'nd.underHyps' : 'nd.under', { n: kids.length })}
            </Text>
            {kids.map((k) => (
              <View key={k.id} style={styles.kid}>
                <Text size="xs" mono color="textTertiary" style={{ width: 30 }}>
                  {k.code}
                </Text>
                <Text size="md" style={{ flex: 1 }} numberOfLines={2}>
                  {k.title}
                </Text>
              </View>
            ))}
            <View style={{ gap: 2, marginTop: space[1] }}>
              {radio(cascade, t('nd.cascade'), true, 'nd-cascade')}
              {radio(!cascade, t('nd.keep'), false, 'nd-keep')}
            </View>
          </View>
        ) : null}
        <Text size="sm" color="textSecondary" style={{ lineHeight: 22 }}>
          <Text size="sm" weight="semibold">{`${t('nd.diffTitle')}   `}</Text>
          {t('nd.diff')}
        </Text>
        <View style={{ gap: space[2] }}>
          <Pressable testID="nd-delete" accessibilityRole="button" disabled={busy} onPress={() => void del()} style={({ pressed }) => [styles.red, (pressed || busy) && { opacity: 0.8 }]}>
            <Text size="md" weight="semibold" color="textInverse">
              {label}
            </Text>
          </Pressable>
          <Button testID="nd-not-doing" label={t('nd.notDoing')} disabled={busy} onPress={() => void notDoing()} style={styles.wide} />
          <Button testID="nd-cancel" variant="ghost" label={t('common.cancel')} disabled={busy} onPress={onBack} style={styles.wide} />
        </View>
      </View>
    </Sheet>
  );
}

export type { Id };

const styles = StyleSheet.create({
  box: { backgroundColor: colors.surface, borderRadius: radius.xl, padding: space[4], gap: space[2] },
  kid: { flexDirection: 'row', alignItems: 'baseline', gap: space[2] },
  radioRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingVertical: 6 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: colors.borderStrong, backgroundColor: colors.textInverse },
  radioOn: { borderWidth: 7, borderColor: colors.text },
  red: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: DESTRUCTIVE },
  wide: { alignSelf: 'stretch', minHeight: 48, borderRadius: 12 },
});
