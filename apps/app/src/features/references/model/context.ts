import { useCallback, useEffect, useState } from 'react';
import { API_ROUTES } from '@meetless/api';
import type { Id } from '@meetless/core';
import { useApp, type AppApi } from '@/state';
import { REFERENCES_MODE } from './client';
import type { Reference, ReferenceDetail } from './types';

/*
 * context-v1 (上下文 reading): S2's part B (versions, diff, revert, seen) and part C (digest, brief).
 * Each call goes to the server when its route is in @meetless/api, else to the dev mock where the
 * mock is allowed, else answers empty, so screens degrade to what the plain reference offers.
 */

export interface Actor {
  kind: 'agent' | 'cc' | 'user';
  id?: Id;
  name: string;
}

export interface Badge {
  kind: 'agentEdited' | 'digestUpdated';
  at: string;
  by?: Actor;
}

export interface DigestBlock {
  id: string;
  kind: 'h' | 'p' | 'quote';
  text: string;
  needIds?: Id[];
}

export interface Digest {
  /** 0 when unknown (a 整理版 without its version info). */
  v: number;
  by?: Actor;
  at: string;
  points: { text: string; needId?: Id; anchor?: string }[];
  toc: { title: string; anchor: string; note?: string }[];
  blocks: DigestBlock[];
  source?: { pages?: [number, number] };
}

export type BriefKey = 'background' | 'constraints' | 'decisions' | 'status';
export interface BriefSection {
  key: BriefKey;
  title?: string;
  text: string;
  by: Actor | null;
  at: string | null;
  refs: number[];
  needIds: Id[];
}
export interface Brief {
  v: number;
  by: Actor | null;
  at: string | null;
  sections: BriefSection[];
}

export interface VersionRow {
  v: number;
  by: Actor;
  at: string;
  summary: string;
  plus: number;
  minus: number;
  why?: string;
}

export interface DiffLine {
  op: ' ' | '+' | '-';
  text: string;
  marks?: [number, number][];
}
export interface Diff {
  by: Actor;
  at: string;
  why?: string;
  plus: number;
  minus: number;
  sections: { title: string; lines: DiffLine[] }[];
}

export type WithContext = Reference;
export type ReadingDetail = ReferenceDetail & { badge?: Badge; digest?: Digest };

export const BRIEF_KEYS: readonly BriefKey[] = ['background', 'constraints', 'decisions', 'status'];

const has = (name: string) => name in API_ROUTES;
type RawApi = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; code: string; details?: unknown }>;

async function call<T>(api: AppApi['api'], name: string, input: Record<string, unknown>): Promise<T> {
  const r = await (api as unknown as RawApi)(name, input);
  if (r.ok) return r.data as T;
  throw new Error(r.code);
}

/* ---------- dev mock ---------- */

const agent: Actor = { kind: 'agent', name: '项目 Agent' };
const cc: Actor = { kind: 'cc', name: 'Claude Code' };
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const mockBriefs = new Map<Id, Brief>();

function mockBrief(projectId: Id, needIds: Id[]): Brief {
  const b = mockBriefs.get(projectId);
  if (b) return b;
  const [n1, n2, n3, n4] = needIds;
  const brief: Brief = {
    v: 12,
    by: agent,
    at: hoursAgo(2),
    sections: [
      { key: 'background', text: '为买方准备首批样本，按截止日交付，之后每两周一批。买方用它训练内部分类模型，看重字段一致性。', by: agent, at: hoursAgo(2), refs: [1], needIds: n1 ? [n1] : [] },
      { key: 'constraints', text: '字段命名和打包格式按交付规范；导出只用现有脚本，不另写；每批必须附质检报告。', by: { kind: 'user', name: '我' }, at: hoursAgo(50), refs: [1, 2], needIds: [n2, n3].filter((x): x is Id => !!x) },
      { key: 'decisions', text: '时间字段统一 ISO 8601（买方复核第 2、3 条）；质检报告随批次附带，不单独发。', by: agent, at: hoursAgo(12), refs: [2], needIds: [n2].filter((x): x is Id => !!x) },
      { key: 'status', text: '复核意见已回复一半；导出脚本已改完字段顺序，等跑全量；质检抽样比例还没定。', by: agent, at: hoursAgo(2), refs: [2, 3], needIds: [n4].filter((x): x is Id => !!x) },
    ],
  };
  mockBriefs.set(projectId, brief);
  return brief;
}

