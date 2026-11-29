import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import type { ContextHit, ContextListItem, ContextRead, ContextVersionInfo, DeletedReference, Reference, ReferenceAddReq, ReferenceDetail } from '@meetless/api';
import type { ContextVersionRow } from '../store/types';
import { lineDiff, lineOps, sectionedDiff } from './diff';
import { BRIEF_SECTIONS, citations, parseBrief, renderBrief, type BriefKey, type BriefSection } from './brief';
import { blocksOf, DIGEST_PROMPT } from './digest';
import type { ContextBrief, ContextDigest } from '@meetless/api';
import type { Id } from '@meetless/core';
import { ApiError, type ApiDeps } from '../api/frame';
import { ccConfigFrom } from '../cc/config';
import { extractText, MAX_IMPORT_CHARS } from '../imports/extract';

const TRASH_MS = 30 * 86400_000;
const PURGE_EVERY_MS = 24 * 3600_000;
const CLONE_MS = 180_000;
const FETCH_MS = 60_000;
/** A GitHub clone is fetched at most this often. */
const REFRESH_MS = 10 * 60_000;
/** What the agents get of a document: the first this many characters of its text. */
export const REF_TEXT_CHARS = 200_000;

/** A reference's whole record (`ml_references.doc`): what clients see, plus a document's text. */
interface Doc {
  ref: Reference;
  text?: string | null;
  /** The 整理版 (markdown), any kind. */
  note?: string | null;
  /** When each user last opened it (the reading page). */
  seen?: Record<Id, string>;
  /** The last change an agent made, for 「Agent 刚改过」. */
  agentAt?: string;
  agentBy?: string;
  /** The brief's four sections (brief items only). */
  sections?: BriefSection[];
  digest?: ContextDigest;
  /** Purged for good: only id, project and number stay, so the number is never given again. */
  purged?: boolean;
}

const git = (args: string[], timeout = FETCH_MS) =>
  new Promise<{ ok: boolean; out: string; err: string }>((done) =>
    execFile('git', args, { timeout, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, out, err) => done({ ok: !e, out: String(out).trim(), err: String(err).trim() })),
  );

/** Branch and latest commit of a checkout. */
async function headOf(path: string): Promise<{ branch?: string; commit?: { sha: string; subject: string; at: string } }> {
  const b = await git(['-C', path, 'rev-parse', '--abbrev-ref', 'HEAD'], 10_000);
  const c = await git(['-C', path, 'log', '-1', '--format=%h%x00%s%x00%cI'], 10_000);
  const [sha, subject, at] = c.ok ? c.out.split('\0') : [];
  return { ...(b.ok && b.out ? { branch: b.out } : {}), ...(sha && at ? { commit: { sha, subject: (subject ?? '').slice(0, 200), at: new Date(at).toISOString() } } : {}) };
}

/** An agent writer as the history shows it: Claude Code (by its client name or token label) or another agent. */
function actorOf(agent: string): { kind: 'agent' | 'cc'; name: string; client: string } {
  const cc = /claude/i.test(agent);
  return { kind: cc ? 'cc' : 'agent', name: cc ? 'Claude Code' : agent, client: agent };
}

const FIELD: Record<string, string> = { title: '标题', purpose: '用途', needIds: '关联需求' };

/** One line for a details change: 「用途改为 …」, 「标题、关联需求已改」. */
function metaSummary(before?: Record<string, unknown>, after?: Record<string, unknown>): string {
  const changed = Object.keys(FIELD).filter((k) => JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null));
  if (changed.length === 1 && changed[0] !== 'needIds') return `${FIELD[changed[0]!]}改为「${String(after?.[changed[0]!] ?? '').slice(0, 40)}」`;
  return changed.length ? `${changed.map((k) => FIELD[k]).join('、')}已改` : '详情已改';
}

/** A details change as diff lines. */
function metaLines(before?: Record<string, unknown>, after?: Record<string, unknown>): { op: ' ' | '+' | '-'; text: string }[] {
  const out: { op: ' ' | '+' | '-'; text: string }[] = [];
  for (const k of Object.keys(FIELD)) {
    const a = JSON.stringify(before?.[k] ?? null);
    const b = JSON.stringify(after?.[k] ?? null);
    if (a === b) continue;
    if (before) out.push({ op: '-', text: `${FIELD[k]}：${Array.isArray(before[k]) ? (before[k] as string[]).join('、') : String(before[k] ?? '')}` });
    if (after) out.push({ op: '+', text: `${FIELD[k]}：${Array.isArray(after[k]) ? (after[k] as string[]).join('、') : String(after[k] ?? '')}` });
  }
  return out;
}

/** The item's own text can be edited: md and txt documents, a link's note, the brief. PDF, docx and repos only get a 整理版. */
function editable(r: Reference): boolean {
  if (r.brief || r.kind === 'link') return true;
  if (r.kind !== 'doc' || !r.doc) return false;
  return /\.(md|markdown|txt)$/i.test(r.doc.fileName) || r.doc.mediaType.startsWith('text/');
}

const DOC_KINDS: Record<string, 'md' | 'txt' | 'pdf' | 'docx'> = { md: 'md', markdown: 'md', txt: 'txt', pdf: 'pdf', docx: 'docx' };
const GITHUB = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;

function docKind(fileName: string, mediaType: string): 'md' | 'txt' | 'pdf' | 'docx' | null {
  const ext = fileName.toLowerCase().match(/\.([a-z]+)$/)?.[1] ?? '';
  if (DOC_KINDS[ext]) return DOC_KINDS[ext]!;
  if (mediaType === 'application/pdf') return 'pdf';
  if (mediaType.includes('wordprocessingml')) return 'docx';
  if (mediaType === 'text/markdown') return 'md';
  if (mediaType.startsWith('text/')) return 'txt';
  return null;
}

function siteOf(url: URL): NonNullable<Reference['link']>['site'] {
  const h = url.hostname.toLowerCase();
  if (h === 'notion.so' || h.endsWith('.notion.so') || h.endsWith('.notion.site')) return 'notion';
  if (h === 'overleaf.com' || h.endsWith('.overleaf.com')) return 'overleaf';
  if (h === 'github.com') return 'github';
  return 'web';
}

/** A folder-safe name: letters, digits, dot, dash, underscore. */
const safeName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 60) || 'repo';

/**
 * A project's reference library (「参考」): documents, links and repos, kept as server rows (never
 * events, so installed clients never meet them). Members of the project read and edit it; removal is
 * soft for 30 days. GitHub repos are shallow-cloned under the cc home's `_refs/<project>/`; a local
 * repo must resolve inside a repo root (~/github).
 */
