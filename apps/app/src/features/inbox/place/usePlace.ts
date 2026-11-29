import { useCallback, useRef, useState } from 'react';
import { noDots } from '@meetless/core';
import { useApp } from '@/state';
import type { DuePick } from '../../needs/model/due';
import { commitMaterial, getMaterial, undoMaterial, type ApiFn, type CommitResult, type InboxCard, type InboxMaterial } from '../model/api';
import { commitToast } from '../model/commitToast';
import { showDoneToast } from '../model/toast';
import { inboxChanged } from '../model/watch';
import { commitBody, defaultDecision, initialPlan, type ItemPlan } from '../review/model';
import { reviewOf } from '../review/types';

/**
 * What A2's 选截止 sheet (needs/ui/DueSheet) is asked for: one project's items that would have no
 * deadline, across the materials going there. Item ids are `materialId|itemId` (unique across them).
 */
export interface DueAsk {
  projectId: string | null;
  items: { id: string; text: string }[];
  defaultTitle: string;
  /** Null: closed, nothing placed. */
  resolve: (picks: Map<string, DuePick> | null) => void;
}

/** A pending reference (S2's card.nature, 'context' since 参考 became 上下文): it goes in from its page, not as needs. */
export const isReference = (c: InboxCard): boolean => ['reference', 'context'].includes((c as InboxCard & { nature?: string }).nature ?? '');

/** A pending material 放进 can take in one tap: analysed, no duplicate or conflict, a suggested project, not a reference. */
export function placeable(c: InboxCard): boolean {
  return c.status === 'ready' && c.counts.duplicates === 0 && c.counts.conflicts === 0 && c.projectIds.length > 0 && !isReference(c);
}

/** Everything accepted as suggested (the material page's 全部接受), or null when it would make a new project. */
function acceptAllPlan(m: InboxMaterial): ItemPlan[] | null {
  const plan = initialPlan(reviewOf(m)).map((p) => ({ ...p, decision: defaultDecision(p.item) }));
  return plan.length === 0 || plan.some((p) => 'newProject' in p.target) ? null : plan;
}

/** The picked deadline on each item that had none, as the review does (roundId, or a new one on due). */
function withPicks(plan: ItemPlan[], materialId: string, picks: Map<string, DuePick>): ItemPlan[] {
  return plan.map((p) => {
    const pk = picks.get(`${materialId}|${p.item.id}`);
    if (!pk) return p;
    return pk.kind === 'round' ? { ...p, roundId: pk.roundId, due: pk.due, createRound: false, roundTitle: undefined } : { ...p, roundId: undefined, due: pk.due, createRound: true, roundTitle: pk.title };
  });
}

const needsDue = (e: unknown): string[] | null => {
  const x = e as { code?: string; details?: { itemIds?: unknown } };
  return x.code === 'NEEDS_DUE' && Array.isArray(x.details?.itemIds) ? (x.details!.itemIds as string[]) : null;
};

interface Waiting {
  card: InboxCard;
  m: InboxMaterial;
  plan: ItemPlan[];
  itemIds: string[];
}

/**
 * V4's 「放进」 and 「全部放进 M 份」: each material goes in as suggested, no confirm (the toast's 撤销 is
 * the way back). Every need must have a deadline: when the server answers 422 NEEDS_DUE, the materials
 * that went through stay in, and 选截止 asks for dates for the rest (one sheet per project); closing it
 * places none of that project's materials. One that would make a new project opens instead (`open`).
 */
export function usePlace(open: (c: InboxCard) => void) {
  const { t, live, api, fmtDay, notify, errorText } = useApp();
  const call = api as unknown as ApiFn;
  const [ask, setAsk] = useState<DueAsk | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const running = useRef(false);

  const askDates = useCallback(
    (a: Omit<DueAsk, 'resolve'>) =>
      new Promise<Map<string, DuePick> | null>((resolve) =>
        setAsk({
          ...a,
          resolve: (r) => {
            setAsk(null);
            resolve(r);
          },
        }),
      ),
    [],
  );

  const place = useCallback(
    async (cards: InboxCard[]) => {
      if (running.current || cards.length === 0) return;
      running.current = true;
      setBusy(new Set(cards.map((c) => c.id)));
      const done: { card: InboxCard; r: CommitResult }[] = [];
      const waiting: Waiting[] = [];
      const fail = (e: unknown) => notify('error', errorText((e as { code?: string }).code ?? 'ERROR'));
      const commit = async (card: InboxCard, plan: ItemPlan[]) => commitMaterial(call, card.id, commitBody(plan, null) as unknown as Record<string, unknown>);
      try {
        for (const card of cards) {
          let m: InboxMaterial;
          try {
            m = await getMaterial(call, card.id);
          } catch (e) {
            fail(e);
            continue;
          }
          const plan = acceptAllPlan(m);
          if (!plan) {
            if (cards.length === 1) open(card);
            continue;
          }
          try {
            done.push({ card, r: await commit(card, plan) });
          } catch (e) {
            const ids = needsDue(e);
            if (!ids) fail(e);
            else waiting.push({ card, m, plan, itemIds: ids });
          }
        }
        // One 选截止 per project, so its open deadlines can be offered.
        const byProject = new Map<string | null, Waiting[]>();
        for (const w of waiting) {
          const pid = w.card.projectIds[0] ?? null;
          byProject.set(pid, [...(byProject.get(pid) ?? []), w]);
        }
        for (const [projectId, ws] of byProject) {
          const items = ws.flatMap((w) => w.itemIds.map((id) => ({ id: `${w.card.id}|${id}`, text: noDots(w.m.items.find((x) => x.id === id)?.text ?? id) })));
          const umbrella = ws[0]!.m.items.find((x) => x.umbrella);
          const picks = await askDates({ projectId, items, defaultTitle: noDots(umbrella?.text ?? (ws.length === 1 ? ws[0]!.m.title : items[0]?.text ?? '')) });
          if (!picks) continue;
          for (const w of ws) {
            try {
              done.push({ card: w.card, r: await commit(w.card, withPicks(w.plan, w.card.id, picks)) });
            } catch (e) {
              fail(e);
            }
          }
        }
        if (done.length === 1) showDoneToast(commitToast(t, live, fmtDay, done[0]!.card.id, done[0]!.r));
        else if (done.length > 1) {
          const k = done.reduce((n, d) => n + d.r.created + d.r.merged + (d.r.revised ?? 0), 0);
          const ids = done.map((d) => d.card.id);
          showDoneToast({
            materialId: '',
            text: t('v4.placedMany', { m: done.length, k }),
            projectIds: [],
            action: {
              label: t('inb.undo'),
              run: async () => {
                for (const id of ids) await undoMaterial(call, id).catch(fail);
                inboxChanged();
              },
            },
          });
        }
        if (done.length) inboxChanged();
      } finally {
        running.current = false;
        setBusy(new Set());
      }
    },
    [call, open, askDates, t, live, fmtDay, notify, errorText],
  );

  return { place, ask, busy };
}
