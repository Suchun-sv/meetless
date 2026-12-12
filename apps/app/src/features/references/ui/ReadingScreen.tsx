import { useEffect, useMemo, useRef, useState } from 'react';
import { isPdf, OpenInWorkspaceButton } from '@/features/workbench/OpenInWorkspace';
import { Pressable, ScrollView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { noDots, type Id } from '@meetless/core';
import type { MessageKey } from '@meetless/i18n';
import { Icon as UiIcon, MenuSheet, Segmented, Text } from '@/components/ui';
import { useApp, useGo } from '@/state';
import { colors, layout, radius, space, useLayout } from '@/theme';
import { Icon } from '../../inputs/ui/icons';
import { digestOf, markSeen, type Digest, type ReadingDetail } from '../model/context';
import { metaParts } from '../model/view';
import { useOpenReference } from './actions';
import { whenText } from './ctxBits';
import { SeqLabel } from './bits';
import type { useReferenceMenu } from './ReferencesScreen';
import { LinkedNeeds } from './ReferenceDetailScreen';

const FILE_WORD: [RegExp, string][] = [
  [/\.pdf$/i, 'PDF'],
  [/\.docx$/i, 'Word'],
  [/\.(md|markdown)$/i, 'Markdown'],
  [/\.txt$/i, 'TXT'],
];

/** A need chip after a point or passage: 「→ N3」 in pale blue; opens the need. */
function NeedArrow({ projectId, needId }: { projectId: Id; needId: Id }) {
  const { live } = useApp();
  const go = useGo();
  const n = live.needs[needId];
  if (!n || n.projectId !== projectId) return null;
  return (
    <Pressable hitSlop={6} accessibilityRole="link" onPress={() => go({ view: 'board', projectId, needId })} style={st.arrow}>
      <Text size="sm" mono weight="semibold" color="info" tight>
        {`→ ${n.code}`}
      </Text>
    </Pressable>
  );
}

/**
 * Reading a context document (context-v1 C2/C3, direction 1): [n] and title, who keeps the 整理版
 * and which version, a 整理版 / 原件 switch, 3-5 AI key points with 「→ N」, a table of contents,
 * then the body in large type with need-related passages in pale blue. Scrolling collapses the
 * header to one bar (title, current section, progress). Ends with the linked needs and 对照原件.
 */
export function ReadingScreen({ r, projectId, menu }: { r: ReadingDetail; projectId: Id; menu: ReturnType<typeof useReferenceMenu> }) {
  const { t, fmtDay, today, api, live } = useApp();
  const { phone } = useLayout();
  const open = useOpenReference();
  const needIds = useMemo(() => r.needIds.filter((id) => live.needs[id]), [r.needIds, live.needs]);
  const digest: Digest | undefined = useMemo(() => digestOf(r, needIds), [r, needIds]);
  const [mode, setMode] = useState<'digest' | 'original'>(digest ? 'digest' : 'original');
  const [y, setY] = useState(0);
  const [size, setSize] = useState({ content: 1, view: 1 });
  const [tocOpen, setTocOpen] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const ys = useRef<Record<string, number>>({});
  const bodyY = useRef(0);
  const headH = useRef(140);
  useEffect(() => markSeen(api, projectId, r.id), [api, projectId, r.id]);

  const word = r.doc ? (FILE_WORD.find(([re]) => re.test(r.doc!.fileName))?.[1] ?? '') : '';
  const jump = (anchor?: string) => {
    const at = anchor ? ys.current[anchor] : undefined;
    if (at != null) scroll.current?.scrollTo({ y: Math.max(0, bodyY.current + at - 70), animated: true });
  };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const n = e.nativeEvent;
    setY(n.contentOffset.y);
    setSize({ content: n.contentSize.height, view: n.layoutMeasurement.height });
  };
  const collapsed = y > headH.current;
  const progress = Math.min(1, Math.max(0, y / Math.max(1, size.content - size.view)));
  const current = digest?.blocks.filter((b) => b.kind === 'h' && ys.current[b.id] != null && bodyY.current + ys.current[b.id]! <= y + 90).pop()?.text ?? '';

  return (
    <View style={st.root} testID="page-reading">
      <ScrollView ref={scroll} onScroll={onScroll} scrollEventThrottle={32} contentContainerStyle={[{ paddingBottom: space[8] }, !phone && st.wide]}>
        <View onLayout={(e) => (headH.current = e.nativeEvent.layout.height)}>
          <View style={st.head}>
            <SeqLabel seq={r.seq} big />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text weight="semibold" tight style={st.title}>
                {noDots(r.title)}
              </Text>
              {digest && mode === 'digest' ? (
                <Text size="sm" color="textTertiary" style={{ marginTop: 3 }}>
                  {[digest.by ? t('ctx.keptBy' as MessageKey, { who: digest.by.name }) : t('ctx.digest' as MessageKey), whenText(t, fmtDay, digest.at, today), digest.v ? `v${digest.v}` : null].filter(Boolean).join('\u3000')}
                </Text>
              ) : (
                <Text size="sm" color="textTertiary" style={{ marginTop: 3 }}>
                  {metaParts(r, t as never, fmtDay).join('　')}
                </Text>
              )}
            </View>
            {r.doc && isPdf(r.doc.fileName, r.doc.mediaType) ? <OpenInWorkspaceButton projectId={r.projectId} hash={r.doc.blobHash} name={r.doc.fileName} /> : null}
          </View>
          {digest ? (
            <View style={st.switch}>
              <Segmented
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'digest', label: t('ctx.digest' as MessageKey) },
                  { value: 'original', label: `${t('ctx.original' as MessageKey)} ${word}`.trim() },
                ]}
              />
            </View>
          ) : null}
        </View>

        {mode === 'digest' && digest ? (
          <>
            {digest.points.length > 0 ? (
              <View style={st.points} testID="ctx-points">
                <View style={st.pointsHead}>
                  <UiIcon name="sparkle" size={16} color="ai" />
                  <Text size="base" weight="semibold" color="ai">
                    {t('ctx.points' as MessageKey)}
                  </Text>
                </View>
                {digest.points.map((p, i) => (
                  <Pressable key={i} onPress={() => jump(p.anchor)} style={st.point}>
                    <Text size="base" weight="semibold" color="ai" style={{ width: 22 }}>
                      {String(i + 1)}
                    </Text>
                    <Text size="md" style={{ flex: 1, lineHeight: 25 }}>
                      {noDots(p.text)}
                    </Text>
                    {p.needId ? <NeedArrow projectId={projectId} needId={p.needId} /> : null}
                  </Pressable>
                ))}
              </View>
            ) : null}
            {digest.toc.length > 0 ? (
              <View style={st.toc}>
                <Text size="sm" weight="semibold" color="textTertiary" style={{ marginBottom: 4 }}>
                  {t('ctx.toc' as MessageKey)}
                </Text>
                {digest.toc.map((c, i) => (
                  <Pressable key={c.anchor} testID="ctx-toc" onPress={() => jump(c.anchor)} style={[st.tocRow, i > 0 && st.sep]}>
                    <Text size="md" color={current === c.title ? 'info' : 'text'} weight={current === c.title ? 'semibold' : 'regular'} style={{ flex: 1 }}>
                      {noDots(c.title)}
                    </Text>
                    {c.note ? (
                      <Text size="sm" color="textTertiary">
                        {c.note}
                      </Text>
                    ) : null}
                  </Pressable>
                ))}
              </View>
            ) : null}
            <View style={st.body} onLayout={(e) => (bodyY.current = e.nativeEvent.layout.y)}>
              {digest.blocks.map((b) => (
                <View key={b.id} onLayout={(e) => (ys.current[b.id] = e.nativeEvent.layout.y)} style={b.kind === 'h' ? st.h : st.p}>
                  {b.kind === 'h' ? (
                    <Text weight="semibold" style={st.hText}>
                      {noDots(b.text)}
                    </Text>
                  ) : (
                    <Text style={[st.pText, b.needIds?.length ? st.mark : null]}>
                      {noDots(b.text)}
                      {b.needIds?.map((id) => (
                        <Text key={id}>{'  '}</Text>
                      ))}
                    </Text>
                  )}
                  {b.needIds?.length ? (
                    <View style={{ flexDirection: 'row', gap: 6, marginTop: 4 }}>
                      {b.needIds.map((id) => (
                        <NeedArrow key={id} projectId={projectId} needId={id} />
                      ))}
                    </View>
                  ) : null}
                </View>
              ))}
            </View>
          </>
        ) : (
          <View style={st.body}>
            {r.text ? (
              <Text style={st.pText} selectable>
                {r.text}
              </Text>
            ) : (
              <Text color="textTertiary">{t('ref.noPreview')}</Text>
            )}
            <Pressable onPress={() => open(r)} style={{ marginTop: space[3] }}>
              <Text size="base" color="info">
                {`${t('ctx.openOriginal' as MessageKey)} ›`}
              </Text>
            </Pressable>
          </View>
        )}

        <LinkedNeeds r={r} projectId={projectId} onEdit={() => menu.editNeeds(r)} />
        {digest && mode === 'digest' ? (
          <Text size="sm" color="textTertiary" style={st.foot}>
            {digest.source?.pages ? t('ctx.fromPages' as MessageKey, { a: digest.source.pages[0], b: digest.source.pages[1] }) : t('ctx.fromOriginal' as MessageKey)}
            <Text size="sm" color="info" onPress={() => (setMode('original'), scroll.current?.scrollTo({ y: 0 }))}>
              {t('ctx.compare' as MessageKey)}
            </Text>
          </Text>
        ) : null}
      </ScrollView>

      {collapsed ? (
        <View style={st.bar} testID="ctx-bar">
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text size="base" weight="semibold" numberOfLines={1}>
              {`${r.seq != null ? `[${r.seq}] ` : ''}${noDots(r.title)}`}
            </Text>
            {current ? (
              <Text size="xs" color="textTertiary" numberOfLines={1}>
                {noDots(current)}
              </Text>
            ) : null}
          </View>
          {digest && digest.toc.length > 0 && mode === 'digest' ? (
            <Pressable testID="ctx-bar-toc" accessibilityRole="button" accessibilityLabel={t('ctx.toc' as MessageKey)} hitSlop={8} onPress={() => setTocOpen(true)} style={{ padding: 4 }}>
              <Icon name="list" size={20} color={colors.text} />
            </Pressable>
          ) : null}
          <View style={[st.progress, { width: `${Math.round(progress * 100)}%` }]} />
        </View>
      ) : null}
      <MenuSheet open={tocOpen} onClose={() => setTocOpen(false)} title={t('ctx.toc' as MessageKey)} items={(digest?.toc ?? []).map((c) => ({ label: c.title, onPress: () => (setTocOpen(false), jump(c.anchor)) }))} />
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  wide: { width: '100%', maxWidth: layout.content + space[8] * 2, alignSelf: 'center', paddingTop: space[6] },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: space[5], paddingTop: space[1] },
  title: { fontSize: 23, lineHeight: 29 },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  switch: { paddingHorizontal: space[5], marginTop: space[3] },
  points: { marginHorizontal: space[4], marginTop: space[4], padding: space[4], borderRadius: 14, borderWidth: 1, borderColor: colors.aiBg, backgroundColor: colors.sheet, gap: space[2] },
  pointsHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: space[2] },
  arrow: { backgroundColor: colors.infoBg, borderRadius: radius.md, paddingHorizontal: 8, paddingVertical: 3, alignSelf: 'flex-start' },
  toc: { marginHorizontal: space[5], marginTop: space[4] },
  tocRow: { flexDirection: 'row', alignItems: 'center', gap: space[2], paddingVertical: 8 },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  body: { paddingHorizontal: space[5], marginTop: space[4] },
  h: { marginTop: space[5], marginBottom: space[2] },
  hText: { fontSize: 21, lineHeight: 28 },
  p: { marginBottom: space[3] },
  pText: { fontSize: 17, lineHeight: 30 },
  mark: { backgroundColor: colors.infoBg },
  foot: { paddingHorizontal: space[5], marginTop: space[3] },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: space[2], paddingHorizontal: space[4], paddingVertical: 8, backgroundColor: colors.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
  progress: { position: 'absolute', left: 0, bottom: 0, height: 2, backgroundColor: colors.info },
});
