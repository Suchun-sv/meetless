import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { API_ROUTES } from '@meetless/api';
import type { Id } from '@meetless/core';
import { useApp } from '@/state';

/*
 * C8: writes to the project's 上下文 (S2's part B, v3 805e0d7) as 脉络 nodes, 「Agent 修改了上下文 [3]
 * 的整理版」. context.activity lists them, context.version gives a write's lines against the previous
 * version of that part, context.revert with mode 'undo' restores the state before a write as a new
 * version (so an undo can itself be undone). ?ctxmock=1 (where mocks are allowed) uses a dev mock.
 */

/** S2's parts: text = the item's own text, note = 整理版, meta = title, purpose and links (brief and digest come later). */
export type CtxPart = 'text' | 'note' | 'meta' | 'brief' | 'digest';
export type CtxAction = 'add' | 'edit' | 'update' | 'remove' | 'restore' | 'revert';

/** One write to an item (S2's ContextVersionInfo), newest first. */
export interface CtxActivity {
  id: string;
  versionId: string;
  prevVersionId: string | null;
  referenceId: string;
  /** The item's permanent number, [n]. */
  n: number;
  title: string;
  /** Its number among the item's versions (C6's ?diff=v). */
  v: number;
  part: CtxPart;
  action: CtxAction;
  actor: { kind: 'agent' | 'cc' | 'user'; id?: string; name: string; client?: string | null };
  /** One line, e.g. 「整理版 +3 −1 行」. */
  summary: string;
  /** The writer's own reason, when an agent gave one. */
  why?: string;
  plus: number;
  minus: number;
  at: string;
  /** The brief [0]'s section, for its edits (n 0, part text). */
  meta?: { section?: 'background' | 'constraints' | 'decisions' | 'status' } & Record<string, unknown>;
  /** Undone in this session (撤销这次修改), so its 撤销 is not offered again. */
  revertedBy?: string | null;
}

export interface DiffLine {
  op: '+' | '-' | ' ';
  text: string;
}

const MOCK_ALLOWED = __DEV__ || process.env.EXPO_PUBLIC_CTX_MOCK === '1';
const EXPLICIT = MOCK_ALLOWED && Platform.OS === 'web' && typeof location !== 'undefined' && /[?&]ctxmock=/.test(location.search);
const HAS_ROUTES = 'context.activity' in API_ROUTES;
const MODE: 'live' | 'mock' | 'off' = EXPLICIT ? 'mock' : HAS_ROUTES ? 'live' : MOCK_ALLOWED ? 'mock' : 'off';

type Raw = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; code: string }>;

async function live<T>(api: unknown, name: string, input: Record<string, unknown>): Promise<T> {
  const r = await (api as Raw)(name, input);
  if (!r.ok) throw Object.assign(new Error(r.code), { code: r.code });
  return r.data as T;
}

