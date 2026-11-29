import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { noDots, type Id } from '@meetless/core';
import type { MessageKey } from '@meetless/i18n';
import { Segmented, Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, layout, radius, space, useLayout } from '@/theme';
import { Icon } from '../../inputs/ui/icons';
import { referencesChanged } from '../model/client';
import { loadDiff, loadVersions, revertTo, type Diff, type DiffLine, type VersionRow } from '../model/context';
import { ActorTag, whenText } from './ctxBits';

const refPath = (projectId: Id, id: string, q: string) => `/p/${encodeURIComponent(projectId)}/references/${encodeURIComponent(id)}?${q}`;

function PlusMinus({ plus, minus }: { plus: number; minus: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      {plus > 0 ? (
        <Text size="sm" mono weight="semibold" color="success">
          {`+${plus}`}
        </Text>
      ) : null}
      {minus > 0 ? (
        <Text size="sm" mono weight="semibold" color="danger">
          {`−${minus}`}
        </Text>
      ) : null}
    </View>
  );
}

/** C5 版本历史: every change to the 整理版 and the details, newest first, filtered by 全部 / 我 / Agent. */
export function HistoryScreen({ projectId, referenceId, title }: { projectId: Id; referenceId: string; title: string }) {
  const { t, api, fmtDay, today } = useApp();
  const router = useRouter();
  const { phone } = useLayout();
  const [by, setBy] = useState<'all' | 'me' | 'agent'>('all');
  const [rows, setRows] = useState<VersionRow[] | null>(null);
  useEffect(() => {
    let alive = true;
    setRows(null);
    void loadVersions(api, projectId, referenceId, by).then((v) => alive && setRows(v), () => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, [api, projectId, referenceId, by]);
  const top = rows && rows.length ? Math.max(...rows.map((r) => r.v)) : 0;
  return (
    <ScrollView style={st.root} contentContainerStyle={[{ paddingBottom: space[8] }, !phone && st.wide]} testID="page-ctx-history">
      <View style={st.pad}>
        <Text weight="semibold" style={st.big}>
          {t('ctx.history' as MessageKey)}
        </Text>
        <Text size="sm" color="textTertiary">
          {`${noDots(title)}　${t('ctx.historySub' as MessageKey)}`}
        </Text>
        <View style={{ marginTop: space[3] }}>
          <Segmented
            value={by}
            onChange={setBy}
            options={[
              { value: 'all', label: t('ctx.by.all' as MessageKey) },
              { value: 'me', label: t('ctx.by.me' as MessageKey) },
              { value: 'agent', label: 'Agent' },
            ]}
          />
        </View>
      </View>
      {rows && rows.length === 0 ? (
        <Text color="textSecondary" style={[st.pad, { marginTop: space[4] }]}>
          {t('ctx.noVersions' as MessageKey)}
        </Text>
      ) : null}
      {rows && rows.length > 0 ? (
        <View style={st.card}>
          {rows.map((r, i) => (
            <Pressable key={r.v} testID="ctx-version" accessibilityRole="button" onPress={() => r.v > 1 && router.push(refPath(projectId, referenceId, `diff=${r.v}`) as Href)} style={({ pressed }) => [st.vrow, i > 0 && st.sep, pressed && { backgroundColor: colors.hover }]}>
              <View style={[st.dot, r.v === top && st.dotOn]} />
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Text weight="semibold" mono>{`v${r.v}`}</Text>
                  <ActorTag by={r.by} />
                  <Text size="sm" color="textTertiary">
                    {whenText(t, fmtDay, r.at, today)}
                  </Text>
                  {r.v === top ? (
                    <View style={st.cur}>
                      <Text size="xs" weight="semibold" color="info" tight>
                        {t('ctx.current' as MessageKey)}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text size="md">{noDots(r.summary)}</Text>
                <PlusMinus plus={r.plus} minus={r.minus} />
              </View>
              {r.v > 1 ? <Icon name="chevron-right" size={16} /> : null}
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={[st.pad, st.note]}>
        <Icon name="info" size={14} />
        <Text size="sm" color="textTertiary" style={{ flex: 1 }}>
          {t('ctx.historyNote' as MessageKey)}
        </Text>
      </View>
    </ScrollView>
  );
}

function Line({ l }: { l: DiffLine }) {
  const bg = l.op === '+' ? colors.successBg : l.op === '-' ? colors.dangerBg : colors.sheet;
  const color = l.op === '+' ? 'success' : l.op === '-' ? 'danger' : 'textSecondary';
  const parts: { text: string; mark: boolean }[] = [];
  let at = 0;
  for (const [a, b] of l.marks ?? []) {
    if (a > at) parts.push({ text: l.text.slice(at, a), mark: false });
    parts.push({ text: l.text.slice(a, b), mark: true });
    at = b;
  }
  if (at < l.text.length) parts.push({ text: l.text.slice(at), mark: false });
  return (
    <View style={[st.line, { backgroundColor: bg }]}>
      <Text size="md" weight="semibold" color={color as never} style={{ width: 18 }}>
        {l.op === ' ' ? '' : l.op === '+' ? '+' : '−'}
      </Text>
      <Text size="md" color={color as never} style={[{ flex: 1, lineHeight: 24 }, l.op === '-' && { textDecorationLine: 'line-through' }]}>
        {parts.map((p, i) => (
          <Text key={i} size="md" color={color as never} style={p.mark ? { backgroundColor: l.op === '+' ? colors.successBg : colors.dangerBg, fontWeight: '600' } : undefined}>
            {p.text}
          </Text>
        ))}
      </Text>
    </View>
  );
}

/** C6: one change as a diff grouped by section, and 「恢复 vN 这一版」 (no second confirm: restoring makes a new version). */
export function DiffScreen({ projectId, referenceId, to, from }: { projectId: Id; referenceId: string; to: number; from?: number }) {
  const { t, api, fmtDay, today, notify, errorText } = useApp();
  const router = useRouter();
  const { phone } = useLayout();
  const prev = from ?? Math.max(1, to - 1);
  const [d, setD] = useState<Diff | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadDiff(api, projectId, referenceId, prev, to).then(
      (x) => alive && setD(x),
      (e: unknown) => alive && setFailed(e instanceof Error ? e.message : 'NETWORK'),
    );
    return () => {
      alive = false;
    };
  }, [api, projectId, referenceId, prev, to]);
  const restore = async () => {
    setBusy(true);
    try {
      if (await revertTo(api, projectId, referenceId, prev)) {
        referencesChanged();
        notify('info', t('ctx.restored' as MessageKey, { v: prev }));
        router.replace(refPath(projectId, referenceId, 'history=1') as Href);
      }
    } catch (e) {
      notify('error', errorText(e instanceof Error ? e.message : 'NETWORK'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ScrollView style={st.root} contentContainerStyle={[{ paddingBottom: space[8] }, !phone && st.wide]} testID="page-ctx-diff">
      <View style={st.pad}>
        <Text weight="semibold" style={st.big}>{`v${prev}  →  v${to}`}</Text>
        {d ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <ActorTag by={d.by} />
            <Text size="sm" color="textTertiary">
              {whenText(t, fmtDay, d.at, today)}
            </Text>
            <PlusMinus plus={d.plus} minus={d.minus} />
          </View>
        ) : null}
        {d?.why ? (
          <Text size="base" color="textSecondary" style={{ marginTop: 4 }}>
            {t('ctx.why' as MessageKey, { why: noDots(d.why) })}
          </Text>
        ) : null}
        {failed ? <Text color="danger">{errorText(failed)}</Text> : null}
      </View>
      {d?.sections.map((s, i) => (
        <View key={i} style={st.dcard}>
          <View style={st.dhead}>
            <Text size="sm" weight="semibold" color="textSecondary">
              {noDots(s.title) || t('ctx.digest' as MessageKey)}
            </Text>
          </View>
          {s.lines.map((l, j) => (
            <Line key={j} l={l} />
          ))}
        </View>
      ))}
      {d ? (
        <>
          <Pressable testID="ctx-restore" accessibilityRole="button" disabled={busy} onPress={() => void restore()} style={({ pressed }) => [st.restore, (pressed || busy) && { opacity: 0.8 }]}>
            <Text size="md" weight="semibold">{`↺  ${t('ctx.restore' as MessageKey, { v: prev })}`}</Text>
          </Pressable>
          <Text size="sm" color="textTertiary" align="center" style={{ marginTop: 6 }}>
            {t('ctx.restoreNote' as MessageKey)}
          </Text>
        </>
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  wide: { width: '100%', maxWidth: layout.content + space[8] * 2, alignSelf: 'center', paddingTop: space[6] },
  pad: { paddingHorizontal: space[5], gap: 4 },
  big: { fontSize: 28, lineHeight: 34 },
  card: { marginHorizontal: space[4], marginTop: space[4], borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.sheet, overflow: 'hidden' },
  vrow: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingVertical: 12, paddingHorizontal: space[4] },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  dot: { width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: colors.borderStrong, alignSelf: 'flex-start', marginTop: 6 },
  dotOn: { backgroundColor: colors.info, borderColor: colors.info },
  cur: { backgroundColor: colors.infoBg, borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 1 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: space[3] },
  dcard: { marginHorizontal: space[4], marginTop: space[4], borderRadius: 14, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', backgroundColor: colors.sheet },
  dhead: { backgroundColor: colors.surface, paddingHorizontal: space[4], paddingVertical: 8 },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 4, paddingHorizontal: space[4], paddingVertical: 8 },
  restore: { marginHorizontal: space[4], marginTop: space[5], height: 48, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
});
