import { useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import type { PaseoRequest, PaseoView, PaseoWorkspaceInfo } from '@meetless/api';
import type { Id } from '@meetless/core';
import { Button, Icon, Segmented, Sheet, Text, TextField } from '@/components/ui';
import { useApp, useGo } from '@/state';
import { colors, radius, space, useLayout } from '@/theme';
import { nav } from '../switcher/model';
import { layer, useLayer, wsOpen } from '../workbench/model';
import { folders, lastActive, needState, pickOrder, usePaseo, wsState, wsUrl, type WsState } from './model';

/** Opens a Paseo page: in the workspace next to Meetless on desktop, in the browser elsewhere. */
export function useOpenPaseo(projectId: Id) {
  const mode = useLayer().mode;
  return (url: string | null) => {
    if (!url) return;
    if (Platform.OS === 'web' && wsOpen.has()) {
      wsOpen.emit({ projectId, url });
      if (mode === 'full') layer.set('side');
    } else void Linking.openURL(url);
  };
}

/** One bound workspace: its state line, then its latest sessions; ⋯ offers 解绑 when `onUnbind`. */
export function WsBlock({ data, id, projectId, sep, onUnbind, max = 4 }: { data: PaseoView; id: string; projectId: Id; sep?: boolean; onUnbind?: () => void; max?: number }) {
  const { t } = useApp();
  const go = useOpenPaseo(projectId);
  const [menu, setMenu] = useState(false);
  const w = data.workspaces.find((x) => x.id === id);
  const s = wsState(w);
  const agents = (w?.agents ?? []).filter((a) => a.status !== 'closed').slice(0, max);
  return (
    <View style={sep && st.sep}>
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
        {onUnbind ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('rv.more')} hitSlop={8} onPress={() => setMenu((m) => !m)} style={st.more}>
            <Icon name="more" size={16} color="textTertiary" />
          </Pressable>
        ) : null}
      </Pressable>
      {menu && onUnbind ? (
        <View style={st.menuRow}>
          <Button size="sm" variant="ghost" label={t('common.cancel')} onPress={() => setMenu(false)} />
          <Button size="sm" label={t('wb.px.unbind')} onPress={() => (setMenu(false), onUnbind())} />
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
}

/** A need row's trailing mark: its workspaces' state and session count (nothing when unbound). */
export function PaseoBadge({ projectId, needId }: { projectId: Id; needId: Id }) {
  const { data } = usePaseo(projectId);
  const v = needState(data, needId);
  if (!v) return null;
  return (
    <View testID="need-paseo-badge" style={st.badge}>
      <Dot s={v.state} small />
      <Text size="xs" color={v.state === 'attention' ? 'warning' : 'textTertiary'} tight>
        {String(v.sessions)}
      </Text>
    </View>
  );
}

/**
 * 「Paseo」 in the need sheet (S5c): the workspaces bound to this need, each with its sessions (tap opens
 * it: in the workspace next to Meetless on desktop, in the browser on the phone). 「＋ 创建 workspace」
 * creates one at once with the project's last 新建需求 defaults (worktree, agent); 「关联已有」 opens
 * BindSheet to bind an existing one or create one with a chosen name and folder.
 */
export function NeedPaseo({ projectId, needId, code, title }: { projectId: Id; needId: Id; code: string; title: string }) {
  const { t, errorText } = useApp();
  const { data, bind, create, dismiss } = usePaseo(projectId);
  const [open, setOpen] = useState(true);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const bound = data?.binds[needId] ?? [];
  const reqs = (data?.requests ?? []).filter((r) => r.needId === needId);
  if (!data) return null;
  const count = bound.length;
  const any = count > 0 || reqs.length > 0;
  const shown = open && any;
  const offline = !data.at;
  const quick = async () => {
    const d = nav.get().needDefaults[projectId] ?? { worktree: true, agent: true };
    setBusy(true);
    setErr(null);
    const e = await create({ needId, title: '', worktree: d.worktree, startAgent: d.agent });
    setBusy(false);
    if (e) setErr(errorText(e));
    else setOpen(true);
  };
  const status = count ? t('wb.px.n', { n: count }) : reqs.some((r) => !r.error) ? t('wb.px.pending') : t('wb.px.unlinked');
  return (
    <View testID="need-paseo">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={any ? () => setOpen((x) => !x) : undefined} style={[st.head, !shown && st.line]}>
        <Text size="md" color="textSecondary" style={st.label}>
          Paseo
        </Text>
        <Text size="md" color={count ? 'text' : 'textTertiary'} numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
          {status}
        </Text>
        {any ? (
          <View style={{ transform: [{ rotate: shown ? '90deg' : '0deg' }] }}>
            <Icon name="chevron" size={16} color="textTertiary" />
          </View>
        ) : (
          <>
            <Button testID="need-paseo-quick" size="sm" label={`＋ ${t('wb.px.quick')}`} busy={busy} disabled={offline} onPress={() => void quick()} />
            <Pressable testID="need-paseo-bind" accessibilityRole="button" hitSlop={6} onPress={() => setPicking(true)} style={st.link}>
              <Icon name="more" size={14} color="textTertiary" />
              <Text size="sm" color="textTertiary" tight>
                {t('wb.px.linkShort')}
              </Text>
            </Pressable>
          </>
        )}
      </Pressable>
      {err && !shown ? (
        <Text size="sm" color="danger" style={st.err}>
          {err}
        </Text>
      ) : null}
      {shown ? (
        <View style={st.box}>
          {bound.map((id, i) => (
            <WsBlock key={id} data={data} id={id} projectId={projectId} sep={i > 0} onUnbind={() => void bind(needId, id, false)} />
          ))}
          <Requests reqs={reqs} sep={count > 0} onDismiss={(id) => void dismiss(id)} />
          {err ? (
            <Text size="sm" color="danger" style={[st.row, st.sep]}>
              {err}
            </Text>
          ) : null}
          <View style={[st.row, st.sep, st.actions]}>
            <Pressable testID="need-paseo-quick" accessibilityRole="button" disabled={busy || offline} onPress={() => void quick()} style={[st.act, (busy || offline) && st.off]}>
              {busy ? <ActivityIndicator size="small" color={colors.textTertiary} /> : <Icon name="plus" size={16} color="info" />}
              <Text size="base" color="info">
                {t('wb.px.quick')}
              </Text>
            </Pressable>
            <Pressable testID="need-paseo-bind" accessibilityRole="button" onPress={() => setPicking(true)} style={st.act}>
              <Text size="base" color="info">
                {t('wb.px.linkHave')}
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      {picking ? <BindSheet projectId={projectId} needId={needId} code={code} title={title} onClose={() => setPicking(false)} /> : null}
    </View>
  );
}

function Requests({ reqs, sep, onDismiss }: { reqs: PaseoRequest[]; sep: boolean; onDismiss: (id: string) => void }) {
  const { t } = useApp();
  return (
    <>
      {reqs.map((r, i) => (
        <View key={r.id} style={[st.row, (i > 0 || sep) && st.sep]}>
          {r.error ? <Icon name="info" size={16} color="danger" /> : <ActivityIndicator size="small" color={colors.textTertiary} />}
          <Text size="sm" color={r.error ? 'danger' : 'textSecondary'} style={{ flex: 1 }} numberOfLines={2}>
            {r.error ? t('wb.px.failed', { err: r.error }) : t('wb.px.creating', { title: r.title })}
          </Text>
          {r.error ? <Button size="sm" variant="ghost" label={t('wb.px.ok')} onPress={() => onDismiss(r.id)} /> : null}
        </View>
      ))}
    </>
  );
}

/**
 * 会话 (the project's page): every need with bound workspaces and their sessions, those waiting on
 * you first; then this project's workspaces bound to no need, each with 「绑定到需求」.
 */
export function SessionsScreen({ projectId }: { projectId: Id }) {
  const { t, live } = useApp();
  const goto = useGo();
  const { phone } = useLayout();
  const { data, bind, dismiss } = usePaseo(projectId);
  const [binding, setBinding] = useState<string | null>(null);
  const rank: Record<WsState, number> = { attention: 0, running: 1, idle: 2, gone: 3 };
  const needs = Object.entries(data?.binds ?? {})
    .map(([nid, ids]) => ({ need: live.needs[nid], ids, v: needState(data, nid) }))
    .filter((x): x is { need: NonNullable<typeof x.need>; ids: string[]; v: NonNullable<typeof x.v> } => !!x.need && !!x.v)
    .sort((a, b) => rank[a.v.state] - rank[b.v.state] || codeNum(b.need.code) - codeNum(a.need.code));
  const boundIds = new Set(Object.values(data?.binds ?? {}).flat());
  const loose = (data?.home ?? []).filter((id) => !boundIds.has(id));
  const reqs = data?.requests ?? [];
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={[st.page, !phone && st.pageWide]} testID="page-sessions">
      {!phone ? (
        <Text size="xl" weight="semibold" tight>
          {t('wb.px.tab')}
        </Text>
      ) : null}
      {data && !data.at ? (
        <Text size="sm" color="textSecondary">
          {t('wb.px.offline')}
        </Text>
      ) : null}
      {data && needs.length === 0 && loose.length === 0 && reqs.length === 0 ? (
        <Text color="textSecondary">{t('wb.px.empty')}</Text>
      ) : null}
      {reqs.length ? (
        <View style={st.box}>
          <Requests reqs={reqs} sep={false} onDismiss={(id) => void dismiss(id)} />
        </View>
      ) : null}
      {data
        ? needs.map(({ need, ids }) => (
            <View key={need.id} style={{ gap: space[2] }}>
              <Pressable accessibilityRole="link" onPress={() => goto({ view: 'board', projectId, needId: need.id })} style={st.needHead}>
                <Text size="sm" mono color="textTertiary" tight>
                  {need.code}
                </Text>
                <Text size="base" weight="semibold" numberOfLines={1} style={{ flex: 1 }} tight>
                  {need.title}
                </Text>
                <Icon name="chevron" size={14} color="textTertiary" />
              </Pressable>
              <View style={st.box}>
                {ids.map((id, i) => (
                  <WsBlock key={id} data={data} id={id} projectId={projectId} sep={i > 0} max={3} onUnbind={() => void bind(need.id, id, false)} />
                ))}
              </View>
            </View>
          ))
        : null}
      {data && loose.length ? (
        <View style={{ gap: space[2] }}>
          <Text size="sm" weight="medium" color="textSecondary">
            {t('wb.px.loose')}
          </Text>
          <View style={st.box}>
            {loose.map((id, i) => (
              <View key={id}>
                <WsBlock data={data} id={id} projectId={projectId} sep={i > 0} max={3} />
                <Pressable testID="sessions-bind" accessibilityRole="button" onPress={() => setBinding(id)} style={[st.agent, { paddingBottom: 8 }]}>
                  <Icon name="plus" size={14} color="info" />
                  <Text size="sm" color="info">
                    {t('wb.px.bindTo')}
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {binding ? <PickNeedSheet onClose={() => setBinding(null)} projectId={projectId} onPick={(nid) => (setBinding(null), void bind(nid, binding, true))} /> : null}
    </ScrollView>
  );
}

const codeNum = (c: string) => Number(/\d+/.exec(c)?.[0] ?? 0);

/** 绑定到需求: the project's open needs, newest first. */
function PickNeedSheet({ projectId, onPick, onClose }: { projectId: Id; onPick: (needId: Id) => void; onClose: () => void }) {
  const { t, live } = useApp();
  const [q, setQ] = useState('');
  const lower = q.trim().toLowerCase();
  const list = Object.values(live.needs)
    .filter((n) => n.projectId === projectId && !['met', 'dropped', 'refuted', 'held'].includes(n.status))
    .filter((n) => !lower || n.title.toLowerCase().includes(lower) || n.code.toLowerCase() === lower)
    .sort((a, b) => codeNum(b.code) - codeNum(a.code));
  return (
    <Sheet open onClose={onClose} title={t('wb.px.bindTo')} height={0.8}>
      <TextField placeholder={t('wb.px.searchNeed')} value={q} onChangeText={setQ} autoCapitalize="none" />
      {list.map((n) => (
        <Pressable key={n.id} accessibilityRole="button" onPress={() => onPick(n.id)} style={st.pick}>
          <Text size="sm" mono color="textTertiary" tight>
            {n.code}
          </Text>
          <Text size="base" numberOfLines={1} style={{ flex: 1 }}>
            {n.title}
          </Text>
        </Pressable>
      ))}
    </Sheet>
  );
}

export function Dot({ s, small }: { s: WsState; small?: boolean }) {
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
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 4 },
  err: { paddingBottom: space[2] },
  actions: { gap: space[4], flexWrap: 'wrap' },
  act: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  off: { opacity: 0.5 },
  page: { padding: space[4], gap: space[4], paddingBottom: space[8] },
  pageWide: { maxWidth: 760, width: '100%', alignSelf: 'center', paddingTop: space[6] },
  needHead: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
});