// ---------------------------------------------------------------- the dev mock

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
let mockItems: CtxActivity[] | null = null;
const mockDiffs = new Map<string, DiffLine[]>();
function seed(): CtxActivity[] {
  if (mockItems) return mockItems;
  const it = (id: string, ref: string, n: number, v: number, part: CtxPart, actor: CtxActivity['actor'], summary: string, why: string | undefined, plus: number, minus: number, min: number): CtxActivity => ({
    id, versionId: id, prevVersionId: null, referenceId: ref, n, title: '', v, part, action: 'edit', actor, summary, ...(why ? { why } : {}), plus, minus, at: ago(min),
  });
  mockItems = [
    it('v3-4', 'ref-m3', 3, 4, 'note', { kind: 'agent', name: 'Agent' }, '整理版 +2 −1 行', '仓库本身只读，改的是 sample-web 的整理版说明。', 2, 1, 40),
    it('v2-6', 'ref-m2', 2, 6, 'note', { kind: 'agent', name: 'Agent' }, '第 5 条标成已回复，要点 2 改写，+3 −1。', undefined, 3, 1, 42),
    it('v2-5', 'ref-m2', 2, 5, 'text', { kind: 'cc', name: 'Claude Code', client: 'claude-code' }, '补上第 7 条的整理，+12 行。', undefined, 12, 0, 60 * 12),
  ];
  mockDiffs.set('v3-4', [
    { op: '-', text: '导出入口：scripts/export.ts' },
    { op: '+', text: '导出入口：export/v2/run.ts（11月28日 起）' },
    { op: '+', text: '字段顺序见 export/v2/fields.ts' },
  ]);
  mockDiffs.set('v2-6', [
    { op: '-', text: '5. 抽样比例待定' },
    { op: '+', text: '5. 抽样比例：已回复，12月4日前补' },
    { op: '+', text: '要点 2：字段顺序以 v2 为准' },
  ]);
  mockDiffs.set('v2-5', [{ op: '+', text: '7. 交付格式：CSV，UTF-8，含表头' }]);
  return mockItems;
}
let mockSeq = 10;
const mock = {
  list: async (): Promise<CtxActivity[]> => [...seed()].sort((a, b) => b.at.localeCompare(a.at)),
  diff: async (versionId: string): Promise<DiffLine[]> => mockDiffs.get(versionId) ?? [],
  revert: async (versionId: string): Promise<string> => {
    const items = seed();
    const it = items.find((x) => x.versionId === versionId);
    const v = `v-r${++mockSeq}`;
    if (it) it.revertedBy = v;
    // An undo of an undo brings the undone edit back.
    const back = items.find((x) => x.revertedBy === versionId);
    if (back) back.revertedBy = null;
    mockDiffs.set(v, (mockDiffs.get(versionId) ?? []).map((l) => ({ op: l.op === '+' ? '-' : l.op === '-' ? '+' : ' ', text: l.text })));
    items.push({ id: v, versionId: v, prevVersionId: versionId, referenceId: it?.referenceId ?? '', n: it?.n ?? 0, title: '', v: (it?.v ?? 0) + 1, part: it?.part ?? 'note', action: 'revert', actor: { kind: 'user', name: '你' }, summary: '撤销了一次修改', plus: it?.minus ?? 0, minus: it?.plus ?? 0, at: new Date().toISOString() });
    return v;
  },
};

// ---------------------------------------------------------------- the hook and the calls

export interface CtxClient {
  diff: (versionId: string) => Promise<DiffLine[]>;
  /** Restores the state before `versionId` as a new version (S2's mode 'undo'); resolves to the new version's id. */
  revert: (versionId: string) => Promise<string>;
}

/** The project's 上下文 edits (none when the server has no activity and mocks are off), and the calls on them. */
export function useCtxActivity(projectId: Id): { items: CtxActivity[]; reload: () => void; client: CtxClient } {
  const { api } = useApp();
  const [items, setItems] = useState<CtxActivity[]>([]);
  const [tick, setTick] = useState(0);
  // Undone here this session: S2's list does not say which writes a later revert undid.
  const [undone, setUndone] = useState<Record<string, string>>({});
  const reload = useCallback(() => setTick((x) => x + 1), []);
  useEffect(() => {
    if (MODE === 'off') return;
    let on = true;
    const p = MODE === 'mock' ? mock.list() : live<{ items: CtxActivity[] }>(api, 'context.activity', { projectId, limit: 50 }).then((r) => r.items);
    p.then((xs) => on && setItems(xs)).catch(() => on && setItems([]));
    return () => {
      on = false;
    };
  }, [api, projectId, tick]);
  const client: CtxClient = {
    diff: (versionId) =>
      MODE === 'mock' ? mock.diff(versionId) : live<{ lines?: DiffLine[] }>(api, 'context.version', { projectId, versionId }).then((r) => r.lines ?? []),
    revert: async (versionId) => {
      const v = MODE === 'mock' ? await mock.revert(versionId) : (await live<{ versionId: string }>(api, 'context.revert', { projectId, versionId, mode: 'undo' })).versionId;
      setUndone((cur) => {
        const next = { ...cur, [versionId]: v };
        // Undoing the undo brings the first edit back.
        for (const [k, x] of Object.entries(next)) if (x === versionId) delete next[k];
        return next;
      });
      return v;
    },
  };
  return { items: items.map((a) => (undone[a.versionId] ? { ...a, revertedBy: undone[a.versionId] } : a)), reload, client };
}
