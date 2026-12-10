import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { SUPPORTED_LOCALES, LANG_LABEL, type Locale } from '@/i18n';
import { IS_DESKTOP } from '@/bridge';
import { newInputTarget, sidebarModel } from '@renderer/shell/model';
import { colors, radius, space, type ColorName } from '@/theme';
import { Avatar, AvatarStack, Divider, Icon, Segmented, Text } from '@/components/ui';
import { isIdle, nav, switcher, useNav, useOverview } from '@/features/switcher/model';
import { displayName, PROJECT_SECTIONS, routeToHref, SECTION_TITLE_KEY, todayCount, useApp } from '@/state';
import { ProjectSheet } from './ProjectSheet';
import { UpdateArea } from './UpdateCallout';
import { useCurrent } from './useCurrent';

/**
 * The navigation: brand, 我的, the project tree (the current project expanded to its six sections,
 * members and rounds), search, settings and agent access, and the user row with language and sign out.
 * The same content is the wide sidebar and the phone drawer; `onNavigate` closes the drawer.
 */
export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const app = useApp();
  const { live, me, today, t, locale, setLocale, submit } = app;
  const cur = useCurrent();
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [lastProjectId, setLastProjectId] = useState<string | null>(null);
  if (cur.projectId && cur.projectId !== lastProjectId) setLastProjectId(cur.projectId);
  const router = useRouter();
  const model = sidebarModel(live, me, cur.route, today);
  const prefs = useNav();
  const ov = useOverview();
  const go = (href: Href) => {
    router.navigate(href);
    onNavigate?.();
  };

  const dotOf = (id: string): ColorName | undefined => (ov[id]?.waiting ? 'warning' : ov[id]?.running ? 'success' : undefined);
  type P = (typeof model.projects)[number];
  /** A project row; the current project expands into its sections once (`expand`). */
  const projectEntry = (p: P, expand: boolean, indent: boolean, where: string) => (
    <View key={`${where}-${p.id}`}>
      <NavRow
        label={p.name}
        count={p.open ? 0 : p.total}
        strong={p.open}
        on={p.open && cur.section === 'dash'}
        onPress={() => go(routeToHref({ view: 'dash', projectId: p.id }))}
        onLongPress={() => setSettingsFor(p.id)}
        testID={where === 'recent' ? `nav-recent-${p.id}` : `nav-project-${p.id}`}
        indent={indent}
        mark={prefs ? p.name : undefined}
        dot={dotOf(p.id)}
      />
      {p.open && expand ? (
        <View style={styles.sub}>
          <View style={styles.members}>
            <AvatarStack userIds={p.memberIds} />
          </View>
          {PROJECT_SECTIONS.map((s) => (
            <NavRow
              key={s}
              sub
              label={t(SECTION_TITLE_KEY[s])}
              count={p.badges[s] ?? 0}
              on={cur.section === s || (s === 'board' && cur.section === 'need')}
              onPress={() => go(routeToHref({ view: s, projectId: p.id }))}
              testID={`nav-${s}`}
            />
          ))}
          <View style={styles.links}>
            <Link label={t('nav.references')} onPress={() => go(routeToHref({ view: 'references', projectId: p.id }))} />
            <Link label={t('wb.px.tab')} onPress={() => go(`/p/${encodeURIComponent(p.id)}/sessions` as Href)} testID="nav-sessions" />
            <Link label={t('nav.members')} onPress={() => go(routeToHref({ view: 'members', projectId: p.id }))} />
            <Link label={t('nav.rounds')} onPress={() => go(routeToHref({ view: 'rounds', projectId: p.id }))} />
            <Link label={t('pj.setup')} onPress={() => setSettingsFor(p.id)} testID="nav-project-settings" />
          </View>
        </View>
      ) : null}
    </View>
  );
  const tree = sideTree(model.projects, prefs, (id) => isIdle(live, prefs!, id), ov, cur.projectId ?? null, t('sw.ungrouped'), t('sw.idle'));

  return (
    <View style={styles.side}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.brand}>
          <View style={styles.mark} />
          <Text size="md" weight="semibold" tight>
            {t('app.name')}
          </Text>
        </View>
        <NavRow
          label={`+ ${t('cm.new')}`}
          onPress={() => {
            // Legacy 「+ 新建」: a new input in the current (or last) project, else a new project.
            const target = newInputTarget(cur.route, lastProjectId, model.projects.map((p) => p.id));
            go('projectId' in target ? routeToHref({ view: 'import', projectId: target.projectId }) : '/projects/new');
          }}
          testID="side-new"
        />
        <NavRow label={t('nav.home')} count={todayCount(live, me, today)} on={cur.path === '/'} onPress={() => go('/')} testID="nav-home" />