export class ReferenceManager {
  private purgeTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: ApiDeps) {}

  private refreshTimer: ReturnType<typeof setInterval> | null = null;

  /** Items with text but no digest yet get one, one after another (as the person who added them). */
  private async backfillDigests(): Promise<void> {
    let n = 0;
    for (const pid of Object.keys(this.deps.service.current.projects)) {
      for (const r of await this.deps.accounts.referencesOf(pid)) {
        const d = r.doc as Doc;
        if (d.purged || d.ref.deletedAt || d.digest || !(d.text || d.note)) continue;
        await this.makeDigest(r.id, d.ref.addedBy).catch(() => null);
        n++;
      }
    }
    if (n) this.deps.cfg.print(`references: ${n} digest(s) made`);
  }

  /** References from before numbering get theirs: per project in the order they were added, after the highest given (removed ones too). */
  async backfillSeq(): Promise<number> {
    let n = 0;
    for (const pid of Object.keys(this.deps.service.current.projects)) {
      const rows = await this.deps.accounts.referencesOf(pid);
      let max = rows.reduce((m, r) => ((r.doc as Doc).ref.brief ? m : Math.max(m, (r.doc as Doc).ref.seq ?? 0)), 0);
      // Only items with no number at all: the brief's is 0.
      for (const r of rows.filter((x) => (x.doc as Doc).ref.seq == null && !(x.doc as Doc).ref.brief).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        const doc = r.doc as Doc;
        doc.ref.seq = ++max;
        await this.deps.accounts.putReference({ ...r, doc });
        n++;
      }
    }
    if (n) this.deps.cfg.print(`references: numbered ${n} older reference(s)`);
    return n;
  }

  start(): void {
    void this.backfillSeq()
      .then(() => this.backfillDigests())
      .catch((e: unknown) => this.deps.cfg.print(`references numbering: ${(e as Error).message}`));
    const purge = () => void this.purgeOld().catch((e: unknown) => this.deps.cfg.print(`references purge: ${(e as Error).message}`));
    purge();
    this.purgeTimer = setInterval(purge, PURGE_EVERY_MS);
    this.purgeTimer.unref?.();
    // GitHub clones follow their default branch.
    this.refreshTimer = setInterval(() => {
      for (const pid of Object.keys(this.deps.service.current.projects)) void this.refreshRepos(pid).catch(() => undefined);
    }, REFRESH_MS);
    this.refreshTimer.unref?.();
  }

  stop(): void {
    if (this.purgeTimer) clearInterval(this.purgeTimer);
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.purgeTimer = null;
    this.refreshTimer = null;
  }

  /** Fetches a GitHub clone's default branch and moves to it (at most every 10 minutes unless `force`); a local repo only re-reads its head. */
  private async refreshRepo(doc: Doc, force = false): Promise<boolean> {
    const repo = doc.ref.repo;
    if (!repo || repo.state !== 'ready' || !existsSync(repo.path)) return false;
    if (repo.source === 'github') {
      if (!force && repo.fetchedAt && Date.parse(repo.fetchedAt) > this.deps.cfg.now().getTime() - REFRESH_MS) return false;
      // A read-only clone: nothing local to keep, so the fetched head simply replaces it.
      const f = await git(['-C', repo.path, 'fetch', '--depth', '1', '--quiet', 'origin', 'HEAD']);
      const r = f.ok ? await git(['-C', repo.path, 'reset', '--hard', '--quiet', 'FETCH_HEAD'], 20_000) : f;
      repo.fetchedAt = this.now();
      if (r.ok) delete repo.staleSince;
      else repo.staleSince ??= this.now();
    }
    const before = `${repo.branch}|${repo.commit?.sha}`;
    Object.assign(repo, await headOf(repo.path));
    if (repo.source === 'local' && before === `${repo.branch}|${repo.commit?.sha}`) return false;
    await this.save(doc);
    return true;
  }

  /** Every repo of the project brought up to date (a Claude Code turn starts, or the 10-minute timer). */
  async refreshRepos(projectId: Id, force = false): Promise<void> {
    for (const r of await this.deps.accounts.referencesOf(projectId)) {
      const doc = r.doc as Doc;
      if (!doc.purged && !doc.ref.deletedAt && doc.ref.repo) await this.refreshRepo(doc, force).catch((e: unknown) => this.deps.cfg.print(`reference ${doc.ref.id}: refresh ${(e as Error).message}`));
    }
  }

  private now(): string {
    return this.deps.cfg.now().toISOString();
  }

  private roots(): string[] {
    const cc = ccConfigFrom(this.deps.cfg);
    return (cc?.repoRoots ?? [join(homedir(), 'github')]).map((r) => (existsSync(r) ? realpathSync(r) : r));
  }

  private cloneDir(projectId: Id, name: string): string {
    const cc = ccConfigFrom(this.deps.cfg);
    return join(cc?.home ?? join(this.deps.cfg.dataDir, 'refs-home'), '_refs', safeName(projectId), name);
  }

  private member(userId: Id, projectId: Id): void {
    if (!this.deps.service.readable(userId).has(projectId)) throw new ApiError('NOT_A_MEMBER');
  }

  /** Linked needs the caller can still see (deleted ones drop out). */
  private shown(userId: Id, r: Reference, doc?: Doc): Reference {
    const needs = this.deps.service.view(userId).needs;
    const out: Reference = { ...r, needIds: r.needIds.filter((id) => needs[id]?.projectId === r.projectId), textEditable: editable(r) };
    if (doc) {
      const seen = doc.seen?.[userId] ?? '';
      const day = new Date(this.deps.cfg.now().getTime() - 86400_000).toISOString();
      const agentNew = !!doc.agentAt && doc.agentAt > seen && doc.agentAt > day;
      out.agentChangedUnseen = agentNew;
      if (agentNew) out.badge = { kind: 'agentEdited', at: doc.agentAt!, by: actorOf(doc.agentBy ?? 'agent') };
      else if (r.noteUpdatedAt && r.noteUpdatedAt > seen && r.noteUpdatedAt > day) out.badge = { kind: 'digestUpdated', at: r.noteUpdatedAt };
    }
    return out;
  }

  /** The reading page was opened. Not a change: updatedAt and the Claude Code folder stay as they are. */
  async markSeen(userId: Id, projectId: Id, id: string): Promise<{ ok: true }> {
    const doc = await this.load(userId, projectId, id);
    doc.seen = { ...(doc.seen ?? {}), [userId]: this.now() };
    await this.deps.accounts.putReference({ id: doc.ref.id, projectId, createdAt: doc.ref.addedAt, updatedAt: doc.ref.updatedAt, doc });
    return { ok: true };
  }

  // ---------------------------------------------------------------- versions

  /** Who wrote: a person (agent null) or an agent's client name. */
  private async version(doc: Doc, userId: Id, agent: string | null, part: ContextVersionRow['part'], action: ContextVersionRow['action'], extra: { after?: string | null; diff?: string | null; meta?: unknown } = {}): Promise<ContextVersionInfo> {
    if (agent) {
      doc.agentAt = this.now();
      doc.agentBy = agent;
      await this.deps.accounts.putReference({ id: doc.ref.id, projectId: doc.ref.projectId, createdAt: doc.ref.addedAt, updatedAt: doc.ref.updatedAt, doc });
    }
    const row: ContextVersionRow = {
      id: `cv-${randomUUID()}`,
      refId: doc.ref.id,
      projectId: doc.ref.projectId,
      seq: doc.ref.seq,
      at: this.now(),
      userId,
      agent,
      part,
      action,
      after: extra.after ?? null,
      diff: extra.diff ?? null,
      meta: extra.meta ?? null,
    };
    await this.deps.accounts.putContextVersion(row);
    return (await this.numbered(doc.ref.id, doc.ref.title)).find((x) => x.id === row.id)!;
  }

  /** The item's versions with their numbers (1 = oldest) and each one's previous version of the same part, newest first. */
  private async numbered(refId: string, title: string): Promise<ContextVersionInfo[]> {
    const rows = [...(await this.deps.accounts.contextVersions(refId))].reverse();
    const lastOf: Record<string, string> = {};
    const out = rows.map((v, i) => {
      const prev = lastOf[v.part] ?? null;
      lastOf[v.part] = v.id;
      return this.info(v, title, i + 1, prev);
    });
    return out.reverse();
  }

  private info(v: ContextVersionRow, title: string, n = 0, prev: string | null = null): ContextVersionInfo {
    const lines = (v.diff ?? '').split('\n').slice(1);
    const meta = v.meta && typeof v.meta === 'object' ? (v.meta as ContextVersionInfo['meta'] & { why?: string }) : undefined;
    const plus = lines.filter((l) => l.startsWith('+')).length;
    const minus = lines.filter((l) => l.startsWith('-')).length;
    const partName = v.part === 'note' ? '整理版' : v.part === 'text' ? '正文' : '详情';
    const summary =
      v.action === 'add'
        ? v.part === 'meta' ? '加入上下文' : `${partName}原文`
        : v.action === 'remove'
          ? '移到最近删除'
          : v.action === 'restore'
            ? '从最近删除恢复'
            : v.action === 'revert'
              ? `${partName}恢复到早先的版本`
              : v.part === 'meta'
                ? metaSummary(meta?.before, meta?.after)
                : `${partName} +${plus} −${minus} 行`;
    return {
      id: v.id,
      v: n,
      versionId: v.id,
      prevVersionId: prev,
      actor: v.agent ? actorOf(v.agent) : { kind: 'user', id: v.userId, name: this.deps.service.current.users[v.userId]?.displayName ?? v.userId },
      summary,
      ...(meta?.why ? { why: meta.why } : {}),
      plus,
      minus,
      referenceId: v.refId,
      n: v.seq,
      title,
      at: v.at,
      userId: v.userId,
      byName: this.deps.service.current.users[v.userId]?.displayName ?? v.userId,
      agent: v.agent,
      part: v.part,
      action: v.action,
      added: lines.filter((l) => l.startsWith('+')).length,
      removed: lines.filter((l) => l.startsWith('-')).length,
      ...(meta ? { meta } : {}),
    };
  }

  private metaOf(r: Reference): Record<string, unknown> {
    return { title: r.title, purpose: r.purpose, needIds: [...r.needIds] };
  }

  /**
   * Writes an item's text (editable kinds) or 整理版: the whole text, or one exact passage replaced.
   * The first write of a part keeps what was there before as a version, so it can come back.
   */
  async editText(userId: Id, agent: string | null, doc: Doc, part: 'text' | 'note', req: { text?: unknown; replace?: unknown; why?: unknown }): Promise<{ doc: Doc; version: ContextVersionInfo }> {
    if (part !== 'text' && part !== 'note') throw new ApiError('BAD_REQUEST', { field: 'part' });
    if (part === 'text' && !editable(doc.ref)) throw new ApiError('BAD_REQUEST', { field: 'part', reason: 'original_read_only' });
    const before = (part === 'text' ? doc.text : doc.note) ?? '';
    let after: string;
    if (typeof req.text === 'string') after = req.text;
    else if (req.replace && typeof req.replace === 'object' && typeof (req.replace as { old?: unknown }).old === 'string' && typeof (req.replace as { new?: unknown }).new === 'string') {
      const { old, new: nu } = req.replace as { old: string; new: string };
      const at = old ? before.indexOf(old) : -1;
      if (at < 0) throw new ApiError('BAD_REQUEST', { field: 'replace', reason: 'not_found' });
      if (before.indexOf(old, at + 1) >= 0) throw new ApiError('BAD_REQUEST', { field: 'replace', reason: 'not_unique' });
      after = before.slice(0, at) + nu + before.slice(at + old.length);
    } else throw new ApiError('BAD_REQUEST', { field: 'text' });
    if (after.length > REF_TEXT_CHARS) throw new ApiError('TOO_LARGE');
    const history = await this.deps.accounts.contextVersions(doc.ref.id);
    if (before && !history.some((v) => v.part === part)) {
      await this.deps.accounts.putContextVersion({ id: `cv-${randomUUID()}`, refId: doc.ref.id, projectId: doc.ref.projectId, seq: doc.ref.seq, at: doc.ref.addedAt, userId: doc.ref.addedBy, agent: null, part, action: 'add', after: before, diff: null, meta: null });
    }
    if (part === 'text' && doc.ref.brief) after = this.setBriefSections(doc, parseBrief(after).sections, userId, agent);
    if (part === 'text') doc.text = after;
    else {
      doc.note = after;
      doc.ref.noteUpdatedAt = this.now();
    }
    doc.ref.hasNote = !!doc.note;
    await this.save(doc);
    this.scheduleDigest(doc.ref.id, userId);
    const d = lineDiff(before, after);
    const why = typeof req.why === 'string' && req.why.trim() ? req.why.trim().slice(0, 200) : undefined;
    const version = await this.version(doc, userId, agent, part, 'edit', { after, diff: d.diff, ...(why ? { meta: { why } } : {}) });
    return { doc, version };
  }

  async editTextById(userId: Id, projectId: Id, id: string, req: { part?: unknown; text?: unknown; replace?: unknown; why?: unknown }): Promise<{ reference: Reference; version: ContextVersionInfo }> {
    const doc = await this.load(userId, projectId, id);
    const r = await this.editText(userId, null, doc, req.part as 'text' | 'note', req);
    return { reference: this.shown(userId, r.doc.ref), version: r.version };
  }

  async versions(userId: Id, projectId: Id, id: string, by: 'me' | 'agent' | 'all' = 'all'): Promise<{ versions: ContextVersionInfo[] }> {
    this.member(userId, projectId);
    const row = await this.deps.accounts.reference(id);
    if (!row || row.projectId !== projectId) throw new ApiError('NOT_FOUND');
    const all = await this.numbered(id, (row.doc as Doc).ref.title);
    const versions = by === 'me' ? all.filter((v) => v.actor.kind === 'user' && v.actor.id === userId) : by === 'agent' ? all.filter((v) => v.actor.kind !== 'user') : all;
    return { versions };
  }

  /** The whole text of `part` as of version `v` (its own snapshot, else the latest earlier one; the item's text when there is none). */
  private textAt(rows: ContextVersionRow[], part: 'text' | 'note', upTo: number): string {
    for (let i = upTo; i >= 0; i--) if (rows[i]!.part === part && rows[i]!.after !== null) return rows[i]!.after!;
    return '';
  }

  async versionOne(userId: Id, projectId: Id, versionId: string): Promise<ContextVersionInfo & { after: string | null; diff: string | null; lines: { op: ' ' | '+' | '-'; text: string }[] }> {
    this.member(userId, projectId);
    const v = await this.deps.accounts.contextVersion(versionId);
    if (!v || v.projectId !== projectId) throw new ApiError('NOT_FOUND');
    const row = await this.deps.accounts.reference(v.refId);
    const info = (await this.numbered(v.refId, row ? (row.doc as Doc).ref.title : '')).find((x) => x.id === v.id)!;
    let lines: { op: ' ' | '+' | '-'; text: string }[] = [];
    if (v.part !== 'meta') {
      const rows = [...(await this.deps.accounts.contextVersions(v.refId))].reverse();
      const i = rows.findIndex((x) => x.id === v.id);
      lines = lineOps(i > 0 ? this.textAt(rows, v.part, i - 1) : '', v.after ?? '');
    } else lines = metaLines(info.meta?.before, info.meta?.after);
    return { ...info, after: v.after, diff: v.diff, lines };
  }

  /** Between versions `from` and `to` (by number; default the newest and the one before it), for the reading page. */
  async diff(userId: Id, projectId: Id, id: string, from?: number, to?: number): Promise<import('@meetless/api').ContextDiff> {
    this.member(userId, projectId);
    const row = await this.deps.accounts.reference(id);
    if (!row || row.projectId !== projectId) throw new ApiError('NOT_FOUND');
    const rows = [...(await this.deps.accounts.contextVersions(id))].reverse();
    if (!rows.length) throw new ApiError('NOT_FOUND', { field: 'v' });
    const t = Math.min(Math.max(1, to ?? rows.length), rows.length);
    const target = rows[t - 1]!;
    const f = Math.max(0, Math.min(from ?? t - 1, t));
    const info = (await this.numbered(id, (row.doc as Doc).ref.title)).find((x) => x.id === target.id)!;
    const sections =
      target.part === 'meta'
        ? [{ title: '详情', lines: metaLines(info.meta?.before, info.meta?.after) }]
        : sectionedDiff(f > 0 ? this.textAt(rows, target.part, f - 1) : '', this.textAt(rows, target.part, t - 1));
    const plus = sections.reduce((n, s) => n + s.lines.filter((l) => l.op === '+').length, 0);
    const minus = sections.reduce((n, s) => n + s.lines.filter((l) => l.op === '-').length, 0);
    return { from: f, to: t, actor: info.actor, at: info.at, ...(info.why ? { why: info.why } : {}), plus, minus, part: target.part, sections };
  }

  /**
   * `to`: back to a version (its text or 整理版; for details, the fields it set). `undo`: take a version's
   * change back (the text before it; details as they were; a removal restored). A new version; nothing is lost.
   */
  async revert(userId: Id, projectId: Id, req: { versionId?: unknown; referenceId?: unknown; v?: unknown; mode?: unknown }, agent: string | null = null): Promise<{ reference: Reference; version: ContextVersionInfo; versionId: string }> {
    this.member(userId, projectId);
    let v: ContextVersionRow | null = null;
    if (typeof req.versionId === 'string') v = await this.deps.accounts.contextVersion(req.versionId);
    else if (typeof req.referenceId === 'string' && req.v !== undefined) v = [...(await this.deps.accounts.contextVersions(req.referenceId))].reverse()[Number(req.v) - 1] ?? null;
    if (!v || v.projectId !== projectId) throw new ApiError('NOT_FOUND');
    const undo = req.mode === 'undo';
    const row = await this.deps.accounts.reference(v.refId);
    if (!row || (row.doc as Doc).purged) throw new ApiError('NOT_FOUND');
    const doc = row.doc as Doc;
    const done = (x: { reference: Reference; version: ContextVersionInfo }) => ({ ...x, versionId: x.version.id });
    if (v.part === 'text' || v.part === 'note') {
      const before = (v.part === 'text' ? doc.text : doc.note) ?? '';
      let after = v.after ?? '';
      if (undo) {
        const rows = [...(await this.deps.accounts.contextVersions(v.refId))].reverse();
        const i = rows.findIndex((x) => x.id === v!.id);
        after = i > 0 ? this.textAt(rows, v.part, i - 1) : '';
      }
      if (v.part === 'text') doc.text = after;
      else {
        doc.note = after || null;
        doc.ref.noteUpdatedAt = this.now();
      }
      doc.ref.hasNote = !!doc.note;
      await this.save(doc);
      if (v.part === 'text' && doc.ref.brief) this.setBriefSections(doc, parseBrief(after).sections, userId, agent);
      if (doc.ref.brief) await this.save(doc);
      this.scheduleDigest(doc.ref.id, userId);
      const version = await this.version(doc, userId, agent, v.part, 'revert', { after, diff: lineDiff(before, after).diff, meta: { from: v.id } });
      return done({ reference: this.shown(userId, doc.ref, doc), version });
    }
    const m = v.meta as { after?: Record<string, unknown>; before?: Record<string, unknown> } | null;
    // Undo goes back to the details before that version; `to` to the details it set.
    const target = undo ? m?.before : m?.after;
    if ((v.action === 'remove' && undo) || (v.action === 'restore' && !undo)) {
      if (doc.ref.deletedAt) delete doc.ref.deletedAt;
    } else if ((v.action === 'restore' && undo) || (v.action === 'remove' && !undo) || (v.action === 'add' && undo)) {
      if (!doc.ref.deletedAt) doc.ref.deletedAt = this.now();
    } else if (target) {
      // An update is undone: the details as they were before it.
      const was = this.metaOf(doc.ref);
      if (typeof target.title === 'string') doc.ref.title = target.title;
      if (target.purpose === null || typeof target.purpose === 'string') doc.ref.purpose = target.purpose as string | null;
      if (Array.isArray(target.needIds)) doc.ref.needIds = target.needIds as string[];
      await this.save(doc);
      const version = await this.version(doc, userId, agent, 'meta', 'revert', { meta: { before: was, after: this.metaOf(doc.ref), from: v.id } });
      return done({ reference: this.shown(userId, doc.ref, doc), version });
    } else throw new ApiError('BAD_REQUEST', { field: 'versionId' });
    await this.save(doc);
    const version = await this.version(doc, userId, agent, 'meta', 'revert', { meta: { from: v.id } });
    return done({ reference: this.shown(userId, doc.ref, doc), version });
  }

  async activity(userId: Id, projectId: Id, before?: string, limit = 50): Promise<{ items: ContextVersionInfo[] }> {
    this.member(userId, projectId);
    const rows = await this.deps.accounts.contextActivity(projectId, Math.max(1, Math.min(limit, 200)), before);
    const titles = new Map((await this.deps.accounts.referencesOf(projectId)).map((r) => [r.id, (r.doc as Doc).ref.title]));
    // With each item's numbering, so v and prevVersionId match the item's own history.
    const byRef = new Map<string, ContextVersionInfo[]>();
    for (const id of new Set(rows.map((r) => r.refId))) byRef.set(id, await this.numbered(id, titles.get(id) ?? ''));
    return { items: rows.map((v) => byRef.get(v.refId)!.find((x) => x.id === v.id) ?? this.info(v, titles.get(v.refId) ?? '')) };
  }

  // ---------------------------------------------------------------- MCP writes (by number)

  async agentUpdate(userId: Id, agent: string, projectId: Id, n: number, req: { title?: unknown; purpose?: unknown; needCodes?: unknown; why?: unknown }): Promise<Reference> {
    const doc = await this.byNumber(userId, projectId, n);
    const upd: { title?: unknown; purpose?: unknown; needIds?: unknown; why?: unknown } = { title: req.title, purpose: req.purpose, why: (req as { why?: unknown }).why };
    if (req.needCodes !== undefined) {
      if (!Array.isArray(req.needCodes)) throw new ApiError('BAD_REQUEST', { field: 'needCodes' });
      const view = this.deps.service.view(userId);
      upd.needIds = (req.needCodes as unknown[]).map((c) => {
        const x = Object.values(view.needs).find((y) => y.projectId === projectId && y.code === String(c).trim());
        if (!x) throw new ApiError('BAD_REQUEST', { field: 'needCodes', code: c });
        return x.id;
      });
    }
    return this.update(userId, projectId, doc.ref.id, upd, agent);
  }

  async agentEdit(userId: Id, agent: string, projectId: Id, n: number, req: { part?: unknown; text?: unknown; replace?: unknown; why?: unknown }): Promise<{ n: number; part: 'text' | 'note'; versionId: string; chars: number }> {
    const doc = n === 0 ? await this.brief(userId, projectId) : await this.byNumber(userId, projectId, n);
    const part = req.part === 'note' ? 'note' : 'text';
    const r = await this.editText(userId, agent, doc, part, req);
    return { n, part, versionId: r.version.id, chars: ((part === 'text' ? r.doc.text : r.doc.note) ?? '').length };
  }

  async agentRemove(userId: Id, agent: string, projectId: Id, n: number): Promise<{ ok: true }> {
    const doc = await this.byNumber(userId, projectId, n);
    return this.remove(userId, projectId, doc.ref.id, agent);
  }

  /** Sets the brief's sections from parsed texts (a changed section gets this writer and time); returns the rendered text. */
  private setBriefSections(doc: Doc, texts: Partial<Record<BriefKey, string>>, userId: Id, agent: string | null, at = this.now()): string {
    const old = doc.sections ?? [];
    doc.sections = BRIEF_SECTIONS.map(({ key }) => {
      const prev = old.find((x) => x.key === key);
      const text = texts[key] ?? prev?.text ?? '';
      return prev && prev.text === text ? prev : { key, text, userId, agent, at };
    });
    return renderBrief(doc.sections);
  }

  /** The brief as the app shows it. */
  async briefView(userId: Id, projectId: Id): Promise<ContextBrief> {
    this.member(userId, projectId);
    const row = (await this.deps.accounts.referencesOf(projectId)).find((r) => (r.doc as Doc).ref.brief && !(r.doc as Doc).purged && !(r.doc as Doc).ref.deletedAt);
    const doc = row?.doc as Doc | undefined;
    const view = this.deps.service.view(userId);
    const who = (s: { userId: string; agent: string | null }) => (s.agent ? actorOf(s.agent) : { kind: 'user' as const, id: s.userId, name: this.deps.service.current.users[s.userId]?.displayName ?? s.userId });
    const versions = doc ? await this.numbered(doc.ref.id, doc.ref.title) : [];
    return {
      referenceId: doc?.ref.id ?? null,
      v: versions.length,
      by: versions[0]?.actor ?? null,
      at: versions[0]?.at ?? null,
      sections: BRIEF_SECTIONS.map(({ key, title }) => {
        const s = doc?.sections?.find((x) => x.key === key);
        const c = citations(s?.text ?? '');
        const needIds = c.codes.flatMap((code) => {
          const n = Object.values(view.needs).find((x) => x.projectId === projectId && x.code === code);
          return n ? [n.id] : [];
        });
        return { key, title, text: s?.text ?? '', by: s ? who(s) : null, at: s?.at ?? null, refs: c.refs, needIds };
      }),
    };
  }

  /** One section of the brief written in the app (or by an agent): a new version of [0]. */
  async briefUpdate(userId: Id, projectId: Id, req: { key?: unknown; text?: unknown; why?: unknown }, agent: string | null = null): Promise<ContextBrief> {
    const key = BRIEF_SECTIONS.find((s) => s.key === req.key)?.key;
    if (!key) throw new ApiError('BAD_REQUEST', { field: 'key' });
    if (typeof req.text !== 'string') throw new ApiError('BAD_REQUEST', { field: 'text' });
    if (req.text.length > 20_000) throw new ApiError('TOO_LARGE');
    const doc = await this.brief(userId, projectId);
    const before = doc.text ?? '';
    const after = this.setBriefSections(doc, { [key]: req.text.trim() }, userId, agent);
    if (after === before) return this.briefView(userId, projectId);
    doc.text = after;
    await this.save(doc);
    const why = typeof req.why === 'string' && req.why.trim() ? req.why.trim().slice(0, 200) : undefined;
    await this.version(doc, userId, agent, 'text', 'edit', { after, diff: lineDiff(before, after).diff, meta: { section: key, ...(why ? { why } : {}) } });
    return this.briefView(userId, projectId);
  }

  // ---------------------------------------------------------------- digest

  private digestTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Generated again a little after the last write (one model call per burst of edits). */
  scheduleDigest(id: string, userId: Id, delay = 20_000): void {
    clearTimeout(this.digestTimers.get(id));
    const t = setTimeout(() => {
      this.digestTimers.delete(id);
      void this.makeDigest(id, userId).catch((e: unknown) => this.deps.cfg.print(`reference ${id}: digest ${(e as Error).message}`));
    }, delay);
    t.unref?.();
    this.digestTimers.set(id, t);
  }

  /** Blocks and TOC from the 整理版 (else the text); key points and need anchors from DeepSeek when it is on. */
  async makeDigest(id: string, userId: Id): Promise<ContextDigest | null> {
    const row = await this.deps.accounts.reference(id);
    if (!row) return null;
    const doc = row.doc as Doc;
    if (doc.purged || doc.ref.deletedAt) return null;
    const of: 'text' | 'note' = doc.note ? 'note' : 'text';
    const body = (of === 'note' ? doc.note : doc.text) ?? '';
    if (!body.trim()) return null;
    const blocks = blocksOf(body);
    const view = this.deps.service.view(userId);
    const needs = Object.values(view.needs).filter((n) => n.projectId === doc.ref.projectId);
    const byCode = new Map(needs.map((n) => [n.code, n.id]));
    let points: ContextDigest['points'] = [];
    let anchors: ContextDigest['anchors'] = [];
    let model: string | null = null;
    const ai = this.deps.ai;
    if (ai?.enabled) {
      let used = 0;
      const lines: string[] = [];
      for (const b of blocks) {
        const line = `${b.id} [${b.kind}] ${b.text.replace(/\s+/g, ' ').slice(0, 300)}`;
        if (used + line.length > 9000) break;
        lines.push(line);
        used += line.length;
      }
      const user = `Document: ${doc.ref.title}${doc.ref.purpose ? ` (${doc.ref.purpose})` : ''}\nNeeds:\n${needs.slice(0, 40).map((n) => `${n.code} ${n.title}`).join('\n') || '-'}\n\nBlocks:\n${lines.join('\n')}`;
      const out = await ai.json(userId, 'reference', DIGEST_PROMPT, user, 900).catch(() => null);
      try {
        const j = out ? (JSON.parse(out) as { points?: unknown; anchors?: unknown }) : {};
        const ids = new Set(blocks.map((b) => b.id));
        const codes = (v: unknown) => (Array.isArray(v) ? v.flatMap((c) => (byCode.has(String(c).trim()) ? [byCode.get(String(c).trim())!] : [])) : []);
        points = (Array.isArray(j.points) ? j.points : []).slice(0, 5).flatMap((p) => {
          const x = p as { text?: unknown; block?: unknown; needs?: unknown };
          if (typeof x.text !== 'string' || !x.text.trim()) return [];
          const blk = typeof x.block === 'string' && ids.has(x.block) ? blocks.find((b) => b.id === x.block) : undefined;
          const n = [...new Set(codes(x.needs))];
          return [{ text: x.text.trim().replace(/[·•]/g, '').slice(0, 80), ...(n.length ? { needIds: n, needId: n[0] } : {}), ...(blk ? { anchor: blk.id, offset: blk.offset } : {}) }];
        });
        anchors = (Array.isArray(j.anchors) ? j.anchors : []).slice(0, 20).flatMap((a) => {
          const x = a as { block?: unknown; needs?: unknown };
          const blk = typeof x.block === 'string' ? blocks.find((b) => b.id === x.block) : undefined;
          const n = [...new Set(codes(x.needs))];
          return blk && n.length ? [{ blockId: blk.id, offset: blk.offset, length: blk.text.length, needIds: n }] : [];
        });
        for (const a of anchors) {
          const b = blocks.find((x) => x.id === a.blockId)!;
          b.needIds = [...new Set([...(b.needIds ?? []), ...a.needIds])];
        }
        model = ai.model;
      } catch {
        // An unusable answer: blocks and TOC only.
      }
    }
    const toc = blocks.filter((b) => b.kind === 'h').map((b) => ({ title: b.text, level: b.level ?? 1, anchor: b.id, offset: b.offset }));
    // Re-read: it may have changed while the model was thinking.
    const again = await this.deps.accounts.reference(id);
    if (!again) return null;
    const cur = again.doc as Doc;
    const digest: ContextDigest = { v: (cur.digest?.v ?? 0) + 1, by: { kind: 'agent', name: model ? 'DeepSeek' : 'Meetless' }, at: this.now(), model, of, points, toc, blocks, anchors };
    cur.digest = digest;
    await this.deps.accounts.putReference({ ...again, doc: cur });
    return digest;
  }

  /** The brief [0]: the live one, or a new empty one (its first write fills it). */
  private async brief(userId: Id, projectId: Id): Promise<Doc> {
    this.member(userId, projectId);
    const row = (await this.deps.accounts.referencesOf(projectId)).find((r) => (r.doc as Doc).ref.brief && !(r.doc as Doc).purged);
    if (row) {
      const doc = row.doc as Doc;
      if (doc.ref.deletedAt) delete doc.ref.deletedAt;
      return doc;
    }
    const at = this.now();
    const doc: Doc = { ref: { id: `ref-${randomUUID()}`, projectId, seq: 0, kind: 'doc', brief: true, title: '项目上下文简报', purpose: '背景、约束、关键决定、当前状态', needIds: [], addedBy: userId, addedAt: at, updatedAt: at, via: 'mcp' }, text: '', sections: [] };
    await this.save(doc);
    return doc;
  }

  private async load(userId: Id, projectId: Id, id: string, deleted = false): Promise<Doc> {
    this.member(userId, projectId);
    const row = await this.deps.accounts.reference(id);
    if (!row || row.projectId !== projectId || (row.doc as Doc).purged) throw new ApiError('NOT_FOUND');
    const doc = row.doc as Doc;
    if (!!doc.ref.deletedAt !== deleted) throw new ApiError(deleted ? 'BAD_REQUEST' : 'NOT_FOUND', deleted ? { field: 'deletedAt' } : undefined);
    return doc;
  }

  private async save(doc: Doc): Promise<void> {
    doc.ref.updatedAt = this.now();
    await this.deps.accounts.putReference({ id: doc.ref.id, projectId: doc.ref.projectId, createdAt: doc.ref.addedAt, updatedAt: doc.ref.updatedAt, doc });
    this.deps.cc?.refresh(doc.ref.projectId);
  }

  private checkNeeds(userId: Id, projectId: Id, ids: unknown): Id[] {
    if (ids === undefined || ids === null) return [];
    if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) throw new ApiError('BAD_REQUEST', { field: 'needIds' });
    const needs = this.deps.service.view(userId).needs;
    for (const id of ids as string[]) if (needs[id]?.projectId !== projectId) throw new ApiError('BAD_REQUEST', { field: 'needIds' });
    return [...new Set(ids as string[])];
  }

  /** Every live reference of the project (in-process callers: agent context, cc folder, handoffs). */
  async live(projectId: Id): Promise<{ ref: Reference; text: string | null; doc: Doc }[]> {
    const rows = await this.deps.accounts.referencesOf(projectId);
    return rows
      .map((r) => r.doc as Doc)
      .filter((d) => !d.purged && !d.ref.deletedAt)
      .sort((a, b) => (a.ref.seq ?? 0) - (b.ref.seq ?? 0))
      .map((d) => ({ ref: d.ref, text: d.text ?? null, doc: d }));
  }

  async list(userId: Id, projectId: Id, needId?: string): Promise<{ references: Reference[]; byNeed: Record<Id, number> }> {
    this.member(userId, projectId);
    const all = (await this.live(projectId)).map((d) => this.shown(userId, d.ref, d.doc));
    const byNeed: Record<Id, number> = {};
    for (const r of all) for (const n of r.needIds) byNeed[n] = (byNeed[n] ?? 0) + 1;
    // The brief is not a library item (MCP and the Claude Code folder only, for now).
    const references = (needId ? all.filter((r) => r.needIds.includes(needId)) : all).filter((r) => !r.brief).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    return { references, byNeed };
  }

  async get(userId: Id, projectId: Id, id: string): Promise<ReferenceDetail> {
    const doc = await this.load(userId, projectId, id);
    // Opening a repo brings it up to date (a GitHub clone at most every 10 minutes).
    if (doc.ref.repo) await this.refreshRepo(doc).catch(() => false);
    const out: ReferenceDetail = { ...this.shown(userId, doc.ref, doc), ...(doc.text ? { text: doc.text.slice(0, 20_000) } : {}), ...(doc.note ? { note: doc.note.slice(0, 50_000) } : {}), ...(doc.digest ? { digest: doc.digest } : {}) };
    const repo = doc.ref.repo;
    if (repo?.state === 'ready' && existsSync(repo.path)) {
      const readme = readdirSync(repo.path).find((f) => /^readme(\.(md|markdown|txt|rst))?$/i.test(f));
      if (readme) out.readme = readFileSync(join(repo.path, readme), 'utf8').split('\n').slice(0, 40).join('\n').slice(0, 4000);
      const tree: { name: string; dir: boolean }[] = [];
      const list = (rel: string, depth: number) => {
        let entries: import('node:fs').Dirent[] = [];
        try {
          entries = readdirSync(join(repo.path, rel), { withFileTypes: true });
        } catch {
          return;
        }
        for (const e of entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))) {
          if (e.name === '.git' || e.name === 'node_modules' || tree.length >= 200) continue;
          const p = rel ? `${rel}/${e.name}` : e.name;
          tree.push({ name: p, dir: e.isDirectory() });
          if (e.isDirectory() && depth < 1) list(p, depth + 1);
        }
      };
      list('', 0);
      out.tree = tree;
    }
    return out;
  }

  /** Whether the user may point references at the server's own folders (local repos, the ~/github list). */
  private mayUseLocal(userId: Id): boolean {
    return ccConfigFrom(this.deps.cfg)?.users.has(userId) ?? false;
  }

  async repos(userId: Id): Promise<{ repos: { path: string; name: string; branch: string | null; lastCommitAt: string | null }[] }> {
    if (!this.mayUseLocal(userId)) return { repos: [] };
    const out: { path: string; name: string; branch: string | null; lastCommitAt: string | null }[] = [];
    const home = homedir();
    for (const root of this.roots()) {
      let entries: import('node:fs').Dirent[] = [];
      try {
        entries = readdirSync(root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.') || !existsSync(join(root, e.name, '.git'))) continue;
        const full = join(root, e.name);
        const h = await headOf(full);
        out.push({ path: full.startsWith(home + sep) ? `~${full.slice(home.length)}` : full, name: e.name, branch: h.branch ?? null, lastCommitAt: h.commit?.at ?? null });
      }
    }
    return { repos: out.sort((a, b) => (b.lastCommitAt ?? '').localeCompare(a.lastCommitAt ?? '')) };
  }

  async add(userId: Id, projectId: Id, req: ReferenceAddReq, via: NonNullable<Reference['via']> = 'upload'): Promise<Reference> {
    this.member(userId, projectId);
    const str = (v: unknown, field: string, max = 400): string | null => {
      if (v === undefined || v === null || v === '') return null;
      if (typeof v !== 'string') throw new ApiError('BAD_REQUEST', { field });
      return v.trim().slice(0, max) || null;
    };
    const title = str(req.title, 'title', 120);
    const purpose = str(req.purpose, 'purpose', 200);
    const needIds = this.checkNeeds(userId, projectId, req.needIds);
    const at = this.now();
    // The next number in the project: past every reference it ever had (purged ones keep theirs).
    const seq = (await this.deps.accounts.referencesOf(projectId)).reduce((m, r) => ((r.doc as Doc).ref.brief ? m : Math.max(m, (r.doc as Doc).ref.seq ?? 0)), 0) + 1;
    const base = { id: `ref-${randomUUID()}`, projectId, seq, title: '', purpose, needIds, addedBy: userId, addedAt: at, updatedAt: at, via };
    let ref: Reference;
    let text: string | null = null;
    if (req.kind === 'doc') {
      const blobHash = str(req.blobHash, 'blobHash');
      if (!blobHash) throw new ApiError('BAD_REQUEST', { field: 'blobHash' });
      const meta = await this.deps.service.blobMeta.get(blobHash);
      if (!meta || !(await this.deps.service.canReadBlob(userId, blobHash))) throw new ApiError('NOT_AUTHORISED');
      const fileName = str(req.fileName, 'fileName', 200) ?? 'document';
      const mediaType = str(req.mediaType, 'mediaType') ?? meta.mediaType;
      const kind = docKind(fileName, mediaType);
      if (!kind) throw new ApiError('BAD_REQUEST', { field: 'fileName' });
      ref = { ...base, kind: 'doc', title: title ?? fileName.replace(/\.[a-z0-9]+$/i, ''), doc: { blobHash, fileName, mediaType, size: meta.size } };
      try {
        text = (await extractText(kind, await this.deps.service.blobFiles.readBytes(blobHash))).slice(0, Math.min(MAX_IMPORT_CHARS, REF_TEXT_CHARS));
      } catch (e) {
        // Kept without text (a scan, an odd file): it still opens; agents only see its title and purpose.
        this.deps.cfg.print(`reference ${ref.id}: no text (${(e as Error).message})`);
      }
    } else if (req.kind === 'link') {
      const raw = str(req.url, 'url', 2000);
      let url: URL;
      try {
        url = new URL(raw ?? '');
      } catch {
        throw new ApiError('BAD_REQUEST', { field: 'url' });
      }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ApiError('BAD_REQUEST', { field: 'url' });
      const shortTitle = `${url.hostname}${url.pathname === '/' ? '' : url.pathname}`.slice(0, 120);
      ref = { ...base, kind: 'link', title: title ?? shortTitle, link: { url: url.toString(), site: siteOf(url) } };
    } else if (req.kind === 'repo') {
      const url = str(req.url, 'url', 300);
      const path = str(req.path, 'path', 500);
      if (!!url === !!path) throw new ApiError('BAD_REQUEST', { field: url ? 'path' : 'url' });
      const taken = new Set((await this.live(projectId)).flatMap((d) => (d.ref.repo ? [d.ref.repo.name] : [])));
      const unique = (n: string) => {
        let name = safeName(n);
        for (let i = 2; taken.has(name); i++) name = `${safeName(n)}-${i}`;
        return name;
      };
      if (url) {
        const m = GITHUB.exec(url);
        if (!m) throw new ApiError('BAD_REQUEST', { field: 'url' });
        const name = unique(m[2]!);
        const dir = this.cloneDir(projectId, name);
        ref = { ...base, kind: 'repo', title: title ?? `${m[1]}/${m[2]}`, repo: { source: 'github', url: `https://github.com/${m[1]}/${m[2]}`, path: dir, name, state: 'cloning' } };
      } else {
        if (!this.mayUseLocal(userId)) throw new ApiError('NOT_AUTHORISED', { field: 'path' });
        const real = this.localRepo(path!);
        ref = { ...base, kind: 'repo', title: title ?? basename(real), repo: { source: 'local', url: null, path: real, name: unique(basename(real)), state: 'ready', ...(await headOf(real)) } };
      }
    } else throw new ApiError('BAD_REQUEST', { field: 'kind' });
    const doc: Doc = { ref, text };
    await this.save(doc);
    await this.version(doc, userId, via === 'mcp' ? 'agent' : null, 'meta', 'add', { meta: { after: this.metaOf(ref) } });
    if (ref.repo?.source === 'github') void this.clone(doc, userId);
    else if (!purpose) void this.autoPurpose(userId, ref.id);
    if (text) this.scheduleDigest(ref.id, userId, 3000);
    return this.shown(userId, ref);
  }

  /** A local repo: an existing directory whose real path is inside a repo root. */
  private localRepo(p: string): string {
    const expanded = p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p;
    let real: string;
    try {
      real = realpathSync(resolve(expanded));
      if (!statSync(real).isDirectory()) throw new Error('not a directory');
    } catch {
      throw new ApiError('BAD_REQUEST', { field: 'path' });
    }
    if (!this.roots().some((root) => real === root || real.startsWith(root + sep))) throw new ApiError('BAD_REQUEST', { field: 'path' });
    return real;
  }

  /** No purpose given: the model writes one line from the title, the text, a repo's README or the URL (purposeAuto). */
  private async autoPurpose(userId: Id, id: string): Promise<void> {
    const ai = this.deps.ai;
    if (!ai?.enabled) return;
    const row = await this.deps.accounts.reference(id);
    if (!row) return;
    const doc = row.doc as Doc;
    const r = doc.ref;
    if (r.purpose || doc.purged || r.deletedAt) return;
    const p = this.deps.service.current.projects[r.projectId];
    let body = doc.text ?? '';
    if (!body && r.repo?.state === 'ready' && existsSync(r.repo.path)) {
      const readme = readdirSync(r.repo.path).find((f) => /^readme(\.(md|markdown|txt|rst))?$/i.test(f));
      if (readme) body = readFileSync(join(r.repo.path, readme), 'utf8');
    }
    const needs = Object.values(this.deps.service.view(userId).needs)
      .filter((n) => n.projectId === r.projectId)
      .slice(0, 20)
      .map((n) => `${n.code} ${n.title}`)
      .join('\n');
    const user = `Project: ${p?.name ?? ''}${p?.description ? ` (${p.description.slice(0, 160)})` : ''}\nNeeds:\n${needs || '-'}\n\nReference (${r.kind}): ${r.title}\n${r.link?.url ?? r.repo?.url ?? r.repo?.path ?? r.doc?.fileName ?? ''}\n\n${body.slice(0, 2500)}`;
    const out = await ai
      .json(userId, 'reference', 'You write the purpose line of a reference material in a project tool: what it is useful for in this project. Simplified Chinese, at most 30 characters, plain, no dot symbols. Answer JSON {"purpose":"..."}.', user, 120)
      .catch(() => null);
    let purpose: string | null = null;
    try {
      const v = out ? (JSON.parse(out) as { purpose?: unknown }).purpose : null;
      purpose = typeof v === 'string' && v.trim() ? v.trim().replace(/[·•]/g, '').slice(0, 60) : null;
    } catch {
      purpose = null;
    }
    if (!purpose) return;
    // Re-read: the user may have written one meanwhile.
    const again = await this.deps.accounts.reference(id);
    const cur = again?.doc as Doc | undefined;
    if (!cur || cur.ref.purpose || cur.purged) return;
    cur.ref.purpose = purpose;
    cur.ref.purposeAuto = true;
    await this.save(cur);
  }

  /** The live item numbered `n` (MCP tools address items by number). */
  private async byNumber(userId: Id, projectId: Id, n: number): Promise<Doc> {
    this.member(userId, projectId);
    if (!Number.isInteger(n) || n < 0) throw new ApiError('BAD_REQUEST', { field: 'n' });
    const row = (await this.deps.accounts.referencesOf(projectId)).find((r) => (r.doc as Doc).ref.seq === n && !(r.doc as Doc).purged && !(r.doc as Doc).ref.deletedAt);
    if (!row) throw new ApiError('NOT_FOUND', { field: 'n' });
    return row.doc as Doc;
  }

  /** The text read_context pages through: a document's (extracted) text, a link's URL, a repo's README and files. */
  private async textOf(userId: Id, doc: Doc): Promise<string> {
    const r = doc.ref;
    if (r.kind === 'link') return `${r.link?.url ?? ''}\n${doc.text ?? ''}`.trim();
    if (r.kind === 'repo') {
      const d = await this.get(userId, r.projectId, r.id);
      const where = `${r.repo?.url ?? r.repo?.path ?? ''}${d.repo?.branch ? ` (${d.repo.branch}${d.repo.commit ? `@${d.repo.commit.sha}` : ''})` : ''}`;
      return `${where}\n\n# README\n${d.readme ?? '(none)'}\n\n# Files\n${(d.tree ?? []).map((t) => `${t.name}${t.dir ? '/' : ''}`).join('\n')}`;
    }
    return doc.text ?? '';
  }

  async agentList(userId: Id, projectId: Id): Promise<{ items: ContextListItem[] }> {
    this.member(userId, projectId);
    const view = this.deps.service.view(userId);
    const items = (await this.live(projectId)).map(({ ref, text }) => ({
      n: ref.seq,
      title: ref.title,
      kind: ref.brief ? ('brief' as const) : ref.kind,
      purpose: ref.purpose,
      needs: ref.needIds.flatMap((id) => (view.needs[id]?.projectId === projectId ? [view.needs[id]!.code] : [])),
      updatedAt: ref.updatedAt,
      hasNote: !!ref.hasNote,
      chars: text?.length ?? 0,
    }));
    return { items };
  }

  async agentRead(userId: Id, projectId: Id, n: number, part: 'text' | 'note', offset = 0, limit = 20_000): Promise<ContextRead> {
    const doc = await this.byNumber(userId, projectId, n);
    const full = part === 'note' ? (doc.note ?? '') : await this.textOf(userId, doc);
    const start = Math.max(0, Math.min(offset, full.length));
    const size = Math.max(1, Math.min(limit, 50_000));
    const end = Math.min(full.length, start + size);
    return { n, title: doc.ref.title, kind: doc.ref.brief ? 'brief' : doc.ref.kind, part, text: full.slice(start, end), offset: start, total: full.length, ...(end < full.length ? { next: end } : {}) };
  }

  async agentSearch(userId: Id, q: string, projectId?: Id, limit = 20): Promise<{ hits: ContextHit[] }> {
    const needle = q.trim().toLowerCase();
    if (!needle) throw new ApiError('BAD_REQUEST', { field: 'q' });
    const pids = projectId ? [projectId] : [...this.deps.service.readable(userId)];
    if (projectId) this.member(userId, projectId);
    const words = needle.split(/\s+/).filter(Boolean);
    const hits: ContextHit[] = [];
    const cap = Math.max(1, Math.min(limit, 100));
    for (const pid of pids) {
      for (const row of await this.deps.accounts.referencesOf(pid)) {
        const doc = row.doc as Doc;
        if (doc.purged || doc.ref.deletedAt) continue;
        const parts: [ContextHit['part'], string][] = [['title', doc.ref.title], ['purpose', doc.ref.purpose ?? ''], ['text', doc.text ?? ''], ['note', doc.note ?? '']];
        for (const [part, body] of parts) {
          const low = body.toLowerCase();
          // The phrase, else every word somewhere in this part (at the first word's place).
          let at = low.indexOf(needle);
          if (at < 0 && words.length > 1 && words.every((w) => low.includes(w))) at = low.indexOf(words[0]!);
          if (at < 0) continue;
          const from = Math.max(0, at - 80);
          hits.push({ projectId: pid, n: doc.ref.seq, title: doc.ref.title, part, offset: at, snippet: `${from > 0 ? '…' : ''}${body.slice(from, at + needle.length + 120).replace(/\s+/g, ' ').trim()}…` });
          if (hits.length >= cap) return { hits };
        }
      }
    }
    return { hits };
  }

  /** MCP add_reference: need codes for ids, and a document from the text passed. */
  async agentAdd(userId: Id, req: { projectId: string; kind: unknown; title?: unknown; purpose?: unknown; url?: unknown; path?: unknown; text?: unknown; fileName?: unknown; needCodes?: unknown }): Promise<Reference> {
    this.member(userId, req.projectId);
    const view = this.deps.service.view(userId);
    const codes = Array.isArray(req.needCodes) ? req.needCodes.filter((c): c is string => typeof c === 'string') : [];
    const needIds = codes.map((c) => {
      const n = Object.values(view.needs).find((x) => x.projectId === req.projectId && x.code === c.trim());
      if (!n) throw new ApiError('BAD_REQUEST', { field: 'needCodes', code: c });
      return n.id;
    });
    const add: ReferenceAddReq = { kind: req.kind as ReferenceAddReq['kind'], needIds };
    if (typeof req.title === 'string') add.title = req.title;
    if (typeof req.purpose === 'string') add.purpose = req.purpose;
    if (req.kind === 'doc') {
      if (typeof req.text !== 'string' || !req.text.trim()) throw new ApiError('BAD_REQUEST', { field: 'text' });
      const bytes = new TextEncoder().encode(req.text);
      if (bytes.byteLength > 2 * 1024 * 1024) throw new ApiError('TOO_LARGE');
      const hash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      await this.deps.service.putBlob(userId, hash, bytes, 'text/markdown');
      const name = typeof req.fileName === 'string' && req.fileName.trim() ? req.fileName.trim() : `${(typeof req.title === 'string' && req.title.trim()) || 'note'}.md`;
      Object.assign(add, { blobHash: hash, fileName: /\.(md|txt)$/i.test(name) ? name : `${name}.md`, mediaType: 'text/markdown' });
    } else {
      if (typeof req.url === 'string') add.url = req.url;
      if (typeof req.path === 'string') add.path = req.path;
    }
    return this.add(userId, req.projectId, add, 'mcp');
  }

  private async clone(doc: Doc, userId?: Id): Promise<void> {
    const repo = doc.ref.repo!;
    rmSync(repo.path, { recursive: true, force: true });
    mkdirSync(resolve(repo.path, '..'), { recursive: true });
    const err = await new Promise<string | null>((done) => {
      execFile('git', ['clone', '--depth', '1', '--quiet', repo.url!, repo.path], { timeout: CLONE_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, _out, stderr) =>
        done(e ? (String(stderr).trim().split('\n').pop() ?? e.message).slice(0, 200) : null),
      );
    });
    // Re-read: it may have been edited or removed while cloning.
    const row = await this.deps.accounts.reference(doc.ref.id);
    if (!row) return rmSync(repo.path, { recursive: true, force: true });
    const cur = row.doc as Doc;
    if (!cur.ref.repo) return;
    cur.ref.repo.state = err ? 'failed' : 'ready';
    if (err) cur.ref.repo.error = err;
    else {
      delete cur.ref.repo.error;
      Object.assign(cur.ref.repo, await headOf(repo.path), { fetchedAt: this.now() });
    }
    await this.save(cur);
    if (!err && userId && !cur.ref.purpose) void this.autoPurpose(userId, cur.ref.id);
    this.deps.cfg.print(`reference ${doc.ref.id}: clone ${repo.url} ${err ? `failed (${err})` : 'ready'}`);
  }

  async update(userId: Id, projectId: Id, id: string, req: { title?: unknown; purpose?: unknown; needIds?: unknown; why?: unknown }, agent: string | null = null): Promise<Reference> {
    const doc = await this.load(userId, projectId, id);
    const was = this.metaOf(doc.ref);
    if (req.title !== undefined) {
      if (typeof req.title !== 'string' || !req.title.trim()) throw new ApiError('BAD_REQUEST', { field: 'title' });
      doc.ref.title = req.title.trim().slice(0, 120);
    }
    if (req.purpose !== undefined) {
      if (req.purpose !== null && typeof req.purpose !== 'string') throw new ApiError('BAD_REQUEST', { field: 'purpose' });
      doc.ref.purpose = typeof req.purpose === 'string' && req.purpose.trim() ? req.purpose.trim().slice(0, 200) : null;
      delete doc.ref.purposeAuto;
    }
    if (req.needIds !== undefined) doc.ref.needIds = this.checkNeeds(userId, projectId, req.needIds);
    await this.save(doc);
    const now = this.metaOf(doc.ref);
    const why = typeof req.why === 'string' && req.why.trim() ? req.why.trim().slice(0, 200) : undefined;
    if (JSON.stringify(now) !== JSON.stringify(was)) await this.version(doc, userId, agent, 'meta', 'update', { meta: { before: was, after: now, ...(why ? { why } : {}) } });
    return this.shown(userId, doc.ref, doc);
  }

  async remove(userId: Id, projectId: Id, id: string, agent: string | null = null): Promise<{ ok: true }> {
    const doc = await this.load(userId, projectId, id);
    doc.ref.deletedAt = this.now();
    await this.save(doc);
    await this.version(doc, userId, agent, 'meta', 'remove');
    return { ok: true };
  }

  async restore(userId: Id, projectId: Id, id: string): Promise<Reference> {
    const doc = await this.load(userId, projectId, id, true);
    delete doc.ref.deletedAt;
    await this.save(doc);
    await this.version(doc, userId, null, 'meta', 'restore');
    return this.shown(userId, doc.ref);
  }

  async deleted(userId: Id, projectId: Id): Promise<{ references: DeletedReference[] }> {
    this.member(userId, projectId);
    const rows = await this.deps.accounts.referencesOf(projectId);
    const references = rows
      .filter((r) => !(r.doc as Doc).purged)
      .map((r) => (r.doc as Doc).ref)
      .filter((r): r is Reference & { deletedAt: string } => !!r.deletedAt)
      .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
      .map((r) => ({ ...this.shown(userId, r), deletedAt: r.deletedAt, purgeAt: new Date(Date.parse(r.deletedAt) + TRASH_MS).toISOString() }));
    return { references };
  }

  async purge(userId: Id, projectId: Id, id: string): Promise<{ ok: true }> {
    const doc = await this.load(userId, projectId, id, true);
    await this.drop(doc);
    return { ok: true };
  }

  /** Gone for good: its content, and a repo this server cloned (never a local one). A tombstone keeps its number taken. */
  private async drop(doc: Doc): Promise<void> {
    if (doc.ref.repo?.source === 'github') rmSync(doc.ref.repo.path, { recursive: true, force: true });
    const { id, projectId, seq, addedAt } = doc.ref;
    const tomb: Doc = { ref: { id, projectId, seq, kind: doc.ref.kind, title: '', purpose: null, needIds: [], addedBy: doc.ref.addedBy, addedAt, updatedAt: this.now() }, purged: true };
    await this.deps.accounts.putReference({ id, projectId, createdAt: addedAt, updatedAt: this.now(), doc: tomb });
    this.deps.cc?.refresh(projectId);
  }

  async purgeOld(): Promise<number> {
    const before = new Date(this.deps.cfg.now().getTime() - TRASH_MS).toISOString();
    let n = 0;
    for (const pid of Object.keys(this.deps.service.current.projects)) {
      for (const r of await this.deps.accounts.referencesOf(pid)) {
        const doc = r.doc as Doc;
        if (!doc.purged && doc.ref.deletedAt && doc.ref.deletedAt < before) {
          await this.drop(doc);
          n++;
        }
      }
    }
    if (n) this.deps.cfg.print(`references purge: ${n} reference(s) older than 30 days in 最近删除`);
    return n;
  }

  /** A project member may open a document reference's file. */
  async canReadBlob(userId: Id, hash: string): Promise<boolean> {
    for (const pid of this.deps.service.readable(userId)) {
      if ((await this.live(pid)).some((d) => d.ref.doc?.blobHash === hash)) return true;
    }
    return false;
  }
}
