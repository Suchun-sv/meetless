import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { noDots, type Id } from '@meetless/core';
import type { MessageKey } from '@meetless/i18n';
import { ST_TONE } from '@renderer/ui/tone';
import { Text } from '@/components/ui';
import { useHeaderActions } from '@/shell/chrome';
import { useApp, useGo, useProjectId } from '@/state';
import { colors, layout, space, tones, useLayout } from '@/theme';
import { themeTone } from '../../inputs/ui/common';
import { Icon } from '../../inputs/ui/icons';
import { useReference } from '../model/client';
import type { ReferenceDetail } from '../model/types';
import { ago, metaParts } from '../model/view';
import { useOpenReference } from './actions';
import { ReadOnlyBadge, SeqLabel } from './bits';
import { useReferenceMenu } from './ReferencesScreen';
import { BriefScreen } from './BriefScreen';
import { DiffScreen, HistoryScreen } from './HistoryScreens';
import { ReadingScreen } from './ReadingScreen';

/** The project's Claude Code chat with a draft in the input (A3: `/p/:pid/chat?mode=cc&draft=`). */
function ccChatPath(projectId: Id, draft: string): string {
  return `/p/${encodeURIComponent(projectId)}/chat?mode=cc&draft=${encodeURIComponent(draft)}`;
}

/**
 * One reference (references-v1 R5 doc, R6 repo): [n] and title, kind and source, the purpose with 编辑,
 * the linked needs with their status, then a doc's preview, a link's address, or a repo's branch and
 * latest commit, 「在 Claude Code 里只读打开」, README and top-level tree. ⋯ in the header.
 */
export function ReferenceDetailScreen({ referenceId, history, diff, from }: { referenceId: string; history?: boolean; diff?: number; from?: number }) {
  const projectIdForBrief = useProjectId();
  if (referenceId === 'brief' && !history && diff == null) return <BriefScreen projectId={projectIdForBrief} />;
  if (history) return <HistoryForRef projectId={projectIdForBrief} referenceId={referenceId} />;
  if (diff != null) return <DiffScreen projectId={projectIdForBrief} referenceId={referenceId} to={diff} from={from} />;
  return <ReferenceDetailBody referenceId={referenceId} />;
}

function HistoryForRef({ projectId, referenceId }: { projectId: Id; referenceId: string }) {
  const { t } = useApp();
  const { data } = useReference(projectId, referenceId === 'brief' ? '' : referenceId);
  return <HistoryScreen projectId={projectId} referenceId={referenceId} title={referenceId === 'brief' ? t('ctx.brief' as MessageKey) : (data?.title ?? '')} />;
}

