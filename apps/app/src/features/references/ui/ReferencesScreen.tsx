import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { noDots, type Id } from '@meetless/core';
import { Button, MenuSheet, Text } from '@/components/ui';
import { useHeaderActions } from '@/shell/chrome';
import { useApp, useGo, useProjectId } from '@/state';
import { colors, layout, space, useLayout } from '@/theme';
import { Icon } from '../../inputs/ui/icons';
import { REFERENCES_MODE, referencesChanged, useReferences, useReferencesClient } from '../model/client';
import type { DeletedReference, Reference } from '../model/types';
import { bySeq, DOC_NAME, metaParts, needCodes } from '../model/view';
import { DropAddSheet } from './DropAddSheet';
import { holdWebFile, type PickedFile } from '../../inputs/ui/files';
import { useFileDrop, type Dropped } from './drop';
import { asRefError, refErrorText, useOpenReference } from './actions';
import { NeedCode, ReadOnlyBadge, SeqLabel } from './bits';
import { badgeOf, useBrief, type Badge } from '../model/context';
import { BriefCard } from './BriefCard';
import { BadgeTag } from './ctxBits';
import { AddReferenceSheet, LinkNeedsRefSheet, PurposeSheet } from './RefSheets';

/** The ⋯ menu and its two edit sheets, shared by the list and the detail page. */
export function useReferenceMenu(projectId: Id, onRemoved?: () => void, extra?: (r: Reference) => { label: string; testID?: string; onPress: () => void }[]) {
  const { t, errorText, notify } = useApp();
  const client = useReferencesClient();
  const open = useOpenReference();
  const [menu, setMenu] = useState<Reference | null>(null);
  const [editing, setEditing] = useState<{ ref: Reference; what: 'purpose' | 'needs' } | null>(null);
  const remove = async (r: Reference) => {
    try {
      await client.remove(projectId, r.id);
      referencesChanged();
      notify('info', t('ref.removed'));
      onRemoved?.();
    } catch (e) {
      const re = asRefError(e);
      notify('error', refErrorText(t as never, errorText, re.code, re.field, re.detail));
    }
  };
  const ui = (
    <>
      <MenuSheet
        open={menu !== null}
        onClose={() => setMenu(null)}
        title={menu ? `${menu.seq != null ? `[${menu.seq}] ` : ''}${noDots(menu.title)}` : undefined}
        items={
          menu
            ? [
                ...(extra ? extra(menu).map((x) => ({ ...x, onPress: () => (setMenu(null), x.onPress()) })) : []),
                { label: t('ref.open'), testID: 'ref-m-open', onPress: () => (setMenu(null), open(menu)) },
                { label: t('ref.editPurpose'), testID: 'ref-m-purpose', onPress: () => (setMenu(null), setEditing({ ref: menu, what: 'purpose' })) },
                { label: t('ref.link'), testID: 'ref-m-needs', onPress: () => (setMenu(null), setEditing({ ref: menu, what: 'needs' })) },
                { label: t('ref.remove'), testID: 'ref-m-remove', tone: 'danger', separatorBefore: true, onPress: () => (setMenu(null), void remove(menu)) },
              ]
            : []
        }
      />
      {editing?.what === 'purpose' ? <PurposeSheet reference={editing.ref} onClose={() => setEditing(null)} /> : null}
      {editing?.what === 'needs' ? <LinkNeedsRefSheet reference={editing.ref} onClose={() => setEditing(null)} /> : null}
    </>
  );
  return { openMenu: setMenu, editPurpose: (r: Reference) => setEditing({ ref: r, what: 'purpose' }), editNeeds: (r: Reference) => setEditing({ ref: r, what: 'needs' }), ui };
}

/**
 * 项目 › 参考 (references-v1 R2, numbered citations): one row per reference in [n] order, with the
 * title, kind, source and date, the purpose, 「关联 N2 N3」 and a ⋯ (打开 / 编辑用途 / 关联需求 / 移除).
 * Tapping a row opens its detail. ＋ adds a file, link or repo; 最近删除 at the bottom.
 */
