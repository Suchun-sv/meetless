import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { projectNeeds, type Id } from '@meetless/core';
import { sidebarModel, topbarModel } from '@renderer/shell/model';
import { Icon, MenuSheet, Text, type IconName, type MenuItem } from '@/components/ui';
import { displayName, todayCount, useApp } from '@/state';
import { colors, radius, scheme } from '@/theme';
import { projectDeadline } from '@/shell/projectDeadline';
import { layer, MAC_INSET, PRIMARY, RAIL_W, useCols, useLayer, useWsPrefs, wsPrefs, wsShortcuts } from './model';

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

/** Opens a page in the side panel (the phone UI next to the workspace), or full. */
function useGo() {
  const router = useRouter();
  return (href: string, where: 'side' | 'full' = 'side') => {
    layer.set(where);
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

/** W1 (workbench-v4): the collapsed Meetless layer, a narrow ChatGPT-like rail on the canvas. */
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
  const mm = dl.round ? `${Number(dl.round.due.slice(5, 7))}/${Number(dl.round.due.slice(8, 10))}` : '';
  const board = `/p/${encodeURIComponent(projectId)}/board`;
  return (
    <View style={styles.rail} testID="meetless-rail">
      <Pressable onPress={() => go('/', 'full')} accessibilityLabel={t('nav.home')} style={styles.logoBox}>
        <View style={styles.logo}>
          <Text style={{ fontSize: 13 }} weight="semibold" color="textInverse" tight>
            M
          </Text>
        </View>
      </Pressable>
      <Pressable onPress={() => setMenu(true)} style={styles.proj} accessibilityLabel={p?.name ?? ''}>
        <Text size="sm" weight="semibold" tight>
          {abbr(p?.name ?? '')}
        </Text>
      </Pressable>
      {dl.round ? <Stat onPress={() => go(board)} tone={urgent ? 'urgent' : undefined} num={mm} label={daysText(t, dl.daysLeft)} /> : null}
      <Stat onPress={() => go(board)} num={dl.round ? `${dl.done}/${dl.needs.length}` : '—'} label={t('wb.r.needs')} />
      {confirm > 0 ? <Stat onPress={() => go(`/p/${encodeURIComponent(projectId)}/confirm`)} tone="ai" num={String(confirm)} label={t('wb.r.confirm')} /> : null}
      <View style={styles.sep} />
      <RailIcon on={mode === 'side'} onPress={layer.toggleSide} label={`${t('wb.r.side')} ${SIDE}`} icon="panelLeft" />
      {/* macOS: the layer switch is in the top strip. */}
      {MAC_INSET ? null : <RailIcon onPress={layer.toggleFull} label={`${t('wb.r.full')} ${FULL}`} icon="expand" />}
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
  const c = tone === 'urgent' ? colors.urgentOrange : tone === 'ai' ? colors.ai : undefined;
  return (
    <Pressable onPress={onPress} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.stat, hovered && { backgroundColor: colors.hover }]}>
      <Text style={[styles.num, c ? { color: c } : null]} tight>
        {num}
      </Text>
      <Text style={[styles.lbl, tone === 'urgent' ? { color: colors.urgentOrange } : null]} color="textTertiary" tight numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function RailIcon({ icon, label, onPress, badge, on }: { icon: IconName; label: string; onPress: () => void; badge?: number; on?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.ico, on && { backgroundColor: colors.selected }, hovered && !on && { backgroundColor: colors.hover }]}>
      <Icon name={icon} size={19} color={on ? 'text' : 'textSecondary'} strokeWidth={1.5} />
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

/** The layer switch (a segmented pill): in Meetless's top bar, or in the macOS top strip. */
export function LayerSwitch({ on = 'meetless' }: { on?: 'meetless' | 'workspace' }) {
  const { t } = useApp();
  const ws = on === 'workspace';
  return (
    <View style={styles.seg} testID="layer-switch">
      <Pressable onPress={ws ? layer.toggleFull : undefined} disabled={!ws} style={[styles.segI, !ws && styles.segOn]} testID="layer-to-meetless">
        <Text size="sm" weight={ws ? 'regular' : 'medium'} color={ws ? 'textSecondary' : 'text'} tight>
          Meetless
        </Text>
      </Pressable>
      <Pressable onPress={ws ? undefined : layer.toggleFull} disabled={ws} style={[styles.segI, ws && styles.segOn]} testID="layer-to-ws">
        <Icon name="columns" size={15} color={ws ? 'text' : 'textSecondary'} strokeWidth={1.5} />
        <Text size="sm" weight={ws ? 'medium' : 'regular'} color={ws ? 'text' : 'textSecondary'} tight>
          {t('wb.l.workspace')}
        </Text>
        <View style={styles.kbd}>
          <Text style={{ fontSize: 11 }} color="textTertiary" tight>
            {FULL}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

/**
 * workbench-v5 plan A (macOS desktop): a 40px strip on the canvas across the window. The traffic lights
 * sit at its left (x16, y14); on its right the workspace's column count, focus expand and the layer
 * switch. It drags the window.
 */
export function TopStrip({ project, mode }: { project: boolean; mode: 'full' | 'rail' | 'side' }) {
  const cols = useCols();
  const prefs = useWsPrefs();
  const ws = mode !== 'full';
  return (
    <View style={styles.strip} testID="top-strip">
      <View style={{ flex: 1 }} />
      {project && ws ? (
        <View style={styles.stripTools}>
          {([2, 3] as const).map((n) => (
            <Pressable key={n} onPress={() => wsShortcuts.emit(n === 2 ? 'cols2' : 'cols3')} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.ib, hovered && { backgroundColor: colors.hover }]} accessibilityLabel={n === 2 ? '二栏' : '三栏'}>
              <Icon name={n === 2 ? 'columns2' : 'columns'} size={17} strokeWidth={1.5} color={cols.visible === n && !cols.maxed ? 'info' : 'textSecondary'} />
            </Pressable>
          ))}
          <Pressable onPress={wsPrefs.toggleFocus} style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.ib, hovered && { backgroundColor: colors.hover }]} accessibilityLabel="焦点放大 ⌘⌥F">
            <Icon name="focus" size={17} strokeWidth={1.5} color={prefs.focusExpand ? 'info' : 'textSecondary'} />
          </Pressable>
          <View style={styles.vsep} />
        </View>
      ) : null}
      {project ? <LayerSwitch on={ws ? 'workspace' : 'meetless'} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rail: { width: RAIL_W, backgroundColor: colors.sidebar, alignItems: 'center', paddingTop: MAC_INSET ? 2 : 10, paddingBottom: 12, gap: 2, zIndex: 4 },
  logoBox: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  logo: { width: 26, height: 26, borderRadius: 7, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  proj: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
    ...(Platform.OS === 'web' ? ({ boxShadow: scheme === 'dark' ? '0 0 0 1px rgba(255,255,255,.08)' : '0 0 0 1px rgba(0,0,0,.06),0 1px 3px rgba(0,0,0,.08)' } as object) : { borderWidth: 1, borderColor: colors.border }),
  },
  stat: { width: 44, paddingTop: 6, paddingBottom: 5, borderRadius: 8, alignItems: 'center', gap: 1 },
  num: { fontSize: 13, fontWeight: '600', lineHeight: 18, fontVariant: ['tabular-nums'] },
  lbl: { fontSize: 11, lineHeight: 14 },
  sep: { width: 20, height: 1, backgroundColor: colors.hairline, marginVertical: 6 },
  ico: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 2, right: 1, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.sidebar },
  badgeT: { fontSize: 10, lineHeight: 12, fontWeight: '600' },
  me: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  seg: { flexDirection: 'row', alignItems: 'center', gap: 2, padding: 2, borderRadius: radius.full, backgroundColor: colors.hover },
  segI: { height: 28, paddingHorizontal: 12, borderRadius: radius.full, flexDirection: 'row', alignItems: 'center', gap: 6 },
  segOn: { backgroundColor: colors.bg, ...(Platform.OS === 'web' ? ({ boxShadow: '0 0 0 1px rgba(0,0,0,.04),0 1px 2px rgba(0,0,0,.08)' } as object) : {}) },
  kbd: { paddingHorizontal: 4, borderRadius: 4, backgroundColor: colors.hover },
  strip: { height: 40, flexDirection: 'row', alignItems: 'center', paddingLeft: 84, paddingRight: 8, gap: 4, backgroundColor: colors.sidebar },
  stripTools: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  ib: { width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  vsep: { width: 1, height: 16, backgroundColor: colors.hairline, marginHorizontal: 6 },
});
