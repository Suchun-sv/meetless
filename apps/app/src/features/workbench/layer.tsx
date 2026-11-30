import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { projectNeeds, type Id } from '@meetless/core';
import { sidebarModel, topbarModel } from '@renderer/shell/model';
import { Icon, MenuSheet, NeedRow, Text, type MenuItem } from '@/components/ui';
import { displayName, todayCount, useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import { projectDeadline } from '@/shell/projectDeadline';
import { layer, PRIMARY, useLayer } from './model';

/*
 * The Meetless layer over the workspace (workbench-v3): the 60px rail (W1), the 420 side panel (W2,
 * ⌘\) and, in full (W3b, ⌘⇧M), a 36px strip to switch layers. Meetless's own look (ChatGPT-like),
 * apart from the workspace's Gleeok frame.
 */

const FULL = `${PRIMARY}⇧M`;
const SIDE = `${PRIMARY}\\`;
const AV = colors.avatar as readonly string[];
const avColor = (id: string) => AV[[...id].reduce((s, c) => s + c.charCodeAt(0), 0) % AV.length]!;
const abbr = (name: string) => {
  const latin = name.match(/[A-Za-z0-9]+/g);
  if (latin && /^[A-Za-z]/.test(name)) return latin.join('').slice(0, 2).toUpperCase();
  return [...name.replace(/\s/g, '')].slice(0, 1).join('');
};
const shortName = (name: string) => (name.length > 7 ? `${name.slice(0, 7)}` : name);

function useGo() {
  const router = useRouter();
  return (href: string) => {
    layer.set('full');
    router.navigate(href as Href);
  };
}

function useDeadline(projectId: Id) {
  const { live, today } = useApp();
  const d = projectDeadline(live, projectId, today);
  const r = d.round;
  const needs = r ? projectNeeds(live, projectId).filter((n) => n.roundId === r.id && n.status !== 'dropped') : [];
  const done = needs.filter((n) => n.status === 'met').length;
  const next = r
    ? Object.values(live.rounds)
        .filter((x) => x.projectId === projectId && !x.removed && !x.span && x.id !== r.id && x.due > r.due)
        .sort((a, b) => a.due.localeCompare(b.due))[0] ?? null
    : null;
  return { round: r, daysLeft: d.daysLeft, needs, done, next };
}

function daysText(t: ReturnType<typeof useApp>['t'], n: number | null): string {
  if (n === null) return '';
  if (n < 0) return t('wb.r.over', { n: -n });
  if (n === 0) return t('wb.r.today');
  return t('wb.r.left', { n });
}

/** W1: the collapsed Meetless layer. */
export function MeetlessRail({ projectId }: { projectId: Id }) {
  const { live, me, today, t } = useApp();
  const router = useRouter();
  const mode = useLayer().mode;
  const go = useGo();
  const [menu, setMenu] = useState(false);
  const p = live.projects[projectId];
  const dl = useDeadline(projectId);
  const confirm = topbarModel(live, me, { view: 'dash', projectId }, today).confirmCount;
  const projects = sidebarModel(live, me, { view: 'dash', projectId }, today).projects;
  const urgent = dl.daysLeft !== null && dl.daysLeft <= 3;
  const items: MenuItem[] = projects.map((x) => ({ label: x.name, onPress: () => router.navigate(`/p/${encodeURIComponent(x.id)}/board` as Href) }));
  const mm = dl.round ? dl.round.due.slice(5).replace(/^0/, '').replace('-0', '/').replace('-', '/') : '';
  return (
    <View style={styles.rail} testID="meetless-rail">
      <Pressable onPress={() => go('/')} accessibilityLabel={t('nav.home')} style={styles.logo}>
        <Text size="sm" weight="semibold" color="textInverse" tight>
          M
        </Text>
      </Pressable>
      <Pressable onPress={() => setMenu(true)} style={styles.proj} accessibilityLabel={p?.name ?? ''}>
        <View style={[styles.av, { backgroundColor: avColor(projectId) }]}>
          <Text size="xs" weight="semibold" color="textInverse" tight>
            {abbr(p?.name ?? '')}
          </Text>
        </View>
        <Text style={styles.lbl} color="textSecondary" numberOfLines={1} tight>
          {shortName(p?.name ?? '')} ▾
        </Text>
      </Pressable>
      <View style={styles.sep} />
      {dl.round ? (
        <Stat onPress={layer.toggleSide} tone={urgent ? 'urgent' : undefined} num={mm} label={daysText(t, dl.daysLeft)} />
      ) : null}
      <Stat onPress={layer.toggleSide} num={dl.round ? `${dl.done}/${dl.needs.length}` : '—'} label={t('wb.r.needs')} />
      {confirm > 0 ? <Stat onPress={() => go(`/p/${encodeURIComponent(projectId)}/confirm`)} tone="ai" num={String(confirm)} label={t('wb.r.confirm')} /> : null}
      <View style={styles.sep} />
      <RailBtn on={mode === 'side'} onPress={layer.toggleSide} label={t('wb.r.side')} k={SIDE}>
        <Text size="sm" tight color={mode === 'side' ? 'text' : 'textSecondary'}>
          {mode === 'side' ? '⇤' : '⇥'}
        </Text>
      </RailBtn>
      <RailBtn onPress={layer.toggleFull} label={t('wb.r.full')} k={FULL}>
        <Text size="sm" tight color="textSecondary">
          ⤢
        </Text>
      </RailBtn>
      <View style={{ flex: 1 }} />
      <RailIcon onPress={() => go('/inbox')} label={t('wb.r.inbox')} icon="inbox" />
      <RailIcon onPress={() => go('/')} label={t('nav.home')} icon="calendar" badge={todayCount(live, me, today)} />
      <View style={[styles.me, { backgroundColor: avColor(me) }]}>
        <Text size="xs" weight="semibold" color="textInverse" tight>
          {[...displayName(live, me)][0] ?? ''}
        </Text>
      </View>
      <MenuSheet open={menu} onClose={() => setMenu(false)} title={t('nav.projects')} items={items} />
    </View>
  );
}

function Stat({ num, label, onPress, tone }: { num: string; label: string; onPress: () => void; tone?: 'urgent' | 'ai' }) {
  return (
    <Pressable onPress={onPress} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.stat, tone === 'urgent' && { backgroundColor: colors.urgentOrangeBg }, hovered && tone !== 'urgent' && { backgroundColor: colors.hover }]}>
      <Text style={[styles.num, tone === 'urgent' && { color: colors.urgentOrange, fontSize: 14 }, tone === 'ai' && { color: colors.ai }]} tight>
        {num}
      </Text>
      <Text style={[styles.lbl, tone === 'urgent' && { color: colors.urgentOrange }]} color="textSecondary" tight numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function RailBtn({ children, label, k, onPress, on }: { children: ReactNode; label: string; k: string; onPress: () => void; on?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityLabel={`${label} ${k}`} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.btn, on && { backgroundColor: colors.selected }, hovered && !on && { backgroundColor: colors.hover }]}>
      {children}
      <Text style={styles.k} color="textTertiary" tight>
        {k}
      </Text>
    </Pressable>
  );
}

