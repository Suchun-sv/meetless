import type { Id } from '@meetless/core';
import { ReferenceError, type AddReference, type DeletedReference, type LocalRepo, type Reference, type ReferenceDetail, type ReferenceList, type UpdateReference } from './types';

/*
 * Dev-only stand-in for S2's references.* routes: in memory, per project, seeded for the sample
 * project, with a repo that goes cloning -> ready. Never used in production builds (see client.ts).
 */

const DAY = 86_400_000;
const live = new Map<Id, Reference[]>();
const gone = new Map<Id, DeletedReference[]>();
let seq = 0;
const nextSeq = new Map<Id, number>();
const now = () => new Date().toISOString();
const wait = () => new Promise((r) => setTimeout(r, 120));

function seed(projectId: Id): Reference[] {
  const at = (d: number) => new Date(Date.now() - d * DAY).toISOString();
  const base = { projectId, addedBy: 'u-alex', purposeAuto: false };
  if (projectId !== 'sample-paper') return [];
  return [
    { ...base, seq: 1, via: 'inbox', id: 'ref-m1', kind: 'doc', title: 'VLDB 2027 征稿要求.pdf', purpose: '投稿格式与页数限制，对照 N6', purposeAuto: true, needIds: ['N6'], addedAt: at(9), updatedAt: at(9), doc: { blobHash: 'mock', fileName: 'VLDB 2027 征稿要求.pdf', mediaType: 'application/pdf', size: 182_000, pages: 6 } },
    { ...base, seq: 2, via: 'upload', id: 'ref-m2', kind: 'doc', title: '相关工作笔记.md', purpose: null, needIds: [], addedAt: at(6), updatedAt: at(6), doc: { blobHash: 'mock', fileName: '相关工作笔记.md', mediaType: 'text/markdown', size: 8_400 } },
    { ...base, seq: 3, id: 'ref-m3', kind: 'link', title: 'KV cache 压缩综述', purpose: '方法部分引用的基线', needIds: ['N4'], addedAt: at(5), updatedAt: at(5), link: { url: 'https://arxiv.org/abs/2407.18003', site: 'web' } },
    { ...base, seq: 4, id: 'ref-m4', kind: 'link', title: '实验工作区', purpose: '消融实验的原始记录', needIds: ['N7'], addedAt: at(3), updatedAt: at(3), link: { url: 'https://www.notion.so/example/exp-workspace', site: 'notion' } },
    { ...base, seq: 5, id: 'ref-m5', kind: 'repo', title: 'baseline-x', purpose: '对比实验要跑的基线实现', needIds: ['N4'], addedAt: at(2), updatedAt: at(2), repo: { source: 'github', url: 'https://github.com/example/baseline-x', path: '~/meetless/_refs/sample-paper/baseline-x', name: 'baseline-x', state: 'ready', branch: 'main', commit: { sha: 'a3f9c21', subject: '修正导出字段顺序', at: at(2) } } },
  ] as Reference[];
}

/** Seeds name needs by code; the client binds a resolver from the live state to real need ids. */
let resolveCode: (projectId: Id, code: string) => Id | null = () => null;

function list(projectId: Id): Reference[] {
  if (!live.has(projectId)) live.set(projectId, seed(projectId).map((r) => ({ ...r, needIds: r.needIds.map((c) => resolveCode(projectId, c)).filter((x): x is Id => !!x) })));
  return live.get(projectId)!;
}

function find(projectId: Id, id: string): Reference {
  const r = list(projectId).find((x) => x.id === id);
  if (!r) throw new ReferenceError('NOT_FOUND');
  return r;
}

function byNeed(refs: Reference[]): Record<Id, number> {
  const out: Record<Id, number> = {};
  for (const r of refs) for (const n of r.needIds) out[n] = (out[n] ?? 0) + 1;
  return out;
}

function siteOf(url: string): 'web' | 'notion' | 'overleaf' | 'github' {
  const h = url.toLowerCase();
  if (h.includes('notion.so') || h.includes('notion.site')) return 'notion';
  if (h.includes('overleaf.com')) return 'overleaf';
  if (h.includes('github.com')) return 'github';
  return 'web';
}