{prefs ? (
          <>
            <Pressable
              testID="side-jump"
              accessibilityRole="search"
              onPress={() => switcher.open()}
              style={({ hovered }: { pressed: boolean; hovered?: boolean }) => [styles.jump, hovered && styles.jumpHover]}
            >
              <Icon name="search" size={15} color="textTertiary" />
              <Text size="sm" color="textTertiary" tight style={{ flex: 1 }} numberOfLines={1}>
                {t('side.jump')}
              </Text>
              <View style={styles.kbd}>
                <Text size="xs" color="textTertiary" tight>
                  ⌘L
                </Text>
              </View>
            </Pressable>
            {model.projects.length === 0 ? (
              <Text size="sm" color="textTertiary" style={styles.empty}>
                {t('nav.noProjects')}
              </Text>
            ) : (
              <>
                {tree.recent.length > 0 ? (
                  <>
                    <Text size="xs" color="textTertiary" weight="medium" style={styles.label}>
                      {t('sw.recent')}
                    </Text>
                    {tree.recent.map((p) => projectEntry(p, false, false, 'recent'))}
                  </>
                ) : null}
                <View style={[styles.label, styles.labelRow]}>
                  <Text size="xs" color="textTertiary" weight="medium">
                    {t('sw.groups')}
                  </Text>
                  <Pressable accessibilityRole="button" onPress={() => switcher.open()} hitSlop={6} testID="side-all">
                    <Text size="xs" color="textTertiary" tight>
                      {t('side.all', { n: model.projects.length })}
                    </Text>
                  </Pressable>
                </View>
                {tree.groups.map((g) => (
                  <View key={g.id} testID={`side-group-${g.id}`}>
                    <GroupHead name={g.name} count={g.items.length} open={g.open} muted={g.id === 'idle'} label={g.waiting > 0 ? t('sw.waiting', { n: g.waiting }) : null} onPress={() => nav.toggleGroup(g.id === 'idle' ? 'idle-open' : g.id)} />
                    {g.open ? g.items.map((p) => projectEntry(p, true, true, g.id)) : null}
                  </View>
                ))}
              </>
            )}
          </>
        ) : (
          <>
            <Text size="xs" color="textTertiary" weight="medium" style={styles.label}>
              {t('nav.projects')}
            </Text>
            {model.projects.length === 0 ? (
              <Text size="sm" color="textTertiary" style={styles.empty}>
                {t('nav.noProjects')}
              </Text>
            ) : null}
            {model.projects.map((p) => projectEntry(p, true, false, 'flat'))}
          </>
        )}
        {model.archived.length > 0 ? (
          <View testID="side-archived">
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: archivedOpen }} onPress={() => setArchivedOpen((o) => !o)} style={styles.archHead}>
              <Text size="xs" color="textTertiary" weight="medium">
                {t('pj.archivedGroup', { n: model.archived.length })}
              </Text>
            </Pressable>
            {archivedOpen
              ? model.archived.map((p) => (
                  <View key={p.id} style={styles.archRow}>
                    <View style={{ flex: 1 }}>
                      <NavRow sub muted label={p.name} on={cur.projectId === p.id} onPress={() => go(routeToHref({ view: 'dash', projectId: p.id }))} testID="nav-archived-project" />
                    </View>
                    <Link label={t('pj.restore')} onPress={() => void submit('project.unarchived', { projectId: p.id })} testID="project-restore" />
                  </View>
                ))
              : null}
          </View>
        ) : null}
        <NavRow label={t('nav.newProject')} muted on={cur.path === '/projects/new'} onPress={() => go('/projects/new')} testID="nav-new-project" />

        <View style={{ height: space[4] }} />
        <NavRow label={t('xp.search')} on={cur.section === 'search'} onPress={() => go('/search')} testID="nav-search" />
        <NavRow label={t('xp.settings')} on={cur.section === 'settings'} onPress={() => go('/settings')} testID="nav-settings" />
        <NavRow label={t('nav.agents')} on={cur.section === 'agents'} onPress={() => go('/agents')} testID="nav-agents" />
      </ScrollView>
      <ProjectSheet projectId={settingsFor} onClose={() => setSettingsFor(null)} />
      <UpdateArea />
      <Divider />
      <View style={styles.user}>
        <Avatar userId={me} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text size="sm" weight="medium" tight numberOfLines={1}>
            {displayName(live, me)}
          </Text>
          {model.anySample ? (
            <Text size="xs" color="textTertiary" tight>
              {t('app.sample')}
            </Text>
          ) : null}
          <Link label={IS_DESKTOP ? t('user.signOut') : t('web.signOut')} onPress={() => void app.signOut()} testID="sign-out" />
        </View>
        <Segmented<Locale>
          size="sm"
          accessibilityLabel={t('user.language')}
          value={locale}
          options={SUPPORTED_LOCALES.map((l) => ({ value: l, label: LANG_LABEL[l] }))}
          onChange={setLocale}
        />
      </View>
    </View>
  );
}