function RailIcon({ icon, label, onPress, badge }: { icon: 'inbox' | 'calendar'; label: string; onPress: () => void; badge?: number }) {
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.ico, hovered && { backgroundColor: colors.hover }]}>
      <Icon name={icon} size={18} color="textSecondary" />
      {badge ? (
        <View style={styles.badge}>
          <Text style={styles.badgeT} color="textInverse" tight>
            {badge}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** W2: the side panel (⌘\): this deadline's needs and what waits for confirmation. */
export function SidePanel({ projectId }: { projectId: Id }) {
  const { live, me, today, t, fmtDay } = useApp();
  const go = useGo();
  const p = live.projects[projectId];
  const dl = useDeadline(projectId);
  const confirm = topbarModel(live, me, { view: 'dash', projectId }, today).confirmCount;
  const pid = encodeURIComponent(projectId);
  const pct = dl.needs.length ? dl.done / dl.needs.length : 0;
  return (
    <View style={styles.panel} testID="meetless-side">
      <View style={styles.pnH}>
        <View style={[styles.av, { width: 22, height: 22, borderRadius: 5, backgroundColor: avColor(projectId) }]}>
          <Text style={{ fontSize: 10 }} weight="semibold" color="textInverse" tight>
            {abbr(p?.name ?? '')}
          </Text>
        </View>
        <Text size="md" weight="semibold" numberOfLines={1} style={{ flex: 1 }} tight>
          {p?.name ?? ''}
        </Text>
        <Pressable onPress={layer.toggleFull} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.pill, hovered && { backgroundColor: colors.hover }]}>
          <Text size="xs" color="textSecondary" tight>
            {`⤢ ${t('wb.r.full')}  ${FULL}`}
          </Text>
        </Pressable>
        <Pressable onPress={layer.toggleSide} accessibilityLabel={SIDE} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.ibtn, hovered && { backgroundColor: colors.hover }]}>
          <Text size="sm" color="textSecondary" tight>
            ⇤
          </Text>
        </Pressable>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.pnB}>
        {dl.round ? (
          <View style={styles.dl}>
            <View style={styles.dlRow}>
              <Text size="xs" color="textTertiary" tight>
                {t('wb.p.deadline', { n: dl.round.n })}
              </Text>
              <Text size="md" weight="semibold" numberOfLines={1} style={{ flex: 1 }} tight>
                {dl.round.title}
              </Text>
              {dl.daysLeft !== null ? (
                <View style={[styles.tag, dl.daysLeft <= 3 && { backgroundColor: colors.urgentOrangeBg }]}>
                  <Text size="xs" style={dl.daysLeft <= 3 ? { color: colors.urgentOrange } : undefined} color="textSecondary" tight>
                    {daysText(t, dl.daysLeft)}
                  </Text>
                </View>
              ) : null}
            </View>
            <View style={styles.dlRow}>
              <Text size="xs" color="textSecondary" style={{ flex: 1 }} tight>
                {fmtDay(dl.round.due)}
              </Text>
              <Text size="xs" color="textSecondary" tight>
                {t('wb.p.done', { a: dl.done, b: dl.needs.length })}
              </Text>
              <View style={styles.prog}>
                <View style={{ width: `${Math.round(pct * 100)}%`, height: '100%', backgroundColor: colors.success }} />
              </View>
            </View>
          </View>
        ) : (
          <Text size="sm" color="textTertiary">
            {t('wb.p.noDeadline')}
          </Text>
        )}
        {dl.round ? (
          <View>
            <Text size="xs" color="textTertiary" style={styles.secH}>
              {t('wb.p.needs')}
            </Text>
            {dl.needs.length ? (
              <View style={styles.list}>
                {dl.needs.map((n, i) => (
                  <NeedRow key={n.id} needId={n.id} divider={i > 0} onPress={() => go(`/p/${pid}/need/${encodeURIComponent(n.id)}`)} />
                ))}
              </View>
            ) : (
              <Text size="sm" color="textTertiary">
                {t('wb.p.none')}
              </Text>
            )}
          </View>
        ) : null}
        {confirm > 0 ? (
          <Pressable onPress={() => go(`/p/${pid}/confirm`)} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.confirm, hovered && { backgroundColor: colors.hover }]}>
            <Text size="sm" style={{ color: colors.ai, flex: 1 }} weight="medium" tight>
              {t('wb.p.confirm', { n: confirm })}
            </Text>
            <Text size="sm" color="textSecondary" tight>
              {t('wb.p.review')} ›
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
      <View style={styles.pnF}>
        <Text size="xs" color="textSecondary" numberOfLines={1} style={{ flex: 1 }} tight>
          {dl.next ? t('wb.p.next', { title: dl.next.title, date: fmtDay(dl.next.due) }) : ''}
        </Text>
        <Pressable onPress={() => go(`/p/${pid}/board`)}>
          <Text size="xs" color="textSecondary" tight>
            {`${t('wb.p.project')}  ${FULL}`}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/** W3b: the strip over full Meetless on a project page: switch back to the workspace. */