export const mockReferences = {
  bindNeeds(fn: (projectId: Id, code: string) => Id | null): void {
    resolveCode = fn;
  },
  async list(projectId: Id, needId?: Id | null): Promise<ReferenceList> {
    await wait();
    const all = list(projectId);
    return { references: needId ? all.filter((r) => r.needIds.includes(needId)) : [...all], byNeed: byNeed(all) };
  },
  async add(projectId: Id, a: AddReference): Promise<Reference> {
    await wait();
    const id = `ref-x${++seq}`;
    const t = now();
    const n = (nextSeq.get(projectId) ?? Math.max(0, ...list(projectId).map((x) => x.seq ?? 0), ...(gone.get(projectId) ?? []).map((x) => x.seq ?? 0))) + 1;
    nextSeq.set(projectId, n);
    const base = { id, seq: n, via: 'upload' as const, projectId, kind: a.kind, needIds: a.needIds ?? [], addedBy: 'u-alex', addedAt: t, updatedAt: t, purpose: a.purpose?.trim() || null, purposeAuto: false };
    let r: Reference;
    if (a.kind === 'doc') {
      if (!a.blobHash || !/\.(md|markdown|txt|pdf|docx)$/i.test(a.fileName ?? '')) throw new ReferenceError('BAD_REQUEST', 'file');
      r = { ...base, title: a.title?.trim() || a.fileName!, doc: { blobHash: a.blobHash, fileName: a.fileName!, mediaType: a.mediaType ?? 'application/octet-stream', size: 0 } };
    } else if (a.kind === 'link') {
      if (!/^https?:\/\//i.test(a.url ?? '')) throw new ReferenceError('BAD_REQUEST', 'url');
      const u = a.url!.trim();
      r = { ...base, title: a.title?.trim() || u.replace(/^https?:\/\//i, '').replace(/\/$/, ''), link: { url: u, site: siteOf(u) } };
    } else {
      const gh = a.url?.trim().match(/^https:\/\/github\.com\/[^/]+\/([^/#?]+)/i);
      const local = a.path?.trim();
      if (gh) {
        const name = gh[1]!.replace(/\.git$/, '');
        r = { ...base, title: a.title?.trim() || name, repo: { source: 'github', url: a.url!.trim(), path: `~/meetless/_refs/${projectId}/${name}`, name, state: 'cloning' } };
        setTimeout(() => {
          const x = list(projectId).find((y) => y.id === id);
          if (x?.repo) x.repo = { ...x.repo, state: 'ready' };
        }, 2500);
      } else if (local && /^~\/github\/[^/].*/.test(local) && !local.includes('..')) {
        const name = local.replace(/\/+$/, '').split('/').pop()!;
        r = { ...base, title: a.title?.trim() || name, repo: { source: 'local', url: null, path: local, name, state: 'ready', branch: 'main', commit: { sha: 'b71e0d4', subject: '更新导出脚本', at: now() } } };
      } else {
        throw new ReferenceError('BAD_REQUEST', a.url ? 'url' : 'path');
      }
    }
    if (!r.purpose) r = { ...r, purpose: '（自动生成的用途）', purposeAuto: true };
    list(projectId).unshift(r);
    return r;
  },
  async get(projectId: Id, id: string): Promise<ReferenceDetail> {
    await wait();
    const r = find(projectId, id);
    if (r.kind === 'doc') return { ...r, text: '# 样本数据交付规范\n\n## 字段命名\n- 全部小写，单词之间用下划线\n- 时间字段统一用 _at 结尾\n\n## 打包格式\n- 每批一个 batch_YYYYMMDD.zip\n- 压缩包里附 manifest.json 和质检报告' };
    if (r.kind === 'repo')
      return {
        ...r,
        readme: '对比实验用的基线实现。`python run.py --config configs/kv.yaml` 跑一组；结果写到 results/。',
        tree: [
          { name: 'configs', dir: true },
          { name: 'src', dir: true },
          { name: 'scripts', dir: true },
          { name: 'scripts/run_all.sh', dir: false },
          { name: 'README.md', dir: false },
          { name: 'run.py', dir: false },
        ],
      };
    return { ...r };
  },
  async repos(): Promise<LocalRepo[]> {
    await wait();
    const at = (d: number) => new Date(Date.now() - d * DAY).toISOString();
    return [
      { path: '~/github/sample-web', name: 'sample-web', branch: 'main', lastCommitAt: at(2) },
      { path: '~/github/data-tools', name: 'data-tools', branch: 'main', lastCommitAt: at(21) },
      { path: '~/github/delivery-checker', name: 'delivery-checker', branch: 'dev', lastCommitAt: at(1) },
    ];
  },
  async update(projectId: Id, id: string, u: UpdateReference): Promise<Reference> {
    await wait();
    const r = find(projectId, id);
    if (u.title !== undefined) r.title = u.title;
    if (u.purpose !== undefined) {
      r.purpose = u.purpose?.trim() || null;
      r.purposeAuto = false;
    }
    if (u.needIds !== undefined) r.needIds = u.needIds;
    r.updatedAt = now();
    return { ...r };
  },
  async remove(projectId: Id, id: string): Promise<void> {
    await wait();
    const r = find(projectId, id);
    live.set(projectId, list(projectId).filter((x) => x.id !== id));
    const t = new Date();
    gone.set(projectId, [{ ...r, deletedAt: t.toISOString(), purgeAt: new Date(t.getTime() + 30 * DAY).toISOString() }, ...(gone.get(projectId) ?? [])]);
  },
  async deleted(projectId: Id): Promise<DeletedReference[]> {
    await wait();
    return [...(gone.get(projectId) ?? [])];
  },
  async restore(projectId: Id, id: string): Promise<Reference> {
    await wait();
    const d = (gone.get(projectId) ?? []).find((x) => x.id === id);
    if (!d) throw new ReferenceError('NOT_FOUND');
    gone.set(projectId, (gone.get(projectId) ?? []).filter((x) => x.id !== id));
    const { deletedAt: _d, purgeAt: _p, ...r } = d;
    list(projectId).unshift(r);
    return r;
  },
  async purge(projectId: Id, id: string): Promise<void> {
    await wait();
    gone.set(projectId, (gone.get(projectId) ?? []).filter((x) => x.id !== id));
  },
};
