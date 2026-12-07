import { useMemo, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, View } from 'react-native';
import type { PaseoWorkspaceInfo } from '@meetless/api';
import type { Id } from '@meetless/core';
import { Button, Icon, Segmented, Sheet, Text, TextField } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import { layer, useLayer, wsOpen } from '../workbench/model';
import { folders, lastActive, pickOrder, usePaseo, wsState, wsUrl, type WsState } from './model';

/**
 * 「Paseo」 in the need sheet: the workspaces bound to this need, each with its sessions (tap opens it:
 * in the workspace next to Meetless on desktop, in the browser on the phone), plus 「＋ 绑定 workspace」
 * to bind an existing one or have Paseo create one (and start an agent that reads the need first).
 */
export function NeedPaseo({ projectId, needId, code, title }: { projectId: Id; needId: Id; code: string; title: string }) {
  const { t } = useApp();
  const { data, bind, dismiss } = usePaseo(projectId);
  const mode = useLayer().mode;
  const [open, setOpen] = useState(true);
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const bound = data?.binds[needId] ?? [];
  const reqs = (data?.requests ?? []).filter((r) => r.needId === needId);
  const byId = useMemo(() => new Map((data?.workspaces ?? []).map((w) => [w.id, w])), [data]);
  if (!data) return null;
  const go = (url: string | null) => {
    if (!url) return;
    if (Platform.OS === 'web' && wsOpen.has()) {
      wsOpen.emit({ projectId, url });
      if (mode === 'full') layer.set('side');
    } else void Linking.openURL(url);
  };
  const count = bound.length;
  return (
    <View testID="need-paseo">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => (count || reqs.length ? setOpen((x) => !x) : setPicking(true))} style={[st.head, !(open && (count || reqs.length)) && st.line]}>
        <Text size="md" color="textSecondary" style={st.label}>
          Paseo
        </Text>
        <Text size="md" color={count ? 'text' : 'textTertiary'} style={{ flex: 1 }}>
          {count ? t('wb.px.n', { n: count }) : t('wb.px.none')}
        </Text>
        <View style={{ transform: [{ rotate: open && (count || reqs.length) ? '90deg' : '0deg' }] }}>
          <Icon name="chevron" size={16} color="textTertiary" />
        </View>
      </Pressable>
      {open && (count || reqs.length) ? (
        <View style={st.box}>
          {bound.map((id, i) => {
            const w = byId.get(id);
            const s = wsState(w);
            const agents = (w?.agents ?? []).filter((a) => a.status !== 'closed').slice(0, 4);
            return (
              <View key={id} style={i > 0 && st.sep}>
                <Pressable testID="need-paseo-ws" accessibilityRole="link" onPress={() => go(wsUrl(data, id))} style={({ pressed }) => [st.row, pressed && st.pressed]}>
                  <Dot s={s} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text size="base" weight="semibold" numberOfLines={1}>
                      {w?.title || id}
                    </Text>
                    <Text size="sm" color="textSecondary" numberOfLines={1}>
                      {[t(`wb.px.st.${s}`), w ? t('wb.px.sessions', { n: w.agents.length }) : null, w ? ago(t, lastActive(w)) : null].filter(Boolean).join('  ')}
                    </Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel={t('rv.more')} hitSlop={8} onPress={() => setMenu(menu === id ? null : id)} style={st.more}>
                    <Icon name="more" size={16} color="textTertiary" />
                  </Pressable>
                </Pressable>
                {menu === id ? (
                  <View style={st.menuRow}>
                    <Button size="sm" variant="ghost" label={t('common.cancel')} onPress={() => setMenu(null)} />
                    <Button size="sm" label={t('wb.px.unbind')} onPress={() => (setMenu(null), void bind(needId, id, false))} />
                  </View>
                ) : null}
                {agents.map((a) => (
                  <Pressable key={a.id} accessibilityRole="link" onPress={() => go(wsUrl(data, id, a.id))} style={({ pressed }) => [st.agent, pressed && st.pressed]}>
                    <Dot s={a.attention ? 'attention' : a.status === 'running' || a.status === 'initializing' ? 'running' : 'idle'} small />
                    <Text size="sm" numberOfLines={1} style={{ flex: 1 }}>
                      {a.title || t('wb.px.untitled')}
                    </Text>
                    <Text size="xs" color="textTertiary">
                      {ago(t, a.updatedAt)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            );
          })}
          {reqs.map((r, i) => (
            <View key={r.id} style={[st.row, (i > 0 || count > 0) && st.sep]}>
              {r.error ? <Icon name="info" size={16} color="danger" /> : <ActivityIndicator size="small" color={colors.textTertiary} />}
              <Text size="sm" color={r.error ? 'danger' : 'textSecondary'} style={{ flex: 1 }} numberOfLines={2}>
                {r.error ? t('wb.px.failed', { err: r.error }) : t('wb.px.creating', { title: r.title })}
              </Text>
              {r.error ? <Button size="sm" variant="ghost" label={t('wb.px.ok')} onPress={() => void dismiss(r.id)} /> : null}
            </View>
          ))}
          <Pressable testID="need-paseo-bind" accessibilityRole="button" onPress={() => setPicking(true)} style={[st.row, st.sep]}>
            <Icon name="plus" size={16} color="info" />
            <Text size="base" color="info">
              {t('wb.px.bind')}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {picking ? <BindSheet projectId={projectId} needId={needId} code={code} title={title} onClose={() => setPicking(false)} /> : null}
    </View>
  );
}

function Dot({ s, small }: { s: WsState; small?: boolean }) {
  const c = s === 'attention' ? colors.warning : s === 'running' ? colors.success : colors.borderStrong;
  const d = small ? 6 : 8;
  return <View style={{ width: d, height: d, borderRadius: d / 2, backgroundColor: c, marginHorizontal: small ? 1 : 0 }} />;
}

type T = ReturnType<typeof useApp>['t'];
function ago(t: T, iso: string | null): string | null {
  if (!iso) return null;
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (m < 1) return t('wb.px.ago.now');
  if (m < 60) return t('wb.px.ago.min', { n: m });
  if (m < 48 * 60) return t('wb.px.ago.hour', { n: Math.round(m / 60) });
  return t('wb.px.ago.day', { n: Math.round(m / 1440) });
}

/** 绑定 workspace: 已有 (tick to bind; this project's first) or 新建 (Paseo makes it, bound once made). */
function BindSheet({ projectId, needId, code, title, onClose }: { projectId: Id; needId: Id; code: string; title: string; onClose: () => void }) {
  const { t, errorText } = useApp();
  const { data, bind, create } = usePaseo(projectId);
  const [tab, setTab] = useState<'have' | 'new'>('have');
  const [q, setQ] = useState('');
  const [name, setName] = useState(`${code} ${title}`.slice(0, 80));
  const dirs = data ? folders(data) : [];
  const [cwd, setCwd] = useState<string | null>(dirs[0] ?? null);
  const [worktree, setWorktree] = useState(false);
  const [start, setStart] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!data) return null;
  const bound = new Set(data.binds[needId] ?? []);
  const home = new Set(data.home);
  const lower = q.trim().toLowerCase();
  const list = pickOrder(data).filter((w) => !lower || w.title.toLowerCase().includes(lower) || w.cwd.toLowerCase().includes(lower) || w.project.toLowerCase().includes(lower));
  const offline = !data.at;
  const make = async () => {
    setBusy(true);
    const e = await create({ needId, title: name.trim() || `${code} ${title}`, cwd: cwd ?? undefined, worktree, startAgent: start });
    setBusy(false);
    if (e) setErr(errorText(e));
    else onClose();
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={t('wb.px.bind')}
      height={0.85}
      footer={
        tab === 'new' ? (
          <>
            <Button label={t('common.cancel')} onPress={onClose} />
            <Button testID="need-paseo-create" variant="primary" label={t('wb.px.create')} busy={busy} disabled={offline || !cwd} onPress={() => void make()} />
          </>
        ) : (
          <Button label={t('wb.px.done')} variant="primary" onPress={onClose} />
        )
      }
    >
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'have', label: t('wb.px.tabHave') },
          { value: 'new', label: t('wb.px.tabNew') },
        ]}
      />
      {offline ? (
        <Text size="sm" color="textSecondary">
          {t('wb.px.offline')}
        </Text>
      ) : null}
      {tab === 'have' ? (
        <>
          <TextField placeholder={t('wb.px.search')} value={q} onChangeText={setQ} autoCapitalize="none" />
          {list.slice(0, 60).map((w: PaseoWorkspaceInfo) => {
            const on = bound.has(w.id);
            return (
              <Pressable key={w.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => void bind(needId, w.id, !on)} style={[st.pick, on && st.pickOn]}>
                <Dot s={wsState(w)} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text size="base" numberOfLines={1}>
                    {w.title || w.id}
                  </Text>
                  <Text size="xs" color="textTertiary" numberOfLines={1}>
                    {[home.has(w.id) ? t('wb.px.thisProject') : null, w.project, t('wb.px.sessions', { n: w.agents.length }), ago(t, lastActive(w))].filter(Boolean).join('  ')}
                  </Text>
                </View>
                <Text size="sm" weight="semibold">
                  {on ? '✓' : ''}
                </Text>
              </Pressable>
            );
          })}
        </>
      ) : (
        <>
          <TextField label={t('wb.px.name')} value={name} onChangeText={setName} />
          <Text size="sm" weight="medium" color="textSecondary">
            {t('wb.px.where')}
          </Text>
          {dirs.length ? (
            dirs.map((d) => (
              <Pressable key={d} accessibilityRole="radio" accessibilityState={{ checked: cwd === d }} onPress={() => setCwd(d)} style={[st.pick, cwd === d && st.pickOn]}>
                <Icon name="folder" size={16} color="textSecondary" />
                <Text size="sm" numberOfLines={1} style={{ flex: 1 }}>
                  {d.replace(/^\/home\/[^/]+/, '~')}
                </Text>
                <Text size="sm" weight="semibold">
                  {cwd === d ? '✓' : ''}
                </Text>
              </Pressable>
            ))
          ) : (
            <Text size="sm" color="textTertiary">
              {t('wb.px.noFolder')}
            </Text>
          )}
          <Toggle on={worktree} onChange={setWorktree} label={t('wb.px.worktree')} />
          <Toggle on={start} onChange={setStart} label={t('wb.px.start')} />
          {err ? <Text color="danger">{err}</Text> : null}
        </>
      )}
    </Sheet>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} onPress={() => onChange(!on)} style={st.sw}>
      <Text size="md" style={{ flex: 1 }}>
        {label}
      </Text>
      <View style={[st.track, on && st.trackOn]}>
        <View style={[st.knob, on && st.knobOn]} />
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: space[3] },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderStrong },
  label: { width: 88 },
  box: { backgroundColor: colors.surface, borderRadius: 12, paddingVertical: 4, marginBottom: space[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 12 },
  agent: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5, paddingLeft: 30, paddingRight: 12 },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  pressed: { backgroundColor: colors.hover },
  more: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  menuRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: space[2], paddingHorizontal: 12, paddingBottom: 6 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 44, paddingHorizontal: space[3], borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  pickOn: { backgroundColor: colors.selected, borderColor: colors.borderStrong },
  sw: { flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 40 },
  track: { width: 34, height: 20, borderRadius: 10, backgroundColor: colors.borderStrong, padding: 2 },
  trackOn: { backgroundColor: colors.text },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: colors.bg },
  knobOn: { transform: [{ translateX: 14 }] },
});
