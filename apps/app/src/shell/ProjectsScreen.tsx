import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { myProjectIds, noDots, projectNeeds, CLOSED_STATUSES, type Id } from '@meetless/core';
import { projectDeadline } from './projectDeadline';
import { colors, radius, space } from '@/theme';
import { Icon, Text } from '@/components/ui';
import { routeToHref, useApp } from '@/state';
import { daysStyle } from './PhoneHeader';
import { ProjectSheet } from './ProjectSheet';
import { isIdle, nav, switcher, useNav, useOverview } from '@/features/switcher/model';

type RowData = { id: Id; pc: ReturnType<typeof projectDeadline>; open: number };
type Section = { key: string; name: string; rows: RowData[]; waiting: number; folded: boolean };

/**
 * The 项目 tab's home (mobile-v1, NOTES 「设计稿里没画的」): one row per project with its current
 * deadline, days left and 外部需求 x/y, nearest deadline first; archived projects fold into one
 * 「已归档 N 个」 row at the bottom. Its large title and + come from the phone header.
 * switcher-v1 S6: a search row on top opens the switcher; once the personal groups are loaded the
 * rows go under one header per group, then 未分组, then a folded 「7 天未活动」.
 */
export function ProjectsScreen() {
  const { live, me, today, t } = useApp();
  const router = useRouter();
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [settingsFor, setSettingsFor] = useState<Id | null>(null);
  const prefs = useNav();
  const overview = useOverview();
  const [folded, setFolded] = useState<Record<string, boolean>>({ idle: true });
  // 待回复 per group comes from the Paseo overview, which otherwise only loads when the switcher opens.
  useEffect(() => void nav.refreshOverview(), []);
  const toggle = (k: string) => setFolded((f) => ({ ...f, [k]: !f[k] }));
  const rows = myProjectIds(live, me).map((id) => {
    const pc = projectDeadline(live, id, today);
    const open = projectNeeds(live, id).filter((n) => !CLOSED_STATUSES.has(n.status)).length;
    return { id, pc, open };
  });
  rows.sort((a, b) => (a.pc.daysLeft ?? 1e9) - (b.pc.daysLeft ?? 1e9));
  const archived = myProjectIds(live, me, { includeArchived: true }).filter((id) => live.projects[id]?.archived);
  const go = (id: Id) => router.push(routeToHref({ view: 'board', projectId: id }));
  const renderRow = (r: RowData, i: number) => {
    const p = live.projects[r.id]!;
    return (
      <Pressable key={r.id} testID={`project-row-${r.id}`} onPress={() => go(r.id)} onLongPress={() => setSettingsFor(r.id)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.hover }]}>
        <View style={[styles.body, i > 0 && styles.hair]}>
          <View style={styles.line}>
            <Text size="lg" weight="semibold" tight numberOfLines={1} style={{ flex: 1 }}>
              {noDots(p.name)}
            </Text>
            {r.pc.daysLeft !== null ? (
              <Text size="sm" weight="medium" tight style={daysStyle(r.pc.daysLeft)}>
                {r.pc.daysLeft >= 0 ? t('round.left', { n: r.pc.daysLeft }) : t('round.over', { n: -r.pc.daysLeft })}
              </Text>
            ) : null}
          </View>
          <View style={styles.sub}>
            <Text size="sm" color="textSecondary" tight numberOfLines={1} style={{ flexShrink: 1 }}>
              {r.pc.round ? noDots(r.pc.round.title) || t('round', { n: r.pc.round.n }) : t('xp.noRound')}
            </Text>
            {r.pc.ext ? (
              <Text size="sm" color="textSecondary" tight>
                {t('xp.ext', { a: r.pc.ext.done, b: r.pc.ext.total })}
              </Text>
            ) : null}
            <Text size="sm" color="textTertiary" tight>
              {t('xp.open', { n: r.open })}
            </Text>
          </View>
        </View>
        <Icon name="chevron" size={18} color="textTertiary" />
      </Pressable>
    );
  };
  /** Personal groups in their own order (project order inside kept), then 未分组 by deadline, then idle projects. */
  const sections = (p: NonNullable<typeof prefs>): Section[] => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const idle = new Set(rows.filter((r) => isIdle(live, p, r.id)).map((r) => r.id));
    const placed = new Set<Id>();
    const waitOf = (rs: RowData[]) => rs.reduce((a, r) => a + (overview[r.id]?.waiting ?? 0), 0);
    const mk = (key: string, name: string, rs: RowData[]): Section => ({ key, name, rows: rs, waiting: waitOf(rs), folded: !!folded[key] });
    const out: Section[] = [];
    for (const g of p.groups) {
      const rs = g.projectIds.filter((id) => byId.has(id) && !placed.has(id)).map((id) => (placed.add(id), byId.get(id)!));
      const active = rs.filter((r) => !idle.has(r.id));
      if (active.length > 0) out.push(mk(g.id, g.name, active));
    }
    const rest = rows.filter((r) => !placed.has(r.id) && !idle.has(r.id));
    if (rest.length > 0) out.push(mk('ungrouped', t('sw.ungrouped'), rest));
    const idleRows = rows.filter((r) => idle.has(r.id));
    if (idleRows.length > 0) out.push(mk('idle', t('sw.idle'), idleRows));
    return out;
  };
  // No personal groups and nothing idle: one 未分组 header over everything says nothing, keep the flat list.
  const secs = prefs === null ? null : sections(prefs);
  const flat = secs === null || (secs.length === 1 && secs[0]!.key === 'ungrouped');
  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} testID="projects-list">
      <Pressable testID="projects-search" accessibilityRole="search" accessibilityLabel={t('sw.phPhone')} onPress={() => switcher.open()} style={({ pressed }) => [styles.search, pressed && { backgroundColor: colors.hover }]}>
        <Icon name="search" size={16} color="textTertiary" />
        <Text color="textTertiary" tight numberOfLines={1} style={{ flex: 1 }}>
          {t('sw.phPhone')}
        </Text>
      </Pressable>
      {rows.length === 0 ? (
        <Text color="textSecondary" style={styles.empty}>
          {t('nav.noProjects')}
        </Text>
      ) : null}
      {flat ? rows.map((r, i) => renderRow(r, i)) : secs!.map((sec) => (
        <View key={sec.key} testID={`projects-group-${sec.key}`}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: !sec.folded }} onPress={() => toggle(sec.key)} style={styles.groupHead}>
            <Icon name={sec.folded ? 'chevron' : 'down'} size={14} color="textTertiary" />
            <Text size="md" weight="semibold" tight numberOfLines={1} style={{ flexShrink: 1 }}>
              {sec.name}
            </Text>
            <Text size="sm" color="textTertiary" tight style={{ flex: 1 }}>
              {sec.rows.length}
            </Text>
            {sec.waiting > 0 ? (
              <Text size="sm" weight="medium" color="warning" tight>
                {t('sw.waiting', { n: sec.waiting })}
              </Text>
            ) : null}
          </Pressable>
          {sec.folded ? null : sec.rows.map((r, i) => renderRow(r, i))}
        </View>
      ))}
      {archived.length > 0 ? (
        <View style={styles.arch} testID="projects-archived">
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: archivedOpen }} onPress={() => setArchivedOpen((o) => !o)} style={styles.archHead}>
            <Text size="sm" weight="medium" color="textSecondary" style={{ flex: 1 }}>
              {t('xp.archivedN', { n: archived.length })}
            </Text>
            <Icon name={archivedOpen ? 'down' : 'chevron'} size={16} color="textTertiary" />
          </Pressable>
          {archivedOpen
            ? archived.map((id) => (
                <Pressable key={id} onPress={() => go(id)} onLongPress={() => setSettingsFor(id)} style={styles.archRow}>
                  <Text color="textSecondary" numberOfLines={1} style={{ flex: 1 }}>
                    {noDots(live.projects[id]!.name)}
                  </Text>
                  <Icon name="chevron" size={16} color="textTertiary" />
                </Pressable>
              ))
            : null}
        </View>
      ) : null}
      <ProjectSheet projectId={settingsFor} onClose={() => setSettingsFor(null)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingTop: space[3], paddingBottom: space[8] },
  empty: { paddingHorizontal: space[5], paddingVertical: space[4] },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: space[5], paddingRight: space[4], gap: space[2] },
  body: { flex: 1, paddingVertical: space[3], gap: 4 },
  hair: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: space[3] },
  sub: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2 },
  search: { flexDirection: 'row', alignItems: 'center', gap: space[2], height: 40, marginHorizontal: space[4], marginBottom: space[2], paddingHorizontal: space[3], borderRadius: radius.xl, backgroundColor: colors.surface },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 44, paddingLeft: space[4], paddingRight: space[4], marginTop: space[2] },
  arch: { marginTop: space[5], borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline, marginLeft: space[5] },
  archHead: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingRight: space[4] },
  archRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingRight: space[4], gap: space[2] },
});
