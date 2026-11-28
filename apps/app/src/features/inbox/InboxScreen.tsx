import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ClipboardOffer, Text } from '@/components/ui';
import { AvatarMenu } from '@/features/home/ui/mine/AvatarMenu';
import { useHideTabBar } from '@/shell/chrome';
import { routePath, useApp } from '@/state';
import { colors, fontFor, hasCjk, radius, space, tones, useLayout } from '@/theme';
import { Icon, type IconName } from '../chat/ui/icons';
import { useInboxInput } from './input/useInboxInput';
import { getMaterial, listTrash, rerouteMaterial, undoMaterial, type ApiFn, type InboxCard, type InboxMaterial } from './model/api';
import { clearDoneToast, useDoneToast } from './model/toast';
import { useInbox } from './model/useInbox';
import { inboxChanged, onInboxChanged } from './model/watch';
import { InboxDoneBar } from './ui/DoneBar';
import { DoneRow, PendingRow, RowSep } from './ui/InboxRow';
import { ActionMenu, closeOpenRow, ConfirmDialog, RED, SwipeRow } from './delete/parts';
import { RemoveSheet } from './delete/RemoveSheet';
import { useDeleteActions } from './delete/useDeleteActions';
import { DueSheet } from '../needs/ui/DueSheet';
import { isReference, placeable, usePlace } from './place/usePlace';
import { ProjectPicker } from './review/ProjectPicker';
import { reviewOf } from './review/types';

/** An icon button in the input row (文件, 拍照, 相册): 34 square. */
function Tool({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} style={({ pressed }: { pressed: boolean }) => [styles.tool, pressed && styles.toolOn]} testID={testID}>
      <Icon name={icon} size={19} color={colors.textSecondary} />
    </Pressable>
  );
}

/**
 * B5: the black bar after a commit. 「3 条放进 课程助教，改了 1 个截止」 with 撤销 (rolls the whole
 * material back to 待你确认) and 去看看 (the project's 需求, or the first of several). About 6 s.
 */