type NavPrefs = NonNullable<ReturnType<typeof useNav>>;
type SideGroup<P> = { id: string; name: string; items: P[]; waiting: number; open: boolean };

/**
 * S7 project tree: 最近 (5 most recently entered, the current one included), then the caller's groups,
 * 未分组, and 7 天未活动 last. A project sits in its first group only; the group holding the current
 * project is always open, and the current project never counts as idle.
 */
function sideTree<P extends { id: string }>(
  projects: P[],
  prefs: NavPrefs | null,
  idle: (id: string) => boolean,
  ov: Record<string, { waiting: number } | undefined>,
  current: string | null,
  ungrouped: string,
  idleName: string,
): { recent: P[]; groups: SideGroup<P>[] } {
  if (!prefs) return { recent: [], groups: [] };
  const byId = new Map(projects.map((p) => [p.id, p]));
  const recent = [...new Set(prefs.recent.map((r) => r.projectId))].filter((id) => byId.has(id)).slice(0, 5).map((id) => byId.get(id)!);
  const idleIds = new Set(projects.filter((p) => p.id !== current && idle(p.id)).map((p) => p.id));
  const placed = new Set<string>();
  const raw = prefs.groups.map((g) => {
    const ids = g.projectIds.filter((id) => byId.has(id) && !idleIds.has(id) && !placed.has(id));
    ids.forEach((id) => placed.add(id));
    return { id: g.id, name: g.name, ids };
  });
  const loose = projects.filter((p) => !placed.has(p.id) && !idleIds.has(p.id)).map((p) => p.id);
  if (loose.length) raw.push({ id: 'none', name: ungrouped, ids: loose });
  const waitingOf = (ids: string[]) => ids.reduce((n, id) => n + (ov[id]?.waiting ?? 0), 0);
  const groups: SideGroup<P>[] = raw
    .filter((g) => g.ids.length)
    .map((g) => ({ id: g.id, name: g.name, items: g.ids.map((id) => byId.get(id)!), waiting: waitingOf(g.ids), open: !prefs.collapsed.includes(g.id) || (!!current && g.ids.includes(current)) }));
  const idleList = projects.filter((p) => idleIds.has(p.id));
  if (idleList.length) groups.push({ id: 'idle', name: idleName, items: idleList, waiting: waitingOf(idleList.map((p) => p.id)), open: prefs.collapsed.includes('idle-open') });
  return { recent, groups };
}