function ReferenceDetailBody({ referenceId }: { referenceId: string }) {
  const { t, fmtDay, errorText, today } = useApp();
  const projectId = useProjectId();
  const go = useGo();
  const router = useRouter();
  const { phone } = useLayout();
  const { data: r, error } = useReference(projectId, referenceId);
  const open = useOpenReference();
  const menu = useReferenceMenu(projectId, () => go({ view: 'references', projectId }, { replace: true }), (x) => (x.kind === 'doc' ? [{ label: t('ctx.history' as MessageKey), testID: 'ctx-m-history', onPress: () => router.push(`/p/${encodeURIComponent(projectId)}/references/${encodeURIComponent(x.id)}?history=1` as Href) }] : []));
  useHeaderActions(r ? [{ icon: 'more', label: t('ref.more'), testID: 'ref-detail-more', onPress: () => menu.openMenu(r) }] : []);

  if (error) {
    return (
      <View style={st.root}>
        <Text color="danger" style={{ padding: space[5] }}>
          {errorText(error)}
        </Text>
      </View>
    );
  }
  if (!r) return <View style={st.root} />;
  if (r.kind === 'doc')
    return (
      <>
        <ReadingScreen r={r} projectId={projectId} menu={menu} />
        {menu.ui}
      </>
    );

  const repo = r.repo;
  const topTree = (r.tree ?? []).filter((e) => !e.name.includes('/'));
  const sub = (dir: string) => (r.tree ?? []).filter((e) => e.name.startsWith(`${dir}/`)).length;

  return (
    <View style={st.root} testID="page-reference">
      <ScrollView contentContainerStyle={[{ paddingBottom: space[6] }, !phone && st.wide]}>
        <View style={st.head}>
          <SeqLabel seq={r.seq} big />
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
              <Text size="xl" weight="semibold" tight style={{ flexShrink: 1, fontSize: 23, lineHeight: 29 }}>
                {noDots(r.title)}
              </Text>
              {r.kind === 'repo' ? <ReadOnlyBadge /> : null}
            </View>
            <Text size="sm" color="textTertiary" style={{ marginTop: 3 }}>
              {metaParts(r, t as never, fmtDay).filter((p) => !(repo && (p.startsWith('分支') || p === repo.commit?.sha.slice(0, 7) || p.startsWith('branch')))).map(noDots).join('　')}
            </Text>
          </View>
        </View>

        {repo ? (
          <>
            <View style={st.repoLine}>
              {repo.branch ? (
                <View style={st.branch}>
                  <Icon name="git-branch" size={12} color={colors.text} />
                  <Text size="sm" mono weight="semibold" tight>
                    {repo.branch}
                  </Text>
                </View>
              ) : null}
              {repo.commit ? (
                <Text size="sm" color="textSecondary" numberOfLines={1} style={{ flex: 1 }}>
                  <Text size="sm" mono color="textTertiary">
                    {repo.commit.sha.slice(0, 7)}
                  </Text>
                  {`  ${noDots(repo.commit.subject)}`}
                </Text>
              ) : (
                <View style={{ flex: 1 }} />
              )}
              {repo.commit ? (
                <Text size="sm" color="textTertiary">
                  {ago(t as never, repo.commit.at, today)}
                </Text>
              ) : null}
            </View>
            {repo.state === 'cloning' ? (
              <Text size="sm" color="info" style={st.pad}>
                {t('ref.cloning')}
              </Text>
            ) : null}
            {repo.state === 'failed' ? (
              <Text size="sm" color="danger" style={st.pad}>
                {`${t('ref.failed')}${repo.error ? `：${repo.error}` : ''}`}
              </Text>
            ) : null}
            {repo.staleSince ? (
              <Text size="sm" color="warning" style={st.pad}>
                {t('ref.stale', { d: fmtDay(repo.staleSince.slice(0, 10)) })}
              </Text>
            ) : null}
            <Pressable
              testID="ref-cc-open"
              accessibilityRole="button"
              disabled={repo.state !== 'ready'}
              onPress={() => router.push(ccChatPath(projectId, t('ref.ccDraft', { n: r.seq ?? '', title: noDots(r.title) })) as Href)}
              style={({ pressed }) => [st.cc, (pressed || repo.state !== 'ready') && { opacity: 0.85 }]}
            >
              <Icon name="terminal" size={18} color={colors.textInverse} />
              <Text size="md" weight="semibold" color="textInverse">
                {t('ref.ccOpen')}
              </Text>
            </Pressable>
          </>
        ) : null}

        <View style={st.usebox}>
          <View style={st.ul}>
            <Text size="xs" weight="semibold" color="textTertiary">
              {t('ref.purposeL')}
            </Text>
            <Pressable testID="ref-detail-purpose" hitSlop={8} onPress={() => menu.editPurpose(r)}>
              <Text size="xs" weight="medium" color="info">
                {t('ref.edit')}
              </Text>
            </Pressable>
          </View>
          <Text size="md" color={r.purpose ? 'text' : 'textTertiary'} style={{ marginTop: 3 }}>
            {r.purpose ? noDots(r.purpose) : t('ref.noPurpose')}
            {r.purposeAuto ? <Text size="xs" color="ai">{`  ${t('ref.auto')}`}</Text> : null}
          </Text>
        </View>

        <LinkedNeeds r={r} projectId={projectId} onEdit={() => menu.editNeeds(r)} />


        {r.kind === 'link' && r.link ? (
          <>
            <SectionHead label={t('ref.address')} action={t('ref.open')} onAction={() => open(r)} />
            <View style={st.card}>
              <Text size="base" color="info" selectable>
                {r.link.url}
              </Text>
            </View>
          </>
        ) : null}

        {r.kind === 'repo' && r.readme ? (
          <>
            <SectionHead label={t('ref.readme')} />
            <View style={st.card}>
              <Text size="base" color="textSecondary" numberOfLines={8} style={{ lineHeight: 22 }}>
                {noDots(r.readme)}
              </Text>
            </View>
          </>
        ) : null}

        {r.kind === 'repo' && topTree.length > 0 ? (
          <>
            <SectionHead label={t('ref.tree')} />
            <View style={[st.card, { paddingVertical: 4, paddingHorizontal: 0 }]}>
              {topTree.map((e) => (
                <View key={e.name} style={st.tr}>
                  <Icon name={e.dir ? 'folder' : /\.(json|ts|tsx|js|py|sh|ya?ml|toml)$/i.test(e.name) ? 'file-code' : 'file-text'} size={15} />
                  <Text size="sm" mono style={{ flex: 1 }}>
                    {e.dir ? `${e.name}/` : e.name}
                  </Text>
                  {e.dir && sub(e.name) > 0 ? (
                    <Text size="xs" color="textTertiary">
                      {t('ref.items', { n: sub(e.name) })}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          </>
        ) : null}

      </ScrollView>
      {menu.ui}
    </View>
  );
}

function SectionHead({ label, action, onAction }: { label: string; action?: string; onAction?: () => void }) {
  return (
    <View style={st.fl2}>
      <Text size="sm" weight="semibold" color="textTertiary">
        {label}
      </Text>
      {action ? (
        <Pressable hitSlop={8} onPress={onAction} style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text size="sm" weight="medium" color="info">
            {action}
          </Text>
          <Icon name="chevron-right" size={14} color={colors.info} />
        </Pressable>
      ) : null}
    </View>
  );
}

export function LinkedNeeds({ r, projectId, onEdit }: { r: ReferenceDetail; projectId: Id; onEdit: () => void }) {
  const { live, t } = useApp();
  const go = useGo();
  const needs = r.needIds.map((id) => live.needs[id]).filter((n): n is NonNullable<typeof n> => !!n && n.projectId === projectId);
  return (
    <>
      <SectionHead label={t('ref.needsN', { n: needs.length })} action={t('ref.link')} onAction={onEdit} />
      {needs.length === 0 ? (
        <Text size="base" color="textTertiary" style={st.pad}>
          {t('ref.unlinked')}
        </Text>
      ) : (
        <View style={[st.card, { paddingVertical: 0, paddingHorizontal: 0 }]}>
          {needs.map((n, i) => {
            const tone = themeTone(ST_TONE[n.status]);
            return (
              <Pressable key={n.id} accessibilityRole="link" onPress={() => go({ view: 'board', projectId, needId: n.id })} style={[st.lkr, i > 0 && st.sep]}>
                <Text size="sm" mono color="textTertiary" style={{ width: 30 }}>
                  {n.code}
                </Text>
                <Text size="md" numberOfLines={1} style={{ flex: 1 }}>
                  {noDots(n.title)}
                </Text>
                <Text size="base" style={{ color: n.status === 'met' ? colors.success : tone === 'neutral' ? colors.textTertiary : tones[tone].fg }}>
                  {t(`st.${n.status}` as MessageKey)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  wide: { width: '100%', maxWidth: layout.content + space[8] * 2, alignSelf: 'center', paddingTop: space[6] },
  pad: { paddingHorizontal: space[5], marginTop: space[2] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: space[5], paddingTop: space[1] },
  repoLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space[3], paddingHorizontal: space[5] },
  branch: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.surface, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  cc: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 44, borderRadius: 12, backgroundColor: colors.text, marginHorizontal: space[4], marginTop: 14 },
  usebox: { marginHorizontal: space[4], marginTop: 14, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, backgroundColor: colors.sheet, borderWidth: 1, borderColor: colors.border },
  ul: { flexDirection: 'row', justifyContent: 'space-between' },
  fl2: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space[4], marginBottom: 6, marginHorizontal: space[5] },
  card: { marginHorizontal: space[4], paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, backgroundColor: colors.sheet, borderWidth: 1, borderColor: colors.border },
  lkr: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 9, paddingHorizontal: 12 },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  tr: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingHorizontal: 14 },
});
