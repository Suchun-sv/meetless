import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import type { DeletedReference, Reference, ReferenceAddReq, ReferenceDetail } from '@meetless/api';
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

  /** References from before numbering get theirs: per project in the order they were added, after the highest given (removed ones too). */
  async backfillSeq(): Promise<number> {
    let n = 0;
    for (const pid of Object.keys(this.deps.service.current.projects)) {
      const rows = await this.deps.accounts.referencesOf(pid);
      let max = rows.reduce((m, r) => Math.max(m, (r.doc as Doc).ref.seq ?? 0), 0);
      for (const r of rows.filter((x) => !(x.doc as Doc).ref.seq).sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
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
    void this.backfillSeq().catch((e: unknown) => this.deps.cfg.print(`references numbering: ${(e as Error).message}`));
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
  private shown(userId: Id, r: Reference): Reference {
    const needs = this.deps.service.view(userId).needs;
    return { ...r, needIds: r.needIds.filter((id) => needs[id]?.projectId === r.projectId) };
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
  async live(projectId: Id): Promise<{ ref: Reference; text: string | null }[]> {
    const rows = await this.deps.accounts.referencesOf(projectId);
    return rows
      .map((r) => r.doc as Doc)
      .filter((d) => !d.purged && !d.ref.deletedAt)
      .sort((a, b) => (a.ref.seq ?? 0) - (b.ref.seq ?? 0))
      .map((d) => ({ ref: d.ref, text: d.text ?? null }));
  }

  async list(userId: Id, projectId: Id, needId?: string): Promise<{ references: Reference[]; byNeed: Record<Id, number> }> {
    this.member(userId, projectId);
    const all = (await this.live(projectId)).map((d) => this.shown(userId, d.ref));
    const byNeed: Record<Id, number> = {};
    for (const r of all) for (const n of r.needIds) byNeed[n] = (byNeed[n] ?? 0) + 1;
    const references = (needId ? all.filter((r) => r.needIds.includes(needId)) : all).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    return { references, byNeed };
  }

  async get(userId: Id, projectId: Id, id: string): Promise<ReferenceDetail> {
    const doc = await this.load(userId, projectId, id);
    // Opening a repo brings it up to date (a GitHub clone at most every 10 minutes).
    if (doc.ref.repo) await this.refreshRepo(doc).catch(() => false);
    const out: ReferenceDetail = { ...this.shown(userId, doc.ref), ...(doc.text ? { text: doc.text.slice(0, 20_000) } : {}) };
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
    const seq = (await this.deps.accounts.referencesOf(projectId)).reduce((m, r) => Math.max(m, (r.doc as Doc).ref.seq ?? 0), 0) + 1;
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
    if (ref.repo?.source === 'github') void this.clone(doc, userId);
    else if (!purpose) void this.autoPurpose(userId, ref.id);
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

  async update(userId: Id, projectId: Id, id: string, req: { title?: unknown; purpose?: unknown; needIds?: unknown }): Promise<Reference> {
    const doc = await this.load(userId, projectId, id);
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
    return this.shown(userId, doc.ref);
  }

  async remove(userId: Id, projectId: Id, id: string): Promise<{ ok: true }> {
    const doc = await this.load(userId, projectId, id);
    doc.ref.deletedAt = this.now();
    await this.save(doc);
    return { ok: true };
  }

  async restore(userId: Id, projectId: Id, id: string): Promise<Reference> {
    const doc = await this.load(userId, projectId, id, true);
    delete doc.ref.deletedAt;
    await this.save(doc);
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