export function ReferencesScreen() {
  const { t, errorText } = useApp();
  const projectId = useProjectId();
  const go = useGo();
  const { phone } = useLayout();
  const { data, error } = useReferences(projectId);
  const [adding, setAdding] = useState(false);
  const menu = useReferenceMenu(projectId);
  useHeaderActions(phone ? [{ icon: 'plus', label: t('ref.add'), testID: 'ref-add', onPress: () => setAdding(true) }] : []);

  const refs = bySeq(data?.references ?? []);
  const brief = useBrief(projectId);

  // Web and desktop: drop files anywhere on the page to add them (one sheet for the whole drop).
  const { notify } = useApp();
  const root = useRef<View>(null);
  const [dropped, setDropped] = useState<PickedFile[] | null>(null);
  const onDrop = useCallback(
    ({ files, folders }: Dropped) => {
      const ok = files.filter((f) => DOC_NAME.test(f.name) && f.size > 0);
      const skipped = files.length - ok.length + folders;
      if (skipped > 0) notify('error', t('ref.drop.skip', { n: skipped }));
      // Read every file now, before the sheet opens: the File handle may go stale while it is open.
      if (ok.length > 0) void Promise.all(ok.map((f) => holdWebFile(f, f.name))).then(setDropped);
    },
    [notify, t],
  );
  const drag = useFileDrop(root, onDrop, REFERENCES_MODE !== 'off');

  return (
    <View ref={root} style={{ flex: 1, backgroundColor: colors.bg }} testID="page-references">
      <ScrollView contentContainerStyle={[st.body, !phone && st.wide]}>
        {!phone ? (
          <View style={st.head}>
            <Text size="xl" weight="semibold" tight style={{ flex: 1 }}>
              {t('nav.references')}
            </Text>
            <Button testID="ref-add" label={t('ref.add')} variant="primary" size="sm" onPress={() => setAdding(true)} />
          </View>
        ) : null}
        {REFERENCES_MODE === 'off' ? <Text color="textSecondary" style={st.pad}>{t('ref.notLive')}</Text> : null}
        {error ? (
          <Text color="danger" style={st.pad}>
            {errorText(error)}
          </Text>
        ) : null}
        {brief.brief ? <BriefCard projectId={projectId} brief={brief.brief} refs={refs} /> : null}
        {refs.length > 0 ? (
          <View style={st.secH}>
            <Text size="base" weight="semibold" color="textSecondary">
              {`${t('nav.references')}  `}
              <Text size="base" color="textTertiary">
                {t('ctx.count', { n: refs.length })}
              </Text>
            </Text>
            <Text size="xs" color="textTertiary" numberOfLines={1} style={{ flexShrink: 1, textAlign: 'right' }}>
              {t('ctx.rw')}
            </Text>
          </View>
        ) : null}
        {data && refs.length === 0 && REFERENCES_MODE !== 'off' ? (
          <View style={[st.pad, { gap: space[3], alignItems: 'flex-start', paddingTop: space[4] }]}>
            <Text color="textSecondary">{t('ref.empty')}</Text>
            <Button label={t('ref.add')} onPress={() => setAdding(true)} />
          </View>
        ) : null}
        <View style={{ marginTop: 6 }}>
          {refs.map((r, i) => (
            <RefRow key={r.id} r={r} badge={badgeOf(r, i)} projectId={projectId} onOpen={() => go({ view: 'references', projectId, focusId: r.id })} onMore={() => menu.openMenu(r)} />
          ))}
        </View>
        <DeletedSection projectId={projectId} />
        {REFERENCES_MODE === 'mock' ? (
          <Text size="xs" color="textTertiary" style={[st.pad, { marginTop: space[4] }]}>
            {t('ref.mock')}
          </Text>
        ) : null}
      </ScrollView>
      {drag ? (
        <View pointerEvents="none" style={st.drop} testID="ref-drop-overlay">
          <Icon name="file-text" size={28} color={colors.info} />
          <Text size="lg" weight="semibold" color="info">
            {t('ref.drop.hint')}
          </Text>
          <Text size="sm" color="info">
            {t('ref.f.fileTypes')}
          </Text>
        </View>
      ) : null}
      {dropped ? <DropAddSheet projectId={projectId} files={dropped} onClose={() => setDropped(null)} /> : null}
      <AddReferenceSheet open={adding} projectId={projectId} onClose={() => setAdding(false)} />
      {menu.ui}
    </View>
  );
}