export function LayerBar() {
  const { t } = useApp();
  return (
    <View style={styles.lsw} testID="layer-bar">
      <Text size="xs" color="textTertiary" style={{ flex: 1 }} tight>
        {t('wb.l.hint', { k: FULL })}
      </Text>
      <View style={styles.seg}>
        <View style={[styles.segI, styles.segOn]}>
          <Text size="xs" tight>
            Meetless
          </Text>
        </View>
        <Pressable onPress={layer.toggleFull} style={styles.segI} testID="layer-to-ws">
          <Text size="xs" color="textSecondary" tight>
            {t('wb.l.workspace')}
          </Text>
        </Pressable>
      </View>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        <Pressable onPress={layer.toggleFull} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.lswR, hovered && { backgroundColor: colors.hover }]}>
          <View style={styles.wsmini}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={styles.wsminiI} />
            ))}
          </View>
          <Text size="xs" color="textSecondary" tight>
            {t('wb.l.workspace')}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: { width: 60, backgroundColor: colors.sidebar, alignItems: 'center', paddingTop: 12, paddingBottom: 14, gap: 4, borderRightWidth: 1, borderRightColor: colors.borderStrong, zIndex: 4 },
  logo: { width: 28, height: 28, borderRadius: 7, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  proj: { width: 46, paddingTop: 6, paddingBottom: 5, borderRadius: 9, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', gap: 3 },
  av: { width: 26, height: 26, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  lbl: { fontSize: 10, lineHeight: 12, maxWidth: 44 },
  sep: { width: 28, height: 1, backgroundColor: colors.borderStrong, marginVertical: 8 },
  stat: { width: 48, paddingTop: 6, paddingBottom: 5, borderRadius: 8, alignItems: 'center', gap: 1 },
  num: { fontSize: 15, fontWeight: '600', lineHeight: 19, fontVariant: ['tabular-nums'] },
  btn: { width: 44, height: 40, borderRadius: 8, alignItems: 'center', justifyContent: 'center', gap: 1 },
  k: { fontSize: 9, lineHeight: 11 },
  ico: { width: 40, height: 34, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 2, right: 2, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  badgeT: { fontSize: 10, lineHeight: 16, fontWeight: '600' },
  me: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  panel: { width: 420, backgroundColor: colors.bg, borderRightWidth: 1, borderRightColor: colors.borderStrong, zIndex: 3 },
  pnH: { height: 52, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 18, paddingRight: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  pill: { height: 28, paddingHorizontal: 10, borderRadius: 6, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  ibtn: { width: 30, height: 28, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  pnB: { paddingTop: 14, paddingHorizontal: 18, paddingBottom: 18, gap: 14 },
  dl: { borderRadius: 10, backgroundColor: colors.sidebar, paddingVertical: 12, paddingHorizontal: 14, gap: 9 },
  dlRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tag: { height: 22, paddingHorizontal: 8, borderRadius: 5, backgroundColor: colors.surface, justifyContent: 'center' },
  prog: { width: 64, height: 4, borderRadius: 2, backgroundColor: colors.selected, overflow: 'hidden' },
  secH: { marginBottom: 6 },
  list: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, overflow: 'hidden', paddingHorizontal: space[3] },
  confirm: { flexDirection: 'row', alignItems: 'center', height: 40, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border },
  pnF: { height: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18, borderTopWidth: 1, borderTopColor: colors.border },
  lsw: { height: 36, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, backgroundColor: colors.sidebar, borderBottomWidth: 1, borderBottomColor: colors.border },
  seg: { flexDirection: 'row', padding: 2, borderRadius: radius.md, backgroundColor: colors.surface, gap: 2 },
  segI: { height: 22, paddingHorizontal: 10, borderRadius: 5, justifyContent: 'center' },
  segOn: { backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.border },
  lswR: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 3, paddingHorizontal: 8, borderRadius: 6 },
  wsmini: { flexDirection: 'row', gap: 2, padding: 3, borderRadius: 4, backgroundColor: '#ececeb', borderWidth: 1, borderColor: 'rgba(0,0,0,0.08)' },
  wsminiI: { width: 9, height: 12, borderRadius: 1, backgroundColor: '#fff' },
});