/** A digest built from the plain extracted text: headings (`#`, 「一、」) become sections. */
export function digestFromText(text: string, at: string): Digest {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const blocks: DigestBlock[] = lines.map((l, i) => {
    const h = /^#{1,3}\s+/.test(l) || /^[一二三四五六七八九十]+、/.test(l);
    return { id: `b${i}`, kind: h ? 'h' : /^[「“"]/.test(l) ? 'quote' : 'p', text: l.replace(/^#{1,3}\s+/, '') };
  });
  const toc = blocks.filter((b) => b.kind === 'h').map((b) => ({ title: b.text, anchor: b.id }));
  return { v: 1, by: agent, at, points: [], toc: toc.length > 1 ? toc : [], blocks };
}

function mockDigest(r: ReferenceDetail, needIds: Id[]): Digest | undefined {
  if (!r.text) return undefined;
  const d = digestFromText(r.text, r.updatedAt);
  const ps = d.blocks.filter((b) => b.kind !== 'h');
  ps.slice(0, 3).forEach((b, i) => {
    if (needIds[i]) b.needIds = [needIds[i]!];
  });
  return {
    ...d,
    v: 7,
    by: agent,
    at: hoursAgo(1),
    points: ps.slice(0, 3).map((b, i) => ({ text: b.text.length > 46 ? `${b.text.slice(0, 46)}…` : b.text, needId: needIds[i], anchor: b.id })),
    source: { pages: [1, 4] },
  };
}

const mockVersions = (): VersionRow[] => [
  { v: 7, by: agent, at: hoursAgo(1), summary: '第 5 条标成已回复，要点 2 改写', plus: 3, minus: 1, why: '昨天 21:10 的回复邮件，第 5 条已经回复' },
  { v: 6, by: cc, at: hoursAgo(13), summary: '补上第 7 条「其他建议」的整理', plus: 12, minus: 0 },
  { v: 5, by: { kind: 'user', name: '我' }, at: hoursAgo(30), summary: '改了用途说明', plus: 1, minus: 1 },
  { v: 4, by: agent, at: hoursAgo(54), summary: '首次生成整理版', plus: 86, minus: 0 },
  { v: 1, by: { kind: 'user', name: '我' }, at: hoursAgo(55), summary: '上传原件', plus: 1, minus: 0 },
];

/* ---------- hooks ---------- */

const MOCK = REFERENCES_MODE === 'mock';

/** The project brief [0]: server when it has the route, the mock in dev, else null. */
export function useBrief(projectId: Id): { brief: Brief | null; reload: () => void; save: (key: BriefKey, text: string) => Promise<void> } {
  const { api, live } = useApp();
  const [brief, setBrief] = useState<Brief | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  useEffect(() => {
    let alive = true;
    if (has('context.brief')) void call<Brief>(api, 'context.brief', { projectId }).then((b) => alive && setBrief(b), () => alive && setBrief(null));
    else if (MOCK) {
      const needs = Object.values(live.needs).filter((n) => n.projectId === projectId).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })).map((n) => n.id);
      setBrief(mockBrief(projectId, needs));
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, projectId, tick]);
  const save = useCallback(
    async (key: BriefKey, text: string) => {
      if (has('context.briefUpdate')) setBrief(await call<Brief>(api, 'context.briefUpdate', { projectId, key, text }));
      else if (brief) {
        const me: Actor = { kind: 'user', name: '我' };
        const next = { ...brief, v: brief.v + 1, at: new Date().toISOString(), by: me, sections: brief.sections.map((s) => (s.key === key ? { ...s, text, by: me, at: new Date().toISOString() } : s)) };
        mockBriefs.set(projectId, next);
        setBrief(next);
      }
    },
    [api, projectId, brief],
  );
  return { brief, reload, save };
}

/**
 * A server digest made readable: a block holding several lines (a 整理版 written without blank
 * lines) is split into its `#` headings and paragraphs, and a missing table of contents is taken
 * from the headings. Anchors that named the whole block point at its first part.
 */
