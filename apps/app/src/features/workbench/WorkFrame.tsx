import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { Text } from '@/components/ui';
import { useApp } from '@/state';
import { space } from '@/theme';

/** One workbench page on iOS: a WebView (a persistent data store, so a Paseo login is kept). */
export function WorkFrame({ url }: { url: string; title: string }) {
  const { t } = useApp();
  const [failed, setFailed] = useState<string | null>(null);
  if (failed)
    return (
      <View style={styles.fail}>
        <Text weight="medium">{t('wb.loadFail')}</Text>
        <Text size="sm" color="textSecondary">
          {t('wb.loadFailHint')}
        </Text>
        <Text size="xs" color="textTertiary">
          {failed}
        </Text>
      </View>
    );
  return (
    <WebView
      source={{ uri: url }}
      sharedCookiesEnabled
      allowsBackForwardNavigationGestures
      onError={(e) => setFailed(e.nativeEvent.description || 'error')}
      style={{ flex: 1 }}
    />
  );
}

const styles = StyleSheet.create({ fail: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[2], padding: space[6] } });