function DoneToast({ onUndone }: { onUndone: () => void }) {
  const { t, api, notify, errorText } = useApp();
  const router = useRouter();
  const toast = useDoneToast();
  useEffect(() => {
    if (!toast) return;
    // Longer when there's the 「没有截止」 line to read and act on.
    const id = setTimeout(clearDoneToast, toast.undated ? 12000 : 6000);
    return () => clearTimeout(id);
  }, [toast]);
  if (!toast) return null;
  const undo = async () => {
    clearDoneToast();
    try {
      await undoMaterial(api as unknown as ApiFn, toast.materialId);
      notify('info', t('inb.undone'));
    } catch (e) {
      notify('error', errorText((e as { code?: string }).code ?? 'ERROR'));
    }
    onUndone();
  };
  const look = () => {
    clearDoneToast();
    const pid = toast.projectIds[0];
    if (toast.lookHref) router.push(toast.lookHref as Href);
    else if (pid) router.push(routePath({ view: 'board', projectId: pid }) as Href);
  };
  if (toast.action) {
    const act = toast.action;
    return (
      <View style={styles.toast} testID="inbox-toast">
        <Icon name="checkCircle" size={20} color={colors.successBg} />
        <Text size="md" color="textInverse" style={styles.grow} numberOfLines={2}>
          {toast.text}
        </Text>
        <Pressable
          onPress={() => {
            clearDoneToast();
            void Promise.resolve(act.run()).then(onUndone);
          }}
          hitSlop={8}
          testID="toast-action"
        >
          <Text size="md" weight="semibold" color="textInverse">
            {act.label}
          </Text>
        </Pressable>
      </View>
    );
  }
  if (!toast.materialId || toast.projectIds.length === 0) {
    return (
      <View style={styles.toast} testID="inbox-toast">
        <Icon name="checkCircle" size={20} color={colors.successBg} />
        <Text size="md" color="textInverse" style={styles.grow} numberOfLines={2}>
          {toast.text}
        </Text>
      </View>
    );
  }
  const undated = toast.undated;
  const setDue = () => {
    clearDoneToast();
    if (undated?.projectId) router.push(routePath({ view: 'rounds', projectId: undated.projectId }) as Href);
  };
  return (
    <View style={[styles.toast, styles.toastCol]} testID="inbox-toast">
      <View style={styles.toastRow}>
        <Icon name="checkCircle" size={20} color={colors.successBg} />
        <Text size="md" color="textInverse" style={styles.grow} numberOfLines={2}>
          {toast.text}
        </Text>
        <Pressable onPress={() => void undo()} hitSlop={8} testID="toast-undo">
          <Text size="md" style={styles.toastUndo}>
            {t('inb.undo')}
          </Text>
        </Pressable>
        <Pressable onPress={look} hitSlop={8} testID="toast-look">
          <Text size="md" weight="semibold" color="textInverse">
            {t('inb.look')}
          </Text>
        </Pressable>
      </View>
      {undated && (
        <View style={styles.undated} testID="toast-undated">
          <Text size="sm" color="warning" style={styles.grow}>
            {t('inb.undated', { n: undated.n })}
          </Text>
          <Pressable onPress={setDue} hitSlop={8} testID="toast-set-due">
            <Text size="sm" weight="semibold" color="warning">
              {t('inb.setDue')}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/**
 * B1 「需求」 as V4 (inline suggestions, one-tap 放进): a one-line input that opens when tapped (文件,
 * 拍照 and 相册 go straight to their pickers), 「N 份待确认，全部放进 M 份」, the 待你确认 list (two
 * lines each, 放进 or 去处理, ⋯), and 最近收进来 folded to one line each with the result. 编辑: check
 * circles, 全选, and a bottom bar (清空已处理, 删除 N 份) in place of the tab bar.
 */
export function InboxScreen() {
  const { t, api } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { phone } = useLayout();
  const { list, local, refresh } = useInbox();
  const input = useInboxInput();
  const [text, setText] = useState('');
  const [open_, setOpen] = useState(false);
  const [drag, setDrag] = useState(false);
  const field = useRef<TextInput | null>(null);
  const page = useRef<View | null>(null);
  const [edit, setEdit] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<InboxCard | null>(null);
  const [moving, setMoving] = useState<{ card: InboxCard; m: InboxMaterial } | null>(null);
  const [trashN, setTrashN] = useState(0);
  const call = api as unknown as ApiFn;
  useHideTabBar(edit);
  useEffect(() => {
    const load = () => void listTrash(call).then((r) => setTrashN(r.items.length)).catch(() => undefined);
    load();
    return onInboxChanged(load);
  }, [call]);

  // Web and desktop: the whole page takes dropped files, one material each.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = page.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    let depth = 0;
    const has = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth++;
      setDrag(true);
    };
    const over = (e: DragEvent) => has(e) && e.preventDefault();
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDrag(false);
    };
    const drop = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      depth = 0;
      setDrag(false);
      void input.dropFiles(Array.from(e.dataTransfer?.files ?? []));
    };
    el.addEventListener('dragenter', enter);
    el.addEventListener('dragover', over);
    el.addEventListener('dragleave', leave);
    el.addEventListener('drop', drop);
    return () => {
      el.removeEventListener('dragenter', enter);
      el.removeEventListener('dragover', over);
      el.removeEventListener('dragleave', leave);
      el.removeEventListener('drop', drop);
    };
  }, [input]);

  const expanded = open_ || drag || text.length > 0;
  const send = () => {
    const v = text;
    if (!v.trim()) return;
    setText('');
    setOpen(false);
    void input.sendText(v);
  };
  const open = (c: InboxCard) => {
    // Before the server has an inbox the cards are the projects' own pending items: open its 待确认.
    if (local) {
      const pid = c.projectIds[0];
      if (pid) router.push(routePath({ view: 'confirm', projectId: pid }) as Href);
      return;
    }
    router.push(`/inbox/${encodeURIComponent(c.id)}` as Href);
  };
  /** 去处理: B4 for duplicates and conflicts, B7 when it needs a new project, B3 for a reference. */
  const fix = (c: InboxCard) => {
    // A reference opens on its own page (A2's B3 reference variant), not the item list.
    if (local || isReference(c)) return open(c);
    router.push(`/inbox/${encodeURIComponent(c.id)}${c.projectIds.length ? '?step=items' : ''}` as Href);
  };
  const look = (c: InboxCard) => {
    const pid = c.committed?.projectIds?.[0] ?? c.projectIds[0];
    if (pid) router.push(routePath({ view: 'board', projectId: pid }) as Href);
  };
  const placer = usePlace(open);
  const move = (c: InboxCard) =>
    void getMaterial(call, c.id)
      .then((m) => setMoving({ card: c, m }))
      .catch(() => open(c));
  const del = useDeleteActions(open, look, placer.place, move);
  const toggle = (c: InboxCard) =>
    setSel((cur) => {
      const n = new Set(cur);
      if (n.has(c.id)) n.delete(c.id);
      else n.add(c.id);
      return n;
    });
  const leaveEdit = () => {
    setEdit(false);
    setSel(new Set());
  };

  const pending = list?.pending ?? [];
  const recent = list?.recent ?? [];
  const empty = list !== null && pending.length === 0 && recent.length === 0;
  const can = text.trim().length > 0 && !input.busy;
  const ph = t('v4.ph');
  const all = [...pending, ...recent];
  const chosen = all.filter((c) => sel.has(c.id));
  const allOn = all.length > 0 && chosen.length === all.length;
  const processed = recent.filter((c) => c.status === 'committed' || c.status === 'empty' || c.status === 'failed').length;
  const ready = pending.filter(placeable);
  const bleed = phone ? -space[4] : 0;

  const menuOf = (c: InboxCard) => () => {
    closeOpenRow();
    setMenuFor(c);
  };
  const pendingRow = (c: InboxCard) =>
    edit ? (
      <PendingRow key={c.id} c={c} edit selected={sel.has(c.id)} onPress={() => toggle(c)} onMore={() => undefined} />
    ) : (
      <SwipeRow key={c.id} actions={del.swipeActions(c)}>
        <PendingRow
          c={c}
          onPress={() => {
            if (!closeOpenRow()) open(c);
          }}
          onLongPress={() => {
            if (!closeOpenRow()) setMenuFor(c);
          }}
          onMore={menuOf(c)}
          busy={placer.busy.has(c.id)}
          {...(placeable(c) ? { onPlace: () => void placer.place([c]) } : c.status === 'ready' ? { onFix: () => fix(c) } : {})}
        />
      </SwipeRow>
    );
  const doneRow = (c: InboxCard) =>
    edit ? (
      <DoneRow key={c.id} c={c} edit selected={sel.has(c.id)} onPress={() => toggle(c)} onMore={() => undefined} />
    ) : (
      <SwipeRow key={c.id} actions={del.swipeActions(c)}>
        <DoneRow
          c={c}
          onPress={() => {
            if (closeOpenRow() || c.status === 'analyzing') return;
            open(c);
          }}
          onLongPress={() => {
            if (!closeOpenRow()) setMenuFor(c);
          }}
          onMore={menuOf(c)}
        />
      </SwipeRow>
    );
  const sepd = (cs: InboxCard[], row: (c: InboxCard) => React.ReactNode) =>
    cs.map((c, i) => (
      <View key={c.id}>
        {i > 0 && <RowSep />}
        {row(c)}
      </View>
    ));

  return (
    <View ref={page} style={styles.root}>
      <ScrollView contentContainerStyle={[styles.content, { paddingHorizontal: phone ? space[4] : space[8] }]} keyboardShouldPersistTaps="handled" testID="inbox">
        <View style={styles.column}>
          {edit ? (
            <View style={styles.nav}>
              <Pressable onPress={() => setSel(allOn ? new Set() : new Set(all.map((c) => c.id)))} hitSlop={8} testID="edit-all">
                <Text size="md" color="info">
                  {allOn ? t('v4.selectNone') : t('del.selectAll')}
                </Text>
              </Pressable>
              <Pressable onPress={leaveEdit} hitSlop={8} testID="edit-done">
                <Text size="md" weight="semibold" color="info">
                  {t('del.done')}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.nav}>
              {all.length > 0 ? (
                <Pressable onPress={() => setEdit(true)} hitSlop={8} testID="inbox-edit">
                  <Text size="md" color="info">
                    {t('del.edit')}
                  </Text>
                </Pressable>
              ) : (
                <View />
              )}
              <AvatarMenu />
            </View>
          )}
          <Text weight="semibold" style={styles.title}>
            {edit ? t('del.selected', { n: sel.size }) : t('inb.title')}
          </Text>

          {!edit &&
            (expanded ? (
              <View style={[styles.box, drag && styles.boxDrag]}>
                {drag ? (
                  <Text size="md" color="info" style={styles.dropText}>
                    {t('inb.drop')}
                  </Text>
                ) : (
                  <TextInput
                    ref={field}
                    testID="inbox-text"
                    value={text}
                    onChangeText={setText}
                    onBlur={() => !text.trim() && setOpen(false)}
                    autoFocus
                    placeholder={t('inb.ph')}
                    placeholderTextColor={colors.textTertiary}
                    multiline
                    style={[fontFor('regular', { cjk: hasCjk(text || ph) }), styles.input]}
                  />
                )}
                <View style={styles.tools}>
                  <Tool icon="clip" label={t('inb.file')} onPress={() => void input.pickFile()} testID="inbox-file" />
                  <Tool icon="camera" label={t('inb.camera')} onPress={() => void input.takePhoto()} testID="inbox-camera" />
                  <Tool icon="image" label={t('inb.album')} onPress={() => void input.pickImage()} testID="inbox-album" />
                  <View style={styles.grow} />
                  <Pressable accessibilityRole="button" accessibilityLabel={t('cm.send')} disabled={!can} onPress={send} style={[styles.send, can && styles.sendOn]} testID="inbox-send">
                    <Icon name="up" size={18} color={can ? colors.textInverse : colors.textTertiary} />
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.bar}>
                <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.barText} testID="inbox-open">
                  <Icon name="plus" size={18} color={colors.textTertiary} />
                  <Text size="md" color="textTertiary" numberOfLines={1}>
                    {ph}
                  </Text>
                </Pressable>
                <Tool icon="clip" label={t('inb.file')} onPress={() => void input.pickFile()} testID="inbox-file" />
                <Tool icon="camera" label={t('inb.camera')} onPress={() => void input.takePhoto()} testID="inbox-camera" />
                <Tool icon="image" label={t('inb.album')} onPress={() => void input.pickImage()} testID="inbox-album" />
              </View>
            ))}
          {!edit && expanded && <ClipboardOffer onPaste={(p) => (p.kind === 'text' ? setText((cur) => (cur ? `${cur}\n${p.text}` : p.text)) : void input.pasteImage(p.base64))} />}

          {!edit && !local && ready.length > 0 && (
            <View style={styles.hero} testID="inbox-hero">
              <View style={styles.grow}>
                <Text size="md" weight="semibold">
                  {t('v4.heroN', { n: pending.length })}
                </Text>
                <Text size="sm" color="textSecondary">
                  {t('v4.heroM', { m: ready.length })}
                </Text>
              </View>
              <Pressable accessibilityRole="button" disabled={placer.busy.size > 0} onPress={() => void placer.place(ready)} style={({ pressed }) => [styles.heroBtn, (pressed || placer.busy.size > 0) && styles.heroBtnOn]} testID="inbox-place-all">
                <Text size="md" weight="semibold" color="textInverse" tight>
                  {t('v4.placeAll', { m: ready.length })}
                </Text>
              </Pressable>
            </View>
          )}

          {empty && !edit && (
            <Text size="sm" color="textTertiary" style={styles.emptyHint}>
              {t('inb.emptyHint')}
            </Text>
          )}

          {pending.length > 0 && (
            <View style={styles.group}>
              <Text size="sm" weight="semibold" color="textSecondary" style={styles.groupHead}>
                {t('v4.pending', { n: pending.length })}
              </Text>
              <View style={[styles.list, { marginHorizontal: bleed }]}>{sepd(pending, pendingRow)}</View>
            </View>
          )}

          {recent.length > 0 && (
            <View style={styles.group}>
              <View style={[styles.groupRow, styles.groupHead]}>
                <Text size="sm" weight="semibold" color="textSecondary" style={styles.grow}>
                  {t('v4.recent')}
                </Text>
                {trashN > 0 && !edit && (
                  <Pressable onPress={() => router.push('/inbox/trash' as Href)} hitSlop={8} style={styles.trash} testID="inbox-trash-row">
                    <Icon name="trash" size={15} color={colors.info} />
                    <Text size="sm" color="info">
                      {t('v4.trash', { n: trashN })}
                    </Text>
                    <Icon name="right" size={15} color={colors.info} />
                  </Pressable>
                )}
              </View>
              <View style={{ marginHorizontal: bleed }}>{sepd(recent, doneRow)}</View>
              {(list?.older ?? 0) > 0 && (
                <Text size="sm" color="textTertiary" style={styles.older}>
                  {t('inb.older', { n: list!.older })}
                </Text>
              )}
            </View>
          )}
        </View>
      </ScrollView>
      {edit ? (
        <View style={[styles.editBar, { paddingBottom: Math.max(insets.bottom, space[3]) }]} testID="edit-bar">
          <Pressable disabled={processed === 0 || local} onPress={() => del.askClear(processed)} hitSlop={8} testID="inbox-clear">
            <Text size="md" color={processed === 0 || local ? 'textTertiary' : 'info'}>
              {t('del.clear')}
            </Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={chosen.length === 0} onPress={() => del.deleteSelected(chosen, leaveEdit)} style={[styles.delBtn, chosen.length === 0 && styles.delOff]} testID="edit-delete">
            <Icon name="trash" size={18} color={chosen.length ? colors.textInverse : colors.textTertiary} />
            <Text size="md" weight="semibold" style={{ color: chosen.length ? colors.textInverse : colors.textTertiary }}>
              {t('del.deleteN', { n: chosen.length })}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.bottom} pointerEvents="box-none">
          <InboxDoneBar />
        </View>
      )}
      <DoneToast onUndone={() => void refresh()} />
      <ActionMenu open={!!menuFor} title={menuFor?.title} rows={menuFor ? del.menuRows(menuFor) : []} onClose={() => setMenuFor(null)} />
      <ConfirmDialog spec={del.confirm} onClose={() => del.setConfirm(null)} />
      <RemoveSheet
        cards={del.removing}
        onClose={() => del.setRemoving(null)}
        onRemove={(mode) => {
          void del.onRemove(mode);
          leaveEdit();
        }}
      />
      <DueSheet
        open={!!placer.ask}
        onClose={() => placer.ask?.resolve(null)}
        projectId={placer.ask?.projectId ?? null}
        items={placer.ask?.items ?? []}
        defaultTitle={placer.ask?.defaultTitle ?? ''}
        confirmLabel={t('due.confirmCommit')}
        onConfirm={(picks) => placer.ask?.resolve(picks)}
      />
      {moving && (
        <ProjectPicker
          open
          material={reviewOf(moving.m)}
          current={moving.card.projectIds[0] ?? null}
          onClose={() => setMoving(null)}
          onPick={(pid) => {
            const id = moving.card.id;
            setMoving(null);
            void rerouteMaterial(call, id, { projectId: pid })
              .then(() => inboxChanged())
              .catch(() => undefined);
          }}
          onNew={() => {
            const c = moving.card;
            setMoving(null);
            open(c);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { paddingBottom: 120 },
  column: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: space[3] },
  nav: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44, paddingTop: space[2] },
  title: { fontSize: 32, lineHeight: 40, letterSpacing: -0.64, marginTop: -space[2] },
  bar: { flexDirection: 'row', alignItems: 'center', height: 44, borderRadius: 12, backgroundColor: colors.surface, paddingLeft: space[3], paddingRight: space[1], gap: 2 },
  barText: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[2], height: 44 },
  tool: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  toolOn: { backgroundColor: colors.hover },
  box: { backgroundColor: colors.textInverse, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 12, padding: space[3], gap: space[2] },
  boxDrag: { borderStyle: 'dashed', borderColor: colors.info, backgroundColor: colors.infoBg },
  input: { fontSize: 16, color: colors.text, minHeight: 96, maxHeight: 360, paddingHorizontal: space[1], ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null) },
  dropText: { minHeight: 96, textAlignVertical: 'center', paddingHorizontal: space[1], paddingTop: space[3] },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  grow: { flex: 1 },
  send: { width: 34, height: 34, borderRadius: radius.full, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  sendOn: { backgroundColor: colors.text },
  hero: { flexDirection: 'row', alignItems: 'center', gap: space[3], backgroundColor: colors.textInverse, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: space[4] },
  heroBtn: { backgroundColor: colors.text, borderRadius: 12, paddingHorizontal: space[4], height: 44, justifyContent: 'center' },
  heroBtnOn: { opacity: 0.7 },
  emptyHint: { paddingVertical: space[4] },
  group: { gap: space[2], marginTop: space[2] },
  groupHead: { paddingHorizontal: 2, paddingTop: space[1] },
  groupRow: { flexDirection: 'row', alignItems: 'center' },
  trash: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  list: { backgroundColor: colors.textInverse, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  older: { textAlign: 'center', paddingVertical: space[2] },
  editBar: { flexDirection: 'row', alignItems: 'center', gap: space[4], borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.bg, paddingHorizontal: space[5], paddingTop: space[3] },
  delBtn: { flex: 1, height: 46, borderRadius: 12, backgroundColor: RED, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space[2] },
  delOff: { backgroundColor: colors.surface },
  toast: { position: 'absolute', left: space[3], right: space[3], bottom: space[3], flexDirection: 'row', alignItems: 'center', gap: space[3], backgroundColor: colors.text, borderRadius: 14, paddingHorizontal: space[4], paddingVertical: space[3] + 2 },
  toastUndo: { color: colors.borderStrong },
  toastCol: { flexDirection: 'column', alignItems: 'stretch' },
  toastRow: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  undated: { flexDirection: 'row', alignItems: 'center', gap: space[3], backgroundColor: tones.warning.bg, borderRadius: radius.md, paddingHorizontal: space[3], paddingVertical: space[2] },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: space[1] },
});