function RefRow({ r, badge, projectId, onOpen, onMore }: { r: Reference; badge?: Badge; projectId: Id; onOpen: () => void; onMore: () => void }) {
  const { live, t, fmtDay } = useApp();
  const codes = needCodes(live, projectId, r);
  const state = r.repo?.state;
  return (
    <Pressable testID="ref-row" accessibilityRole="button" onPress={onOpen} onLongPress={onMore} style={({ pressed }) => [st.row, pressed && { backgroundColor: colors.hover }]}>
      <SeqLabel seq={r.seq} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text size="md" weight="semibold" tight numberOfLines={1} style={{ flexShrink: 1 }}>
            {noDots(r.title)}
          </Text>
          {r.kind === 'repo' ? <ReadOnlyBadge /> : null}
        </View>
        <Text size="xs" color="textTertiary" numberOfLines={1} style={{ marginTop: 2, columnGap: 12 }}>
          {metaParts(r, t as never, fmtDay).map(noDots).join('　')}
          {state === 'cloning' ? <Text size="xs" color="info">{`　${t('ref.cloning')}`}</Text> : null}
          {state === 'failed' ? <Text size="xs" color="danger">{`　${t('ref.failed')}`}</Text> : null}
        </Text>
        {r.purpose ? (
          <Text size="base" style={{ marginTop: 4 }} numberOfLines={3}>
            {noDots(r.purpose)}
            {r.purposeAuto ? <Text size="xs" color="ai">{`  ${t('ref.auto')}`}</Text> : null}
          </Text>
        ) : (
          <Text size="base" color="textTertiary" style={{ marginTop: 4 }}>
            {t('ref.noPurpose')}
          </Text>
        )}
        {codes.length === 0 && !badge ? (
          <Text size="xs" color="textTertiary" style={{ marginTop: 6 }}>
            {t('ref.unlinked')}
          </Text>
        ) : (
          <View style={st.links}>
            {badge ? <BadgeTag badge={badge} /> : null}
            {codes.length > 0 && !badge ? (
              <Text size="xs" color="textTertiary">
                {t('ref.linked')}
              </Text>
            ) : null}
            {codes.map((c) => (
              <NeedCode key={c.id} projectId={projectId} id={c.id} code={c.code} />
            ))}
          </View>
        )}
      </View>
      <Pressable testID="ref-more" accessibilityRole="button" accessibilityLabel={t('ref.more')} hitSlop={8} onPress={onMore} style={st.more}>
        <Icon name="ellipsis" size={20} color={colors.textSecondary} />
      </Pressable>
    </Pressable>
  );
}

/** 最近删除 N, folded; restore keeps the reference's number. */
function DeletedSection({ projectId }: { projectId: Id }) {
  const { t, fmtDay, notify, errorText } = useApp();
  const client = useReferencesClient();
  const [items, setItems] = useState<DeletedReference[]>([]);
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const { data } = useReferences(projectId);
  useEffect(() => {
    let alive = true;
    void client.deleted(projectId).then((d) => alive && setItems(d)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, projectId, tick, data]);
  if (items.length === 0) return null;
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      referencesChanged();
      setTick((x) => x + 1);
    } catch (e) {
      const re = asRefError(e);
      notify('error', refErrorText(t as never, errorText, re.code, re.field, re.detail));
    }
  };
  return (
    <View style={{ marginTop: space[6] }}>
      <Pressable testID="ref-deleted" accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((x) => !x)} style={[st.pad, st.delHead]}>
        <Text size="base" color="textSecondary" style={{ flex: 1 }}>
          {t('ref.deleted', { n: items.length })}
        </Text>
        <View style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}>
          <Icon name="chevron-right" size={17} />
        </View>
      </Pressable>
      {open
        ? items.map((r) => (
            <View key={r.id} style={[st.pad, st.delRow]} testID="ref-deleted-row">
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text size="base" numberOfLines={1}>
                  {`${r.seq != null ? `[${r.seq}] ` : ''}${noDots(r.title)}`}
                </Text>
                <Text size="xs" color="textTertiary">
                  {t('ref.purgeAt', { d: fmtDay(r.purgeAt.slice(0, 10)) })}
                </Text>
              </View>
              <Button testID="ref-restore" label={t('ref.restore')} size="sm" onPress={() => void act(() => client.restore(projectId, r.id))} />
              <Button label={t('ref.purge')} size="sm" variant="ghost" onPress={() => void act(() => client.purge(projectId, r.id))} />
            </View>
          ))
        : null}
    </View>
  );
}

const st = StyleSheet.create({
  body: { paddingBottom: space[6] },
  wide: { width: '100%', maxWidth: layout.content + space[8] * 2, alignSelf: 'center', paddingTop: space[6] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[3], paddingHorizontal: space[5] },
  pad: { paddingHorizontal: space[5] },
  info: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: space[5], paddingTop: 10, paddingBottom: 2 },
  secH: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space[3], paddingHorizontal: space[5], paddingTop: space[5] },
  row: { flexDirection: 'row', alignItems: 'flex-start', columnGap: 6, paddingVertical: space[3], paddingLeft: space[4], paddingRight: space[2], borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
  links: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5, marginTop: 6 },
  more: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  delHead: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  delRow: { flexDirection: 'row', alignItems: 'center', gap: space[2], paddingVertical: space[2] },
  drop: { position: 'absolute', top: space[3], left: space[3], right: space[3], bottom: space[3], borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.info, backgroundColor: colors.infoBg, alignItems: 'center', justifyContent: 'center', gap: space[2], opacity: 0.96 },
});
