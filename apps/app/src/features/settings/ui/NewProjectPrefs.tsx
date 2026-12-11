import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button, Card, Text, TextField } from '@/components/ui';
import { useApp } from '@/state';
import { colors, space } from '@/theme';
import { SectionLabel } from '../../inputs/ui/common';
import { nav, newProjectPrefs, useNav } from '@/features/switcher/model';

/** 设置 › 新建项目: the defaults the ⌘L switcher uses when it creates a project (each can be flipped there). */
export function NewProjectPrefs() {
  const { t } = useApp();
  const prefs = useNav();
  const cur = newProjectPrefs(prefs);
  const [root, setRoot] = useState(cur.root);
  const [saved, setSaved] = useState(false);
  useEffect(() => setRoot(cur.root), [cur.root]);
  const put = (patch: Partial<typeof cur>) => {
    nav.set({ newProject: { ...cur, ...patch } });
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  };
  const rootOk = /^~?\/[^\0]+$/.test(root.trim()) && !root.includes('..');
  return (
    <>
      <SectionLabel>{t('set.np')}</SectionLabel>
      <Card testID="settings-new-project">
        <Toggle on={cur.paseo} label={t('set.np.paseo')} sub={t('set.np.paseoSub')} onPress={() => put({ paseo: !cur.paseo })} />
        <View style={[st.line, !cur.paseo && { opacity: 0.45 }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text size="sm" weight="medium">{t('set.np.root')}</Text>
            <Text size="xs" color="textTertiary">{t('set.np.rootSub')}</Text>
          </View>
          <View style={{ width: 220 }}>
            <TextField value={root} onChangeText={setRoot} editable={cur.paseo} autoCapitalize="none" autoCorrect={false} mono error={rootOk ? null : ' '} />
          </View>
          <Button size="sm" label={saved ? t('set.np.saved') : t('set.np.save')} disabled={!cur.paseo || !rootOk || root.trim() === cur.root} onPress={() => put({ root: root.trim().replace(/\/+$/, '') })} />
        </View>
        <Toggle on={cur.paseo && cur.agent} label={t('set.np.agent')} onPress={() => put({ agent: !cur.agent })} disabled={!cur.paseo} />
      </Card>
    </>
  );
}

function Toggle({ on, label, sub, onPress, disabled }: { on: boolean; label: string; sub?: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on, disabled }} disabled={disabled} onPress={onPress} style={[st.line, disabled && { opacity: 0.45 }]}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text size="sm" weight="medium">{label}</Text>
        {sub ? <Text size="xs" color="textTertiary">{sub}</Text> : null}
      </View>
      <View style={[st.track, on && st.trackOn]}>
        <View style={[st.knob, on && st.knobOn]} />
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 48 },
  track: { width: 34, height: 20, borderRadius: 10, backgroundColor: colors.borderStrong, padding: 2 },
  trackOn: { backgroundColor: colors.text },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: colors.bg },
  knobOn: { transform: [{ translateX: 14 }] },
});
