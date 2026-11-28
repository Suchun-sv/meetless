import { useCallback, useState } from 'react';
import { noDots } from '@meetless/core';
import { useApp } from '@/state';
import { clearProcessed, removeMaterial, removeMaterials, restoreMaterial, retryMaterial, undoMaterial, type ApiFn, type InboxCard } from '../model/api';
import { showDoneToast } from '../model/toast';
import { inboxChanged } from '../model/watch';
import { isReference } from '../place/usePlace';
import type { ConfirmSpec, SwipeAction, MenuRow } from './parts';

/** A material synthesised from a project's pending items: deleting ignores them for good. */
export const isLocalItem = (c: InboxCard) => c.id.startsWith('input:') || c.id.startsWith('proposal:');

/**
 * Everything the 需求 page does to delete materials (D1 to D5): the alert spec (D3), the remove
 * sheet's materials (D4), and the actions for swipe rows, long-press menus and batch edit. Each
 * delete ends with a toast whose 撤销 restores from 最近删除; a swipe undo offers 重做.
 */
export function useDeleteActions(
  open: (c: InboxCard) => void,
  look: (c: InboxCard) => void,
  /** V4's 放进 (as suggested, asking for deadlines when needed): 全部接受 and 重做 go through it. */
  place: (cs: InboxCard[]) => Promise<void>,
  /** 改放到其他项目: the project picker. */
  move: (c: InboxCard) => void,
) {
  const { t, live, api, notify, errorText } = useApp();
  const call = api as unknown as ApiFn;
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null);
  const [removing, setRemoving] = useState<InboxCard[] | null>(null);

  const fail = useCallback((e: unknown) => notify('error', errorText((e as { code?: string }).code ?? 'ERROR')), [notify, errorText]);
  const done = useCallback(
    (ids: string[], text: string, restorable = true) => {
      inboxChanged();
      showDoneToast({
        materialId: ids[0] ?? '',
        text,
        projectIds: [],
        ...(restorable
          ? {
              action: {
                label: t('inb.undo'),
                run: async () => {
                  for (const id of ids) await restoreMaterial(call, id).catch(fail);
                  inboxChanged();
                },
              },
            }
          : {}),
      });
    },
    [t, call, fail],
  );

  /** Pending (and not found / couldn't read) materials go to 最近删除; project items are ignored for good. */
  const removeNow = useCallback(
    async (cs: InboxCard[], mode?: 'hide' | 'undo') => {
      try {
        if (cs.length === 1) await removeMaterial(call, cs[0]!.id, mode);
        else await removeMaterials(call, cs.map((c) => c.id), mode);
      } catch (e) {
        fail(e);
        return;
      }
      const text = cs.length === 1 ? t(mode ? 'del.toastRemoved' : 'del.toastDeleted', { title: noDots(cs[0]!.title) }) : t('del.toastMany', { n: cs.length });
      done(cs.map((c) => c.id), text, !cs.some(isLocalItem));
    },
    [call, fail, t, done],
  );

  /** D3: 删除这份材料？ (or N 份), with the not-restorable warning for project items. */
  const askDelete = useCallback(
    (cs: InboxCard[], onDone?: () => void) => {
      const items = cs.reduce((n, c) => n + c.counts.items, 0);
      const local = cs.some(isLocalItem);
      setConfirm({
        title: cs.length === 1 ? t('del.askOne') : t('del.askMany', { n: cs.length }),
        lines: [t('del.askBody', { n: items }), local ? '' : t('del.keep30')].filter(Boolean),
        ...(local ? { warn: t('del.localWarn') } : {}),
        confirm: t('del.delete'),
        onConfirm: () => removeNow(cs).then(onDone),
      });
    },
    [t, removeNow],
  );

  /** A swipe 撤销 on a committed material: at once, no confirm; the toast offers 重做. */
  const undoNow = useCallback(
    async (c: InboxCard) => {
      try {
        await undoMaterial(call, c.id);
      } catch (e) {
        fail(e);
        return;
      }
      inboxChanged();
      showDoneToast({
        materialId: c.id,
        text: t('del.toastUndone', { title: noDots(c.title) }),
        projectIds: [],
        action: {
          label: t('del.redo'),
          run: () => place([c]),
        },
      });
    },
    [call, fail, t, place],
  );

  /** D5 「删除 N 份」: an alert when nothing is committed, else the remove sheet for all of them. */
  const deleteSelected = useCallback(
    (cs: InboxCard[], onDone?: () => void) => {
      if (cs.some((c) => c.status === 'committed')) setRemoving(cs);
      else askDelete(cs, onDone);
    },
    [askDelete],
  );

  /** D4's two options; in a batch, the pending ones are deleted as usual. */
  const onRemove = useCallback(
    async (mode: 'hide' | 'undo') => {
      const cs = removing ?? [];
      setRemoving(null);
      const committed = cs.filter((c) => c.status === 'committed');
      const rest = cs.filter((c) => c.status !== 'committed');
      if (committed.length) await removeNow(committed, mode);
      if (rest.length) await removeNow(rest);
    },
    [removing, removeNow],
  );

  /** 清空已处理: remove every committed and nothing-found material, project content kept. */
  const askClear = useCallback(
    (n: number) =>
      setConfirm({
        title: t('del.clearAsk', { n }),
        lines: [t('del.clearBody')],
        confirm: t('del.clear'),
        onConfirm: async () => {
          try {
            const r = await clearProcessed(call);
            inboxChanged();
            showDoneToast({ materialId: '', text: t('del.toastCleared', { n: r.removed }), projectIds: [] });
          } catch (e) {
            fail(e);
          }
        },
      }),
    [t, call, fail],
  );

  /** D1: the swipe actions by state. */
  const swipeActions = useCallback(
    (c: InboxCard): SwipeAction[] => {
      switch (c.status) {
        case 'ready':
          return [{ label: t('del.delete'), icon: 'x', tone: 'red', onPress: () => askDelete([c]), testID: 'swipe-delete' }];
        case 'committed':
          return [
            { label: t('inb.undo'), icon: 'undo', tone: 'grey', onPress: () => void undoNow(c), testID: 'swipe-undo' },
            { label: t('del.remove'), icon: 'x', tone: 'red', onPress: () => setRemoving([c]), testID: 'swipe-remove' },
          ];
        case 'empty':
        case 'failed':
          return [{ label: t('del.delete'), icon: 'x', tone: 'red', onPress: () => void removeNow([c]), testID: 'swipe-delete' }];
        case 'analyzing':
          return [{ label: t('common.cancel'), icon: 'x', tone: 'red', onPress: () => void removeNow([c]), testID: 'swipe-cancel' }];
      }
    },
    [t, askDelete, undoNow, removeNow],
  );

  /** The ⋯ menu (and D2's long press), by state, as V4: safe actions, a divider, then the red one. */
  const menuRows = useCallback(
    (c: InboxCard): MenuRow[] => {
      switch (c.status) {
        case 'committed': {
          const pid = c.committed?.projectIds?.[0];
          return [
            { label: t('del.open'), onPress: () => open(c) },
            ...(pid ? [{ label: t('v4.goLook', { p: noDots(live.projects[pid]?.name ?? '') }), onPress: () => look(c) }] : []),
            { label: t('del.undoPut'), onPress: () => void undoNow(c) },
            { label: t('del.hideFromList'), danger: true, onPress: () => setRemoving([c]), testID: 'menu-remove' },
          ];
        }
        case 'ready':
          return [
            { label: t('del.open'), onPress: () => open(c) },
            // A reference goes in from its page (加为 X 的参考), not as needs.
            ...(isReference(c) ? [] : [{ label: t('del.acceptAll'), onPress: () => void place([c]), testID: 'menu-accept' }]),
            ...(isLocalItem(c) ? [] : [{ label: t('v4.move'), onPress: () => move(c), testID: 'menu-move' }]),
            { label: t('del.delete'), danger: true, onPress: () => askDelete([c]), testID: 'menu-delete' },
          ];
        case 'analyzing':
          return [{ label: t('common.cancel'), danger: true, onPress: () => void removeNow([c]), testID: 'menu-delete' }];
        default:
          return [
            { label: t('del.open'), onPress: () => open(c) },
            ...(c.status === 'failed'
              ? [
                  {
                    label: t('inb.retry'),
                    onPress: () =>
                      void retryMaterial(call, c.id)
                        .then(() => inboxChanged())
                        .catch(fail),
                  },
                ]
              : []),
            // Not found / couldn't read: no confirm; the toast's 撤销 brings it back.
            { label: t('del.delete'), danger: true, onPress: () => void removeNow([c]), testID: 'menu-delete' },
          ];
      }
    },
    [t, live, open, look, undoNow, askDelete, removeNow, place, move, call, fail],
  );

  return { confirm, setConfirm, removing, setRemoving, onRemove, askDelete, deleteSelected, askClear, swipeActions, menuRows };
}
