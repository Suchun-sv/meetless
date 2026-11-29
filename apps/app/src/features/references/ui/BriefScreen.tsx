import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { Id } from '@meetless/core';
import type { MessageKey } from '@meetless/i18n';
import { Button, Text, TextField } from '@/components/ui';
import { useHeaderActions } from '@/shell/chrome';
import { useApp, useGo } from '@/state';
import { colors, layout, space, useLayout } from '@/theme';
import { useReferences } from '../model/client';
import { useBrief, type BriefSection } from '../model/context';
import { NeedCode, SeqLabel } from './bits';
import { CitedText } from './BriefCard';
import { ActorTag, RefCite, whenText } from './ctxBits';

/**
 * C7, the brief [0]: 背景 / 约束 / 关键决定 / 当前状态, each with who last updated it and when, the
 * [n] it cites and the N it links. 「编辑」 turns every section into a field; each save is a version.
 */
export function BriefScreen({ projectId }: { projectId: Id }) {
  const { t, live, fmtDay, today, notify, errorText } = useApp();
  const go = useGo();
  const { phone } = useLayout();
  const { brief, save } = useBrief(projectId);
  const { data } = useReferences(projectId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const bySeq = new Map((data?.references ?? []).filter((r) => r.seq != null).map((r) => [r.seq!, r]));

  const done = async () => {
    if (!brief) return setEditing(false);
    setBusy(true);
    try {
      for (const s of brief.sections) {
        const next = draft[s.key];
        if (next != null && next.trim() !== s.text) await save(s.key, next.trim());
      }
      setEditing(false);
    } catch (e) {
      notify('error', errorText(e instanceof Error ? e.message : 'NETWORK'));
    } finally {
      setBusy(false);
    }
  };
  useHeaderActions(
    brief
      ? [
          editing
            ? { text: t('common.save'), label: t('common.save'), testID: 'ctx-brief-save', onPress: () => void done() }
            : { text: t('ref.edit'), label: t('ref.edit'), testID: 'ctx-brief-edit', onPress: () => (setDraft(Object.fromEntries(brief.sections.map((s) => [s.key, s.text]))), setEditing(true)) },
        ]
      : [],
  );

  if (!brief) {
    return (
      <View style={st.root}>
        <Text color="textSecondary" style={{ padding: space[5] }}>
          {t('ctx.noBrief' as MessageKey)}
        </Text>
      </View>
    );
  }

  const section = (s: BriefSection) => {
    const needs = s.needIds.map((id) => live.needs[id]).filter((n): n is NonNullable<typeof n> => !!n && n.projectId === projectId);
    return (
      <View key={s.key} style={st.card} testID={`ctx-brief-${s.key}`}>
        <Text size="md" weight="semibold">
          {s.title || t(`ctx.sec.${s.key}` as MessageKey)}
        </Text>
        {editing ? (
          <TextField value={draft[s.key] ?? s.text} onChangeText={(v) => setDraft((d) => ({ ...d, [s.key]: v }))} multiline editable={!busy} style={{ minHeight: 96 }} />
        ) : (
          <CitedText text={s.text} refsBySeq={bySeq} projectId={projectId} />
        )}
        <View style={st.foot}>
          {s.by ? <ActorTag by={s.by} /> : null}
          <Text size="sm" color="textTertiary" style={{ flex: 1 }}>
            {s.at ? whenText(t, fmtDay, s.at, today) : ''}
          </Text>
          {s.refs.map((n) => {
            const r = bySeq.get(n);
            return <RefCite key={n} n={n} onPress={r ? () => go({ view: 'references', projectId, focusId: r.id }) : undefined} />;
          })}
          {needs.map((n) => (
            <NeedCode key={n.id} projectId={projectId} id={n.id} code={n.code} />
          ))}
        </View>
      </View>
    );
  };

  return (
    <ScrollView style={st.root} contentContainerStyle={[{ paddingBottom: space[8] }, !phone && st.wide]} testID="page-ctx-brief">
      <View style={st.head}>
        <SeqLabel seq={0} big />
        <View style={{ flex: 1 }}>
          <Text weight="semibold" style={{ fontSize: 23, lineHeight: 29 }}>
            {t('ctx.brief' as MessageKey)}
          </Text>
          <Text size="sm" color="textTertiary" style={{ marginTop: 3 }}>
            {[brief.by ? t('ctx.briefKept' as MessageKey, { who: brief.by.name }) : null, brief.v ? `v${brief.v}` : null, t('ctx.briefRead' as MessageKey)].filter(Boolean).join('　')}
          </Text>
        </View>
      </View>
      {brief.sections.map(section)}
      {editing ? <Button label={t('common.cancel')} variant="ghost" onPress={() => setEditing(false)} style={{ alignSelf: 'center', marginTop: space[3] }} /> : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  wide: { width: '100%', maxWidth: layout.content + space[8] * 2, alignSelf: 'center', paddingTop: space[6] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: space[5], paddingTop: space[1], marginBottom: space[2] },
  card: { marginHorizontal: space[4], marginTop: space[3], padding: space[4], borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.sheet, gap: space[2] },
  foot: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline, paddingTop: space[2], marginTop: 2 },
});
