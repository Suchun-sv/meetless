/** D8: 「已删除 N4 和 2 条假设」 with 撤销 at the bottom of the project page, gone after about 6 s. */
import { useEffect, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, space } from '@/theme';
import type { Id } from '@meetless/core';
import { clearDeleteToast, restoreNeed, useDeleteToast, type ApiFn } from '../model/deleted';

export function DeleteToast({ projectId }: { projectId: Id }) {
  const { t, api, notify, errorText } = useApp();
  const toast = useDeleteToast();
  // The stack keeps earlier screens mounted: only the focused project page shows it.
  const focused = useIsFocused();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!toast) return;
    const left = 6000 - (Date.now() - toast.at);
    const id = setTimeout(clearDeleteToast, Math.max(0, left));
    return () => clearTimeout(id);
  }, [toast]);
  if (!toast || toast.projectId !== projectId || !focused) return null;
  const undo = async () => {
    setBusy(true);
    try {
      await restoreNeed(api as unknown as ApiFn, toast.projectId, toast.needId);
      clearDeleteToast();
      notify('info', t('nd.restored'));
    } catch (e) {
      notify('error', errorText(e instanceof Error ? e.message : 'NETWORK'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <View testID="nd-toast" style={styles.toast}>
      <Text size="md" color="textInverse" style={{ flex: 1 }} numberOfLines={2}>
        {toast.text}
      </Text>
      <Pressable testID="nd-undo" accessibilityRole="button" disabled={busy} onPress={() => void undo()} hitSlop={8}>
        <Text size="md" weight="semibold" color="textInverse">
          {t('nd.undo')}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  toast: { position: 'absolute', left: space[3], right: space[3], bottom: space[3], flexDirection: 'row', alignItems: 'center', gap: space[3], backgroundColor: colors.text, borderRadius: 14, paddingHorizontal: space[4], paddingVertical: space[3] + 2 },
});
