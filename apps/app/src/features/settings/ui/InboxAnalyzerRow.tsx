import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Segmented, Text } from '@/components/ui';
import { useApp } from '@/state';
import { space } from '@/theme';
import { SectionLabel } from '../../inputs/ui/common';

/*
 * 「需求分析：Claude Code / DeepSeek」: which model analyses inbox materials (S's per-user setting,
 * `inbox.settings` / `inbox.setSettings`). Shown only when the server reports Claude Code available
 * for this user; everyone else is always on DeepSeek. Hidden while the routes are unknown (older server).
 */
type Analyzer = 'claude-code' | 'deepseek';
type Settings = { analyzer: Analyzer; claudeCodeAvailable: boolean };
type R = { ok: true; data: Settings } | { ok: false; code: string };
// The route names arrive in @meetless/api with S's server; typed loosely until then.
type LooseApi = (name: string, input: Record<string, unknown>) => Promise<R>;

export function InboxAnalyzerRow() {
  const { api, t, errorText, notify } = useApp();
  const call = api as unknown as LooseApi;
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => {
    let live = true;
    void call('inbox.settings', {})
      .then((r) => live && setS(r.ok ? r.data : null))
      .catch(() => live && setS(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);
  if (!s?.claudeCodeAvailable) return null;
  const set = (analyzer: Analyzer) => {
    const before = s;
    setS({ ...s, analyzer });
    void call('inbox.setSettings', { analyzer }).then((r) => {
      if (r.ok) setS(r.data);
      else {
        setS(before);
        notify('error', errorText(r.code));
      }
    });
  };
  return (
    <View style={{ gap: space[2] }} testID="inbox-analyzer">
      <SectionLabel>{t('xp.inboxAnalyzer')}</SectionLabel>
      <Segmented<Analyzer>
        value={s.analyzer}
        onChange={set}
        accessibilityLabel={t('xp.inboxAnalyzer')}
        options={[
          { value: 'claude-code', label: 'Claude Code', testID: 'inbox-analyzer-cc' },
          { value: 'deepseek', label: 'DeepSeek', testID: 'inbox-analyzer-ds' },
        ]}
      />
      <Text size="xs" color="textTertiary">
        {t('xp.inboxAnalyzerHint')}
      </Text>
    </View>
  );
}