export function normalizeDigest(d: Digest): Digest {
  const blocks: DigestBlock[] = [];
  const first: Record<string, string> = {};
  for (const b of d.blocks) {
    const lines = b.text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    if (lines.length <= 1) {
      const h = /^#{1,6}\s+/.test(b.text.trim());
      blocks.push({ ...b, kind: h ? 'h' : b.kind, text: b.text.trim().replace(/^#{1,6}\s+/, '') });
      first[b.id] = b.id;
      continue;
    }
    lines.forEach((l, i) => {
      const h = /^#{1,6}\s+/.test(l);
      const id = `${b.id}.${i}`;
      if (i === 0) first[b.id] = id;
      blocks.push({ id, kind: h ? 'h' : /^[「“"]/.test(l) ? 'quote' : 'p', text: l.replace(/^#{1,6}\s+/, ''), needIds: h ? undefined : b.needIds });
    });
  }
  const toc = d.toc.length ? d.toc.map((c) => ({ ...c, anchor: first[c.anchor] ?? c.anchor })) : blocks.filter((b) => b.kind === 'h').map((b) => ({ title: b.text, anchor: b.id }));
  return { ...d, blocks, toc: toc.length > 1 ? toc : [], points: d.points.map((p) => ({ ...p, anchor: p.anchor ? (first[p.anchor] ?? p.anchor) : undefined })) };
}

/** The digest for a reading page: the server's, else a mock in dev, else one built from the plain text. */
export function digestOf(r: ReadingDetail, needIds: Id[]): Digest | undefined {
  if (r.digest) return normalizeDigest(r.digest);
  if (r.note) return { ...digestFromText(r.note, r.noteUpdatedAt ?? r.updatedAt), v: 0, by: undefined };
  if (MOCK) return mockDigest(r, needIds);
  return undefined;
}

/** Marks a reference as read by this user (clears 「Agent 刚改过」); no-op without the route. */
export function markSeen(api: AppApi['api'], projectId: Id, referenceId: string): void {
  if (has('context.markSeen')) void call(api, 'context.markSeen', { projectId, referenceId }).catch(() => undefined);
}

type ServerVersion = Omit<VersionRow, 'by'> & { actor: Actor; part?: string };

export async function loadVersions(api: AppApi['api'], projectId: Id, referenceId: string, by: 'all' | 'me' | 'agent' = 'all'): Promise<VersionRow[]> {
  if (has('context.versions')) return (await call<{ versions: ServerVersion[] }>(api, 'context.versions', { projectId, referenceId, by })).versions.map((x) => ({ ...x, by: x.actor }));
  if (!MOCK) return [];
  return mockVersions().filter((x) => by === 'all' || (by === 'me' ? x.by.kind === 'user' : x.by.kind !== 'user'));
}

export async function loadDiff(api: AppApi['api'], projectId: Id, referenceId: string, from: number, to: number): Promise<Diff | null> {
  if (has('context.diff')) {
    const d = await call<Omit<Diff, 'by'> & { actor: Actor }>(api, 'context.diff', { projectId, referenceId, from, to });
    return { ...d, by: d.actor };
  }
  if (!MOCK) return null;
  const v = mockVersions().find((x) => x.v === to);
  return {
    by: v?.by ?? agent,
    at: v?.at ?? hoursAgo(1),
    why: v?.why,
    plus: v?.plus ?? 0,
    minus: v?.minus ?? 0,
    sections: [
      { title: 'AI 要点', lines: [{ op: ' ', text: '共 7 条意见：字段命名 3 条，打包 2 条……' }, { op: '-', text: '最急的是第 5 条：质检报告缺抽样比例，还没回复。' }, { op: '+', text: '最急的是第 5 条：质检报告缺抽样比例，12月4日前要补。', marks: [[18, 25]] }] },
      { title: '回复进度', lines: [{ op: ' ', text: '| 第 4 条 | 已回复 | 11月28日 |' }, { op: '+', text: '| 第 5 条 | 已回复 | 11月28日 |' }, { op: '+', text: '已回复 4 条，剩第 1、6、7 条。' }] },
    ],
  };
}

export async function revertTo(api: AppApi['api'], projectId: Id, referenceId: string, v: number): Promise<boolean> {
  if (has('context.revert')) {
    await call(api, 'context.revert', { projectId, referenceId, v });
    return true;
  }
  return MOCK;
}

/** The list badge for a row: the server's, else a dev mock on the first two docs. */
export function badgeOf(r: WithContext, i: number): Badge | undefined {
  if (r.badge) return r.badge;
  if (has('context.markSeen')) return undefined;
  if (!MOCK || r.kind !== 'doc') return undefined;
  return i === 0 ? { kind: 'digestUpdated', at: hoursAgo(20) } : i === 1 ? { kind: 'agentEdited', at: hoursAgo(1), by: agent } : undefined;
}