function GroupHead({ name, count, label, open, muted, onPress }: { name: string; count: number; label: string | null; open: boolean; muted?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.row, (pressed || hovered) && styles.rowHover]}
    >
      <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
        <Icon name="chevron" size={12} color="textTertiary" />
      </View>
      <Text size="sm" color={muted ? 'textTertiary' : 'textSecondary'} numberOfLines={1} tight>
        {name}
      </Text>
      <Text size="xs" color="textTertiary" tight style={{ flex: 1 }}>
        {count}
      </Text>
      {label ? (
        <Text size="xs" color="warning" tight>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

function NavRow({ label, count = 0, on, sub, strong, muted, indent, mark, dot, onPress, onLongPress, testID }: { label: string; count?: number; on?: boolean; sub?: boolean; strong?: boolean; muted?: boolean; indent?: boolean; mark?: string; dot?: ColorName; onPress: () => void; onLongPress?: () => void; testID?: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="link"
      accessibilityState={{ selected: !!on }}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.row, sub && styles.rowSub, indent && styles.rowIndent, on && styles.rowOn, (pressed || hovered) && !on && styles.rowHover]}
    >
      {mark ? (
        <View style={styles.markBox}>
          <Text size="xs" color="textSecondary" tight>
            {[...mark.trim()][0]?.toUpperCase() ?? ''}
          </Text>
        </View>
      ) : null}
      <Text size="sm" weight={on || strong ? 'medium' : 'regular'} color={muted ? 'textSecondary' : 'text'} numberOfLines={1} tight style={{ flex: 1 }}>
        {label}
      </Text>
      {count > 0 ? (
        <Text size="xs" color="textSecondary" tight>
          {count}
        </Text>
      ) : null}
      {dot ? <View style={[styles.dot, { backgroundColor: colors[dot] }]} /> : null}
    </Pressable>
  );
}

function Link({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} hitSlop={6}>
      <Text size="xs" color="textSecondary" tight>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  side: { flex: 1, backgroundColor: colors.sidebar },
  scroll: { padding: space[3], gap: 2 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: space[2], paddingHorizontal: space[2], paddingVertical: space[3], marginBottom: space[2] },
  mark: { width: 18, height: 18, borderRadius: radius.sm, backgroundColor: colors.text },
  label: { paddingHorizontal: space[2], marginTop: space[4], marginBottom: space[1] },
  empty: { paddingHorizontal: space[2], paddingVertical: space[1] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 32, paddingHorizontal: space[2], borderRadius: radius.md },
  rowSub: { paddingLeft: space[5] },
  rowIndent: { paddingLeft: space[4] },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  jump: { flexDirection: 'row', alignItems: 'center', gap: space[2], height: 32, paddingHorizontal: space[2], marginTop: space[3], borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  jumpHover: { borderColor: colors.borderStrong },
  kbd: { paddingHorizontal: 5, paddingVertical: 1, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border },
  markBox: { width: 18, height: 18, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  rowOn: { backgroundColor: colors.selected },
  rowHover: { backgroundColor: colors.hover },
  sub: { gap: 2, paddingBottom: space[2] },
  members: { paddingLeft: space[5], paddingVertical: space[1] },
  archHead: { paddingHorizontal: space[2], paddingVertical: space[2], marginTop: space[2] },
  archRow: { flexDirection: 'row', alignItems: 'center', gap: space[2], paddingRight: space[2] },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: space[4], paddingLeft: space[5], paddingTop: space[1] },
  user: { flexDirection: 'row', alignItems: 'center', gap: space[3], padding: space[4] },
});
