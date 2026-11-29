import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { noDots, type Id } from '@meetless/core';
import type { MessageKey, Translator } from '@meetless/i18n';
import { Text } from '@/components/ui';
import { routeToHref, useApp } from '@/state';
import { colors, radius, space, tones } from '@/theme';
import { Icon } from '../chat/ui/icons';
import { when } from '../inbox/ui/MaterialCard';
import { clientName } from './model/trail';
import type { CtxActivity, CtxClient, DiffLine } from './model/ctxActivity';

const SHOWN = 6;

/** Who made the write: the agent's client (Claude Code) or its name, or the person. */
export function ctxWho(a: CtxActivity): string {
  if (a.actor.kind !== 'user' && a.actor.client) return clientName(a.actor.client);
  return noDots(a.actor.name || (a.actor.kind === 'cc' ? 'Claude Code' : 'Agent'));
}

/** 「Agent 修改了上下文 [3] 的整理版」, 「… 添加了上下文 [3]」, 「… 撤销了对上下文 [3] 的修改」…. */
function ctxTitle(t: Translator['t'], a: CtxActivity): string {
  const who = ctxWho(a);
  // The project brief [0]: 「Agent 修改了项目简报 [0] 的关键决定」.
  if (a.n === 0 && a.meta?.section) return t('lnv.ctx.brief', { who, section: t(`lnv.ctx.sec.${a.meta.section}` as MessageKey) });
  if (a.action === 'edit' || a.action === 'update') return t('lnv.ctx.title', { who, n: a.n, part: t(`lnv.ctx.part.${a.part}` as MessageKey) });
  return t(`lnv.ctx.act.${a.action}` as MessageKey, { who, n: a.n });
}

/**
 * C8: one 上下文 write on the 脉络 line, 「Agent 修改了上下文 [3] 的整理版」 with its reason or summary. It
 * opens in place to a mini diff (the first lines), 「看完整 diff」 (A4's C6) and 「撤销这次修改」, which
 * restores the version before it as a new version at once (no confirm; the toast can take it back).
 */
export function CtxScene({ projectId, a, last, client, onReverted }: { projectId: Id; a: CtxActivity; last: boolean; client: CtxClient; onReverted: (a: CtxActivity, newVersion: string) => void }) {
  const { t, fmtDay, fmtClock, notify, errorText } = useApp();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<DiffLine[] | null>(null);
  const [busy, setBusy] = useState(false);
  const agent = a.actor.kind !== 'user';
  // An agent's own reason reads best; else the server's one line (「整理版 +3 −1 行」).
  const line = noDots(a.why || a.summary);
  const toggle = () => {
    setOpen((v) => !v);
    if (diff === null) void client.diff(a.versionId).then(setDiff, () => setDiff([]));
  };
  const revert = async () => {
    setBusy(true);
    try {
      onReverted(a, await client.revert(a.versionId));
    } catch (e) {
      notify('error', errorText((e as { code?: string }).code ?? 'ERROR'));
    } finally {
      setBusy(false);
    }
  };
  // A4's C6; the brief [0] is the item 'brief' there.
  const full = () => router.push(`${String(routeToHref({ view: 'references', projectId, focusId: a.n === 0 ? 'brief' : a.referenceId }))}?diff=${a.v}` as Href);
  const lines = (diff ?? []).filter((l) => l.op !== ' ');
  return (
    <View style={styles.node} testID="trail-ctx">
      {!last && <View style={styles.rail} />}
      <View style={styles.gut}>
        <Icon name={agent ? 'sparkles' : 'pen'} size={16} color={agent ? colors.ai : colors.textTertiary} />
      </View>
      <View style={styles.main}>
        <Text size="xs" color="textTertiary">{`${ctxWho(a)}　${when(t, a.at, fmtDay, fmtClock)}`}</Text>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={toggle} style={styles.ttl} testID="trail-ctx-toggle">
          <Text size="md" weight="medium" style={styles.grow}>
            {ctxTitle(t, a)}
          </Text>
          <Icon name={open ? 'chevUp' : 'right'} size={16} />
        </Pressable>
        <Text size="sm" color="textSecondary" numberOfLines={open ? undefined : 2} style={styles.smy}>
          {a.revertedBy ? `${line}　${t('lnv.ctx.reverted')}` : line}
        </Text>
        {open && (
          <View style={styles.box}>
            {diff === null ? (
              <ActivityIndicator size="small" color={colors.textTertiary} style={styles.loading} />
            ) : (
              <View style={styles.diff} testID="trail-ctx-diff">
                {lines.slice(0, SHOWN).map((l, i) => (
                  <View key={i} style={[styles.dl, l.op === '+' ? styles.ins : styles.del]}>
                    <Text size="sm" mono color={l.op === '+' ? 'success' : 'danger'} style={styles.op}>
                      {l.op === '+' ? '+' : '−'}
                    </Text>
                    <Text size="sm" mono color={l.op === '+' ? 'success' : 'danger'} style={[styles.grow, l.op === '-' && styles.strike]}>
                      {l.text}
                    </Text>
                  </View>
                ))}
                {lines.length > SHOWN && (
                  <Text size="xs" color="textTertiary" style={styles.more}>
                    {t('lnv.more', { n: lines.length - SHOWN })}
                  </Text>
                )}
              </View>
            )}
            <View style={styles.acts}>
              <Pressable accessibilityRole="link" onPress={full} style={({ pressed }) => [styles.btn, pressed && styles.pressed]} testID="trail-ctx-full">
                <Text size="sm" weight="medium">
                  {t('lnv.ctx.full')}
                </Text>
              </Pressable>
              {!a.revertedBy && (
                <Pressable accessibilityRole="button" disabled={busy} onPress={() => void revert()} hitSlop={6} testID="trail-ctx-revert">
                  <Text size="sm" color="textSecondary">
                    {t('lnv.ctx.revert')}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  node: { flexDirection: 'row', gap: 14, paddingBottom: space[5], position: 'relative' },
  rail: { position: 'absolute', left: 10.5, top: 24, bottom: 2, width: 1, backgroundColor: colors.border },
  gut: { width: 22, alignItems: 'center', paddingTop: 3 },
  main: { flex: 1, minWidth: 0 },
  ttl: { flexDirection: 'row', alignItems: 'center', gap: space[2], marginTop: 1 },
  grow: { flex: 1, minWidth: 0 },
  smy: { marginTop: 2 },
  box: { marginTop: space[2], gap: space[3] },
  loading: { alignSelf: 'flex-start', marginVertical: space[2] },
  diff: { borderRadius: radius.xl, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
  dl: { flexDirection: 'row', gap: space[3], paddingHorizontal: space[3], paddingVertical: 6 },
  ins: { backgroundColor: tones.success.bg },
  del: { backgroundColor: tones.danger.bg },
  op: { width: 12 },
  strike: { textDecorationLine: 'line-through' },
  more: { paddingHorizontal: space[3], paddingVertical: 6 },
  acts: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  btn: { backgroundColor: colors.surface, borderRadius: radius.lg, paddingHorizontal: space[3], paddingVertical: space[2] },
  pressed: { backgroundColor: colors.hover },
});
