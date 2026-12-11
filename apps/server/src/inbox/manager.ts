import { createHash, randomUUID } from 'node:crypto';
import {
  currentRound,
  detectExtracts,
  detectScene,
  projectRounds,
  toConfirm,
  toItems,
  type ExtractInput,
  type Id,
  type IsoDate,
  type Need,
  type Scene,
  type State,
} from '@meetless/core';
import type { InboxAddReq, InboxAnalyzer, InboxCard, InboxCommitReq, InboxCommitRes, InboxItem, InboxMaterial, InboxRemoveMode, InboxSettings, InboxSource, InboxTrashCard, InboxUndoPreview, ReferenceAddReq } from '@meetless/api';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { hashSecret, newToken } from '../accounts/secrets';
import type { CcConfig } from '../cc/config';
import { runClaude, stageFiles, stageText, writeFolderConfig } from './claude';
import { ApiError, type ApiDeps } from '../api/frame';
import type { Command } from '../service';
import { MAX_EXTRACT_CHARS } from '../agents/deepseek';
import { extractText, MAX_IMPORT_BYTES, MAX_IMPORT_CHARS, pdfPages } from '../imports/extract';
import { ocr, type OcrConfig } from './ocr';
import { applyAnswer, briefs, checkAgainst, projectsDigest, routeItems } from './route';

/** One step to take back on undo. */
type UndoStep =
  | { t: 'need'; needId: Id; kind: 'ext' | 'hyp' }
  | { t: 'work'; workId: Id }
  | { t: 'moved'; needId: Id; roundId: Id | null }
  | { t: 'revised'; needId: Id; prev: string; revisionId: Id }
  | { t: 'round'; roundId: Id }
  | { t: 'input'; inputId: Id; scene: Scene }
  | { t: 'project'; projectId: Id };

interface Batch {
  summary: InboxCommitRes;
  at: string;
  plan: UndoStep[];
  /** Item id -> the need it created, merged into, revised or moved (batches before 2026-11-28 20:00 have none). */
  needOf?: Record<string, Id>;
  /** The log head right after the commit: later events are changes since. */
  seq?: number;
}

/** A material's whole record (`ml_inbox.doc`): what the client sees, the text read from it, and its last commit. */
interface Doc {
  material: InboxMaterial;
  given: InboxAddReq;
  contentHash: string;
  text: string | null;
  /** How the last analysis went (time, cost, quota), for the operator. */
  meta?: Record<string, unknown>;
  /** A PDF's text per page, to say which page an item came from. */
  pagesText?: string[];
  batch: Batch | null;
  /** In 最近删除 since `at`; purged after `TRASH_MS`. */
  deleted?: { at: string; mode: InboxTrashCard['mode'] } | null;
  /** 「还是当需求拆」: analysed as needs only, never called a reference. */
  asNeed?: boolean;
}

/** The whole text is one URL (a link or repo to keep, not work to do). */
const singleUrl = (t: string | null | undefined): string | null => {
  const s = (t ?? '').trim();
  return /^https?:\/\/\S+$/.test(s) ? s : null;
};
const GITHUB_REPO = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?(?:\.git)?\/?$/;
const REFERENCE_PROMPT = `You decide whether a piece of material dropped into a requirements inbox is mainly reference material to consult (a paper, documentation, a spec or background notes, a link, a code repo) or work to do (requirements, tasks, requests, deadlines).
Answer JSON: {"nature":"need"|"context","title":"<short title>","purpose":"<what it is for in the project, Simplified Chinese, at most 30 characters>","needs":[{"code":"<need code from the list>","reason":"<short Chinese reason>"}]}
needs: at most 5 existing needs of the project it helps with, only codes from the list. "context" means material to consult. For "need", title, purpose and needs may be empty. No dot symbols.`;

const POLL_MS = 20_000;
const UNDO_MS = 7 * 24 * 3600_000;
const RECENT_DAYS = 30;
/** Words that make an item the overall task of its material. */
const UMBRELLA = /整体|总体|总任务|全部|交付/;
const TRASH_MS = 30 * 86400_000;
const PURGE_EVERY_MS = 24 * 3600_000;
const ANALYSIS_MS = 150_000;
const STEP_MS = 120;

class InboxFail extends Error {
  constructor(
    readonly code: NonNullable<InboxMaterial['error']>['code'],
    message: string,
  ) {
    super(message);
  }
}

const sha = (s: string | Uint8Array) => `sha256:${createHash('sha256').update(s).digest('hex')}`;
const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return [...t].length > n ? `${[...t].slice(0, n - 1).join('')}…` : t;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Words that name a date or deadline: an item keeps the due date the model gave it only when its own sentence has one. */
const DATEY =
  /(\d{1,2}\s*月\s*\d{1,2}\s*[日号]?|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\b\d{1,2}\/\d{1,2}\b|[下本这上]周|下个?星期|[周礼]拜?[一二三四五六日天]|星期[一二三四五六日天]|明天|后天|今天|今晚|月底|月初|年底|截止|之前|以前|\bby\b|\bdue\b|deadline|\b(mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*\d)/i;
const ownDue = (due: IsoDate | null | undefined, sentence: string | null): IsoDate | null => (due && sentence && DATEY.test(sentence) ? due : null);

/** Two-character runs (and ASCII words): enough to tell which sentence an item was taken from. */
const grams = (s: string): Set<string> => {
  const out = new Set<string>();
  const t = s.toLowerCase().replace(/\s+/g, '');
  for (const w of t.match(/[a-z0-9.]{2,}/g) ?? []) out.add(w);
  for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(i, i + 2));
  return out;
};

/** The sentence of `para` an item came from (most shared character pairs): its quote, and the only place its due date may come from. */
function sentenceOf(itemText: string, para: string | null): string | null {
  if (!para) return null;
  const parts = para
    .split(/(?<=[。！？!?；;])|\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length < 2) return para;
  const want = grams(itemText);
  let best: string | null = null;
  let score = 0;
  for (const part of parts) {
    const g = grams(part);
    const n = [...want].filter((x) => g.has(x)).length;
    if (n > score) {
      score = n;
      best = part;
    }
  }
  return best ?? para;
}

/**
 * The 「需求」 inbox: materials the user drops in with no project yet, kept as server rows (never
 * events, so installed clients never meet an event type they do not know). Each is read (text, PDF
 * pages, docx, OCR), extracted (DeepSeek or the rules), routed among the user's projects (or a new
 * one) and checked against their needs; the client follows by long-poll. Commit and undo write
 * only existing events. Pending extracts and agent proposals already in projects show as materials too.
 */
export class InboxManager {
  private waiters = new Map<string, Set<() => void>>();
  private queue: string[] = [];
  private running = 0;

  constructor(
    private readonly deps: ApiDeps,
    private readonly ocrCfg: OcrConfig | null,
  ) {}

  private purgeTimer: ReturnType<typeof setInterval> | null = null;

  /** Picks up analyses a restart interrupted; purges 最近删除 now and daily. */
  async start(userIds: Id[]): Promise<void> {
    for (const u of userIds) {
      for (const r of await this.deps.accounts.inboxOf(u)) {
        if ((r.doc as Doc).material.status === 'analyzing' && !(r.doc as Doc).deleted) this.enqueue(r.id);
      }
    }
    const purge = () => void this.purgeOld().catch((e: unknown) => this.deps.cfg.print(`inbox purge: ${(e as Error).message}`));
    purge();
    this.purgeTimer = setInterval(purge, PURGE_EVERY_MS);
    this.purgeTimer.unref?.();
  }

  stop(): void {
    if (this.purgeTimer) clearInterval(this.purgeTimer);
    this.purgeTimer = null;
  }

  /** Materials in 最近删除 for more than 30 days go for good (every user's). */
  async purgeOld(): Promise<number> {
    const before = new Date(this.deps.cfg.now().getTime() - TRASH_MS).toISOString();
    let n = 0;
    for (const u of Object.keys(this.deps.service.current.users)) {
      for (const r of await this.deps.accounts.inboxOf(u)) {
        const d = (r.doc as Doc).deleted;
        if (d && d.at < before) {
          await this.deps.accounts.deleteInbox(r.id);
          n++;
        }
      }
    }
    if (n) this.deps.cfg.print(`inbox purge: ${n} material(s) older than 30 days in 最近删除`);
    return n;
  }

  private now(): string {
    return this.deps.cfg.now().toISOString();
  }

  private today(): IsoDate {
    return this.now().slice(0, 10);
  }

  // ---------------------------------------------------------------- rows

  /** The caller's row; one in 最近删除 only with `deleted` (everything else acts on live materials). */
  private async load(userId: Id, id: string, deleted = false): Promise<{ doc: Doc; createdAt: string }> {
    const r = await this.deps.accounts.inbox(id);
    if (!r || r.userId !== userId) throw new ApiError('NOT_FOUND');
    if ((r.doc as Doc).deleted && !deleted) throw new ApiError('BAD_REQUEST', { field: 'deletedAt' });
    return { doc: r.doc as Doc, createdAt: r.createdAt };
  }

  private async save(userId: Id, doc: Doc, createdAt?: string): Promise<void> {
    doc.material.rev += 1;
    await this.deps.accounts.putInbox({ id: doc.material.id, userId, createdAt: createdAt ?? doc.material.addedAt, updatedAt: this.now(), doc });
    const w = this.waiters.get(doc.material.id);
    if (w) {
      this.waiters.delete(doc.material.id);
      for (const f of w) f();
    }
  }

  // ---------------------------------------------------------------- add, get, list

  async add(userId: Id, req: InboxAddReq): Promise<{ id: string; rev: number; existing: boolean }> {
    const text = typeof req.text === 'string' && req.text.trim() ? req.text : null;
    const blobHash = typeof req.blobHash === 'string' && req.blobHash ? req.blobHash : null;
    if (!text && !blobHash) throw new ApiError('BAD_REQUEST', { field: 'text' });
    if (text && text.length > MAX_IMPORT_CHARS) throw new ApiError('TOO_LARGE');
    let size: number | undefined;
    if (blobHash) {
      const meta = await this.deps.service.blobMeta.get(blobHash);
      if (!meta || !(await this.deps.service.canReadBlob(userId, blobHash))) throw new ApiError('NOT_AUTHORISED');
      if (meta.size > MAX_IMPORT_BYTES) throw new ApiError('TOO_LARGE');
      size = meta.size;
    }
    const contentHash = blobHash ?? sha(text!.trim());
    for (const r of await this.deps.accounts.inboxOf(userId)) {
      const d = r.doc as Doc;
      if (d.contentHash === contentHash) return { id: d.material.id, rev: d.material.rev, existing: true };
    }
    const kind = this.kindOf(req, text);
    const id = `mat-${randomUUID()}`;
    const title = req.fileName?.trim() ? clip(req.fileName, 60) : text ? clip(text.split('\n').find((l) => l.trim()) ?? text, 30) : kind === 'image' ? `图片 ${this.now().slice(5, 16).replace('T', ' ')}` : '材料';
    const material: InboxMaterial = {
      id,
      rev: 0,
      kind,
      title,
      source: (req.source ?? 'paste') as InboxSource,
      addedAt: this.now(),
      status: 'analyzing',
      stage: 'reading',
      progress: null,
      ...(size !== undefined ? { size } : {}),
      ...(req.mediaType ? { mediaType: req.mediaType } : {}),
      summary: null,
      items: [],
      routing: null,
      committed: null,
    };
    const doc: Doc = { material, given: { ...req, ...(text ? { text } : {}) }, contentHash, text: null, batch: null };
    await this.save(userId, doc);
    this.enqueue(id);
    return { id, rev: material.rev, existing: false };
  }

  private kindOf(req: InboxAddReq, text: string | null): InboxMaterial['kind'] {
    const name = (req.fileName ?? '').toLowerCase();
    const mt = (req.mediaType ?? '').toLowerCase();
    if (mt === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
    if (mt.includes('wordprocessingml') || name.endsWith('.docx')) return 'docx';
    if (mt.startsWith('image/') || /\.(png|jpe?g|heic|webp|gif)$/.test(name)) return 'image';
    const scene = text ? detectScene(text, 'doc') : 'doc';
    return scene === 'mail' ? 'mail' : scene === 'chat' ? 'chat' : 'text';
  }

  async get(userId: Id, id: string, rev: number | undefined): Promise<InboxMaterial> {
    if (id.startsWith('input:') || id.startsWith('proposal:')) {
      const row = await this.deps.accounts.inbox(id);
      if (row && row.userId === userId) return this.withNeedIds(userId, row.doc as Doc);
      return this.virtual(userId, id);
    }
    let { doc } = await this.load(userId, id, true);
    if (rev !== undefined && (doc.material.status === 'analyzing' || doc.material.stage !== 'done') && doc.material.rev <= rev) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(done, POLL_MS);
        const set = this.waiters.get(id) ?? new Set();
        function done() {
          clearTimeout(t);
          resolve();
        }
        set.add(done);
        this.waiters.set(id, set);
      });
      doc = (await this.load(userId, id, true)).doc;
    }
    return this.withNeedIds(userId, doc);
  }

  private card(m: InboxMaterial): InboxCard {
    const projects = [...new Set(m.items.map((i) => i.projectId).filter((p): p is Id => !!p))];
    return {
      id: m.id,
      kind: m.kind,
      title: m.title,
      source: m.source,
      addedAt: m.addedAt,
      status: m.status,
      ...(m.status === 'analyzing' ? { stage: m.stage, progress: m.progress } : {}),
      counts: {
        items: m.items.length,
        projects: projects.length || (m.routing?.newProject ? 1 : 0),
        duplicates: m.items.filter((i) => i.duplicateOf).length,
        conflicts: m.items.filter((i) => i.conflict).length,
      },
      projectIds: projects,
      ...(m.committed
        ? { committed: { projectIds: m.committed.projectIds, count: m.committed.created + m.committed.merged + m.committed.changedDue + (m.committed.revised ?? 0), ...(m.committed.reference ? { reference: m.committed.reference } : {}) } }
        : {}),
      ...(m.nature === 'context' || m.nature === 'reference' ? { nature: 'context' as const } : {}),
      ...(m.error ? { error: m.error } : {}),
      ...(m.routing?.candidates.length ? { suggestions: m.routing.candidates.slice(0, 3).map((c) => ({ projectId: c.projectId, reason: c.reason })) } : {}),
    };
  }

  async list(userId: Id): Promise<{ pending: InboxCard[]; recent: InboxCard[]; older: number; badge: number }> {
    const rows = await this.deps.accounts.inboxOf(userId);
    // A deleted `input:` / `proposal:` row still hides its virtual twin.
    const known = new Set(rows.map((r) => r.id));
    const mats = rows.filter((r) => !(r.doc as Doc).deleted).map((r) => (r.doc as Doc).material);
    const pending = mats.filter((m) => m.status === 'ready').map((m) => this.card(m));
    for (const id of this.virtualIds(userId)) if (!known.has(id)) pending.push(this.card(this.virtual(userId, id)));
    pending.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    const since = new Date(this.deps.cfg.now().getTime() - RECENT_DAYS * 86400_000).toISOString();
    const rest = mats.filter((m) => m.status !== 'ready');
    const recent = rest.filter((m) => m.addedAt >= since).map((m) => this.card(m));
    return { pending, recent, older: rest.length - recent.length, badge: pending.length };
  }

  // ---------------------------------------------------------------- existing pending items as materials

  /** Pending extracts (grouped by their input) and open agent proposals in the user's projects. */
  private virtualIds(userId: Id): string[] {
    const s = this.deps.service.view(userId);
    const tc = toConfirm(s, userId, null, this.today());
    return [...new Set(tc.extracts.map((x) => `input:${x.inputId}`)), ...tc.proposals.map((p) => `proposal:${p.id}`)];
  }

  private virtual(userId: Id, id: string): InboxMaterial {
    const s = this.deps.service.view(userId);
    if (id.startsWith('input:')) {
      const input = s.inputs[id.slice(6)];
      if (!input || !this.deps.service.readable(userId).has(input.projectId)) throw new ApiError('NOT_FOUND');
      const items: InboxItem[] = input.extracts
        .filter((x) => x.state === null && !(x.conflict && input.privateTo === null) && x.type !== 'action')
        .map((x) => ({
          id: x.id,
          type: x.type === 'hyp' ? 'hyp' : x.type === 'rev' ? 'rev' : 'need',
          text: x.text,
          due: x.due,
          quote: input.body.find((b) => b.id === x.paraId)?.text ?? null,
          page: null,
          projectId: input.projectId,
          ...(x.type === 'rev' && x.needId ? { revNeedId: x.needId } : {}),
        }));
      return {
        id,
        rev: 0,
        kind: input.scene === 'mail' ? 'mail' : input.scene === 'chat' ? 'chat' : input.kind === 'pdf' ? 'pdf' : input.kind === 'docx' ? 'docx' : 'text',
        title: input.title,
        source: 'project',
        addedAt: s.lastRecordedAt ?? this.now(),
        status: items.length ? 'ready' : 'committed',
        stage: 'done',
        progress: null,
        summary: input.summary,
        items,
        routing: { candidates: [{ projectId: input.projectId, reason: '' }] },
        committed: null,
      };
    }
    const p = s.proposals[id.slice(9)];
    if (!p || !this.deps.service.readable(userId).has(p.projectId)) throw new ApiError('NOT_FOUND');
    return {
      id,
      rev: 0,
      kind: 'proposal',
      title: p.title,
      source: 'agent',
      addedAt: s.lastRecordedAt ?? this.now(),
      status: p.status === 'open' ? 'ready' : 'committed',
      stage: 'done',
      progress: null,
      summary: p.why,
      items: [{ id: p.id, type: p.kind === 'hyp' ? 'hyp' : 'need', text: p.title, due: null, quote: p.why, page: null, projectId: p.projectId }],
      routing: { candidates: [{ projectId: p.projectId, reason: '' }] },
      committed: null,
    };
  }

  // ---------------------------------------------------------------- analysis

  private enqueue(id: string): void {
    if (!this.queue.includes(id)) this.queue.push(id);
    this.pump();
  }

  private pump(): void {
    while (this.running < 2 && this.queue.length) {
      const id = this.queue.shift()!;
      this.running++;
      void this.analyse(id).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  private async analyse(id: string): Promise<void> {
    const row = await this.deps.accounts.inbox(id);
    if (!row) return;
    const userId = row.userId;
    const doc = row.doc as Doc;
    const m = doc.material;
    try {
      await Promise.race([
        this.stages(userId, doc),
        sleep(ANALYSIS_MS).then(() => {
          throw new InboxFail('TIMEOUT', '分析超时');
        }),
      ]);
    } catch (e) {
      const f = e instanceof InboxFail ? e : new InboxFail('UNREADABLE', '没读出来');
      if (!(e instanceof InboxFail)) this.deps.cfg.print(`inbox ${id}: ${(e as Error).message}`);
      m.status = 'failed';
      m.stage = 'done';
      m.error = { code: f.code, message: f.message };
      // Never let a failed save end the process (this runs detached from any request).
      await this.save(userId, doc, row.createdAt).catch((err: Error) => this.deps.cfg.print(`inbox ${id}: save failed: ${err.message}`));
    }
  }

  /** Text of the material, with per-page progress for PDFs and OCR where there is no text layer. */
  private async read(userId: Id, doc: Doc): Promise<string> {
    const m = doc.material;
    const g = doc.given;
    if (!g.blobHash) return g.text ?? '';
    const bytes = await this.deps.service.blobFiles.readBytes(g.blobHash);
    if (m.kind === 'image') {
      if (g.ocrText && g.ocrText.trim()) return g.ocrText;
      if (!this.ocrCfg) throw new InboxFail('OCR_FAILED', '这台服务器不能识别图片里的文字');
      const ext = (g.fileName?.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? g.mediaType?.split('/')[1] ?? 'png').toLowerCase().replace('jpeg', 'jpg');
      const pages = await ocr(this.ocrCfg, bytes, ext).catch(() => null);
      const t = pages?.join('\n').trim() ?? '';
      if (!t) throw new InboxFail('OCR_FAILED', '图片里没有认出文字，可以重拍一张');
      return t;
    }
    if (m.kind === 'pdf') {
      let pages: string[];
      try {
        pages = await pdfPages(bytes);
      } catch {
        throw new InboxFail('UNREADABLE', '这个 PDF 打不开，可能已加密或损坏');
      }
      m.pages = pages.length;
      const blank = pages.map((p, i) => (p.trim() ? -1 : i)).filter((i) => i >= 0);
      if (blank.length && this.ocrCfg) {
        // A scanned PDF: its pages without text go through OCR.
        m.progress = { page: 0, pages: pages.length };
        await this.save(userId, doc);
        const scanned = await ocr(this.ocrCfg, bytes, 'pdf', 30).catch(() => [] as string[]);
        for (const i of blank) if (scanned[i]) pages[i] = scanned[i]!;
      }
      for (let i = 0; i < pages.length; i++) {
        m.progress = { page: i + 1, pages: pages.length };
        if (pages.length <= 12 || i % 3 === 2 || i === pages.length - 1) {
          await this.save(userId, doc);
          await sleep(STEP_MS);
        }
      }
      const text = pages.join('\n\n');
      if (!text.trim()) throw new InboxFail('NO_TEXT', '这个 PDF 里没有能读的文字');
      doc.pagesText = pages;
      return text;
    }
    if (m.kind === 'docx') return extractText('docx', bytes).catch(() => {
      throw new InboxFail('UNREADABLE', '这个文件打不开');
    });
    return extractText('txt', bytes).catch(() => {
      throw new InboxFail('UNREADABLE', '这个文件打不开');
    });
  }

  private async stages(userId: Id, doc: Doc): Promise<void> {
    const m = doc.material;
    m.stage = 'reading';
    await this.save(userId, doc);
    const text = (await this.read(userId, doc)).replace(/\r\n/g, '\n');
    if (text.length > MAX_IMPORT_CHARS) throw new InboxFail('TOO_LARGE', '内容太长了');
    if (!text.trim()) throw new InboxFail('NO_TEXT', '没有读到文字');
    doc.text = text;
    if (m.kind === 'text' || m.kind === 'image') {
      const scene = detectScene(text, 'doc');
      if (m.kind === 'text' && (scene === 'mail' || scene === 'chat')) m.kind = scene;
    }
    if ((await this.analyzerFor(userId)) === 'claude-code') {
      const r = await this.byClaude(userId, doc, text).catch((e: unknown) => {
        this.deps.cfg.print(`inbox ${m.id}: claude-code ${(e as Error).message}`);
        return 'Claude Code 出错';
      });
      if (r === true) return;
      // Claude Code did not finish: DeepSeek does, and the material says so (「这次用 DeepSeek 分析」).
      m.fallbackReason = r;
      Object.assign(m, { summary: null, items: [], routing: null });
      delete m.due;
      delete m.stageText;
    }
    m.analyzer = 'deepseek';
    m.stage = 'extracting';
    await this.save(userId, doc);

    const date = this.today();
    const { paras, lead } = toItems(text, 'p');
    const pagesText = doc.pagesText;
    const pageOf = (q: string | null) => {
      if (!q || !pagesText) return null;
      const i = pagesText.findIndex((p) => p.includes(q.slice(0, 20)));
      return i >= 0 ? i + 1 : null;
    };
    // The model sees the first MAX_EXTRACT_CHARS characters, whole paragraphs.
    const forModel: typeof paras = [];
    let used = 0;
    for (const p of paras) {
      if (used + p.text.length > MAX_EXTRACT_CHARS) break;
      forModel.push(p);
      used += p.text.length + 1;
    }
    const ai = this.deps.ai;
    const byModel = ai?.enabled && forModel.length ? await ai.extract(userId, forModel.map((p) => p.text).join('\n'), [], forModel, date) : null;
    if (ai?.enabled && !byModel && forModel.length) this.deps.cfg.print(`inbox ${m.id}: model extraction failed, rules used`);
    const extracts: ExtractInput[] = byModel?.items ?? detectExtracts(paras, [], 8, lead);
    if (byModel?.summary) {
      m.summary = byModel.summary;
      await this.save(userId, doc);
      await sleep(STEP_MS);
    }
    const kept = extracts.filter((x) => x.type === 'new' || x.type === 'hyp');
    const itemId = new Map(kept.map((x, i) => [x.id, `x${i + 1}`]));
    const items: InboxItem[] = kept.map((x, i) => {
      const para = paras.find((p) => p.id === x.paraId)?.text ?? null;
      // The model spreads the material's date over every item; only an item whose own sentence names one keeps it.
      const quote = sentenceOf(x.text, para);
      const parent = x.parent ? itemId.get(x.parent) : undefined;
      return { id: `x${i + 1}`, type: x.type === 'hyp' ? 'hyp' : 'need', text: x.text, due: ownDue(x.due, quote), quote, page: pageOf(quote), projectId: null, ...(parent ? { suggestedParent: parent } : {}) };
    });
    const first = items.filter((i) => i.due).sort((a, b) => a.due!.localeCompare(b.due!))[0];
    if (first) {
      m.due = { date: first.due!, quote: first.quote };
      await this.save(userId, doc);
      await sleep(STEP_MS);
    }
    for (const it of items) {
      m.items.push(it);
      await this.save(userId, doc);
      await sleep(STEP_MS);
    }
    if (!items.length) {
      // Nothing to do in it: it may still be something to keep (a bare link, a paper).
      if (!doc.asNeed && (singleUrl(text) || ai?.enabled)) {
        const view = this.deps.service.view(userId);
        const pseudo: InboxItem = { id: 'x0', type: 'need', text: m.title, due: null, quote: null, page: null, projectId: null };
        const routed = await routeItems(ai, view, userId, { title: m.title, summary: m.summary, due: null }, [pseudo]);
        m.routing = routed.routing;
        await this.classifyByModel(userId, doc, text);
        if (m.nature === 'context') {
          m.stage = 'done';
          m.status = 'ready';
          m.progress = null;
          await this.save(userId, doc);
          return;
        }
        m.routing = null;
      }
      m.status = 'empty';
      m.stage = 'done';
      m.progress = null;
      await this.save(userId, doc);
      return;
    }
    m.stage = 'routing';
    await this.save(userId, doc);
    const view = this.deps.service.view(userId);
    const routed = await routeItems(ai, view, userId, { title: m.title, summary: m.summary, due: m.due ?? null }, items);
    m.routing = routed.routing;
    m.stage = 'checking';
    await this.save(userId, doc);
    await sleep(STEP_MS);
    m.items = this.markRounds(m, routed.items);
    await this.classifyByModel(userId, doc, text);
    m.stage = 'done';
    m.status = 'ready';
    m.progress = null;
    await this.save(userId, doc);
  }

  /** DeepSeek's call on need vs reference (the rules: a bare URL is a reference). */
  private async classifyByModel(userId: Id, doc: Doc, text: string): Promise<void> {
    const ai = this.deps.ai;
    if (doc.asNeed) return this.classify(userId, doc, text, { nature: 'need' });
    if (!ai?.enabled) return this.classify(userId, doc, text, { nature: singleUrl(text) ? 'context' : 'need' });
    const view = this.deps.service.view(userId);
    const pid = doc.material.routing?.candidates[0]?.projectId;
    const needs = pid
      ? Object.values(view.needs)
          .filter((n) => n.projectId === pid)
          .slice(-30)
          .map((n) => `${n.code} ${n.title}`)
          .join('\n')
      : '';
    const out = await ai.json(userId, 'reference', REFERENCE_PROMPT, `Project: ${pid ? (view.projects[pid]?.name ?? '') : '-'}\nNeeds:\n${needs || '-'}\n\nMaterial "${doc.material.title}":\n${text.slice(0, 3000)}`, 400).catch(() => null);
    let j: Record<string, unknown> = {};
    try {
      j = out ? (JSON.parse(out) as Record<string, unknown>) : {};
    } catch {
      j = {};
    }
    const nature = singleUrl(text) && !doc.material.items.length ? 'context' : j.nature;
    this.classify(userId, doc, text, { nature, reference: { title: j.title, purpose: j.purpose, needs: j.needs } });
  }

  /** Sets `nature` and, for a reference, what it would be added as (suggested needs of routing.candidates[0]). */
  private classify(userId: Id, doc: Doc, text: string, said: { nature?: unknown; reference?: unknown }): void {
    const m = doc.material;
    delete m.nature;
    delete m.reference;
    const url = singleUrl(text);
    const isRef = !doc.asNeed && (said.nature === 'context' || said.nature === 'reference' || (url !== null && !m.items.length));
    if (!isRef) {
      if (said.nature === 'need') m.nature = 'need';
      return;
    }
    const r = (said.reference && typeof said.reference === 'object' ? said.reference : {}) as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const pid = m.routing?.candidates[0]?.projectId ?? null;
    const view = this.deps.service.view(userId);
    const suggestedNeeds = (Array.isArray(r.needs) ? (r.needs as unknown[]) : []).flatMap((x) => {
      const code = s(typeof x === 'object' && x ? (x as Record<string, unknown>).code : x);
      const n = code && pid ? Object.values(view.needs).find((y) => y.projectId === pid && y.code === code) : undefined;
      const reason = typeof x === 'object' && x ? s((x as Record<string, unknown>).reason) : null;
      return n ? [{ needId: n.id, ...(reason ? { reason: clip(reason, 60) } : {}) }] : [];
    });
    m.nature = 'context';
    m.reference = {
      kind: url ? (GITHUB_REPO.test(url) ? 'repo' : 'link') : 'doc',
      title: clip(s(r.title) ?? (url ?? m.title), 120),
      purpose: s(r.purpose) ? clip(s(r.purpose)!.replace(/[·•]/g, ''), 60) : null,
      ...(url ? { source: url } : doc.given.fileName ? { source: doc.given.fileName } : {}),
      suggestedNeeds: suggestedNeeds.filter((x, i, a) => a.findIndex((y) => y.needId === x.needId) === i).slice(0, 5),
    };
  }

  /** 「加为 X 项目的参考」: a file stays the file, a bare URL becomes a link (or a GitHub repo), other text a markdown document. */
  async addReference(userId: Id, id: string, req: { projectId?: unknown; needIds?: unknown; purpose?: unknown; title?: unknown }): Promise<{ referenceId: string; projectId: Id }> {
    const refs = this.deps.references;
    if (!refs) throw new ApiError('NOT_AVAILABLE');
    if (id.startsWith('input:') || id.startsWith('proposal:')) throw new ApiError('BAD_REQUEST', { field: 'materialId' });
    const { doc, createdAt } = await this.load(userId, id);
    const m = doc.material;
    if (m.status !== 'ready' && m.status !== 'empty') throw new ApiError('BAD_REQUEST', { field: 'status' });
    if (typeof req.projectId !== 'string' || !this.deps.service.readable(userId).has(req.projectId)) throw new ApiError('NOT_A_MEMBER');
    const pid = req.projectId;
    if (req.title !== undefined && typeof req.title !== 'string') throw new ApiError('BAD_REQUEST', { field: 'title' });
    if (req.purpose !== undefined && req.purpose !== null && typeof req.purpose !== 'string') throw new ApiError('BAD_REQUEST', { field: 'purpose' });
    const text = doc.text ?? doc.given.text ?? '';
    const url = singleUrl(text);
    const title = (typeof req.title === 'string' && req.title.trim()) || m.reference?.title || m.title;
    const purpose = req.purpose !== undefined ? (req.purpose as string | null) : (m.reference?.purpose ?? null);
    const g = doc.given;
    const fileOk = g.blobHash && (/\.(md|markdown|txt|pdf|docx)$/i.test(g.fileName ?? '') || ['application/pdf', 'text/markdown', 'text/plain'].includes(g.mediaType ?? '') || (g.mediaType ?? '').includes('wordprocessingml'));
    let add: ReferenceAddReq;
    if (url) add = GITHUB_REPO.test(url) ? { kind: 'repo', url } : { kind: 'link', url };
    else if (fileOk) add = { kind: 'doc', blobHash: g.blobHash!, fileName: g.fileName ?? `${clip(m.title, 40)}.${m.kind === 'pdf' || m.kind === 'docx' ? m.kind : 'txt'}`, mediaType: g.mediaType ?? 'application/octet-stream' };
    else {
      // Pasted text, mail, chat, a photo's OCR text: kept as a markdown document.
      if (!text.trim()) throw new ApiError('BAD_REQUEST', { field: 'text' });
      const bytes = new TextEncoder().encode(text);
      const hash = sha(bytes);
      await this.deps.service.putBlob(userId, hash, bytes, 'text/markdown');
      add = { kind: 'doc', blobHash: hash, fileName: `${clip(title, 40).replace(/[\\/:*?"<>|]/g, '-')}.md`, mediaType: 'text/markdown' };
    }
    add.title = title;
    if (purpose) add.purpose = purpose;
    if (req.needIds !== undefined) add.needIds = req.needIds as string[];
    const ref = await refs.add(userId, pid, add, 'inbox');
    const at = this.now();
    const summary: InboxCommitRes = {
      batchId: `batch-${randomUUID()}`,
      projectIds: [pid],
      created: 0,
      merged: 0,
      changedDue: 0,
      revised: 0,
      undoUntil: new Date(this.deps.cfg.now().getTime() + UNDO_MS).toISOString(),
      reference: { referenceId: ref.id, projectId: pid },
    };
    doc.batch = { summary, at, plan: [], seq: this.deps.service.head };
    m.status = 'committed';
    m.committed = { ...summary, at };
    await this.save(userId, doc, createdAt);
    return { referenceId: ref.id, projectId: pid };
  }

  /**
   * Per project the items go to: the overall task (umbrella) and its steps (suggestedParent); undated
   * items follow the overall task's date, or the material's only date (followsDue); and a date with no
   * deadline on that day would create one, by default (createsRound, one per date).
   */
  private markRounds(m: InboxMaterial, items: InboxItem[]): InboxItem[] {
    const view = this.deps.service.current;
    const out = items.map((it) => {
      const { createsRound: _c, followsDue: _f, ...rest } = it;
      return rest as InboxItem;
    });
    // Only a new need can make a deadline or have steps: a revision or a duplicate changes an existing one (a date change there is a due conflict).
    const fresh = (it: InboxItem) => !it.conflict && it.type !== 'rev' && !it.duplicateOf;
    const groups = new Map<string, InboxItem[]>();
    for (const it of out) if (fresh(it)) groups.set(it.projectId ?? '', [...(groups.get(it.projectId ?? '') ?? []), it]);
    for (const g of groups.values()) {
      const ids = new Set(g.map((i) => i.id));
      for (const it of g) if (it.suggestedParent && !ids.has(it.suggestedParent)) delete it.suggestedParent;
      const dated = g.filter((i) => i.due);
      const undated = g.filter((i) => !i.due);
      const dates = [...new Set(dated.map((i) => i.due!))];
      const top =
        g.length < 2 ? undefined : (g.find((i) => i.umbrella && i.type === 'need') ?? g.find((i) => i.type === 'need' && UMBRELLA.test(i.text)) ?? (dated.length === 1 && undated.length >= 2 && dated[0]!.type === 'need' ? dated[0] : undefined));
      for (const it of g) if (it !== top) delete it.umbrella;
      if (top) {
        top.umbrella = true;
        delete top.suggestedParent;
        for (const it of g) if (it !== top && !it.suggestedParent) it.suggestedParent = top.id;
      }
      const due = top?.due ?? (dates.length === 1 ? dates[0]! : null);
      if (due) for (const it of undated) it.followsDue = due;
    }
    const titleFor = (pid: string, d: IsoDate) => {
      const g = groups.get(pid) ?? [];
      const top = g.find((i) => i.umbrella);
      const named = (top && (top.due ?? top.followsDue) === d ? top : undefined) ?? g.find((i) => i.due === d) ?? g.find((i) => i.followsDue === d);
      return clip(named?.text ?? m.title, 40);
    };
    return out.map((it) => {
      const d = it.due ?? it.followsDue;
      if (!d || !fresh(it)) return it;
      const has = it.projectId
        ? projectRounds(view, it.projectId).some((r) => r.due === d && r.status !== 'delivered' && !r.span)
        : m.routing?.newProject?.firstRound?.due === d;
      return has ? it : { ...it, createsRound: { due: d, title: titleFor(it.projectId ?? '', d), default: true } };
    });
  }

  // ---------------------------------------------------------------- the analyzer: Claude Code, DeepSeek as fallback

  private ccCfg(): CcConfig | null {
    return this.deps.cc?.cfg ?? null;
  }

  async settings(userId: Id): Promise<InboxSettings> {
    const cc = this.ccCfg();
    const available = !!cc && cc.users.has(userId);
    const doc = (await this.deps.accounts.userSettings(userId)) ?? {};
    return { analyzer: available && doc.inboxAnalyzer !== 'deepseek' ? 'claude-code' : 'deepseek', claudeCodeAvailable: available };
  }

  async setSettings(userId: Id, analyzer: InboxAnalyzer): Promise<InboxSettings> {
    if (analyzer !== 'claude-code' && analyzer !== 'deepseek') throw new ApiError('BAD_REQUEST', { field: 'analyzer' });
    const doc = (await this.deps.accounts.userSettings(userId)) ?? {};
    await this.deps.accounts.putUserSettings(userId, { ...doc, inboxAnalyzer: analyzer });
    return this.settings(userId);
  }

  private async analyzerFor(userId: Id): Promise<InboxAnalyzer> {
    return (await this.settings(userId)).analyzer;
  }

  /**
   * The user's analysis folder `<cc home>/_inbox/<userId>/`, with a read-only meetless token of their
   * own in its .mcp.json, minted on their first Claude Code analysis (and replaced if the file is gone).
   */
  private async folder(userId: Id, cc: CcConfig): Promise<string> {
    const dir = join(cc.home, '_inbox', userId);
    const doc = (await this.deps.accounts.userSettings(userId)) ?? {};
    if (typeof doc.inboxTokenId === 'string' && existsSync(join(dir, '.mcp.json'))) return dir;
    if (typeof doc.inboxTokenId === 'string') {
      await this.deps.accounts.revokeToken(doc.inboxTokenId, userId, this.now());
      this.deps.auth.revoked(doc.inboxTokenId);
    }
    const token = newToken('agent');
    const id = `tok-${randomUUID()}` as Id;
    await this.deps.accounts.createToken({ id, kind: 'agent', userId, label: 'Meetless 收件分析', tokenHash: hashSecret(token), createdAt: this.now(), lastUsedAt: null, revokedAt: null, projectId: null, readOnly: true });
    writeFolderConfig(dir, cc.mcpUrl, token);
    await this.deps.accounts.putUserSettings(userId, { ...doc, inboxTokenId: id });
    return dir;
  }

  /** Claude Code's analysis: true when it finished, else why not (the material then goes to DeepSeek). */
  private async byClaude(userId: Id, doc: Doc, text: string): Promise<true | string> {
    const cc = this.ccCfg();
    if (!cc) return 'Claude Code 不可用';
    const m = doc.material;
    m.analyzer = 'claude-code';
    m.steps = [];
    m.stage = 'extracting';
    m.stageText = '让 Claude Code 读材料';
    await this.save(userId, doc);
    const dir = await this.folder(userId, cc);
    const view = this.deps.service.view(userId);
    const all = briefs(view, userId);
    const g = doc.given;
    const image = m.kind === 'image' && g.blobHash ? this.deps.service.blobFiles.path(g.blobHash) : null;
    const ext = (g.fileName?.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? g.mediaType?.split('/')[1] ?? 'png').toLowerCase().replace('jpeg', 'jpg');
    const { cwd, files } = stageFiles(dir, m.id, text, projectsDigest(view, all) || '(no projects yet)', image, ext);
    let saving: Promise<void> = Promise.resolve();
    const days = ['日', '一', '二', '三', '四', '五', '六'];
    const today = `${this.today()} (星期${days[this.deps.cfg.now().getUTCDay()]})`;
    const run = await runClaude({
      cfg: cc,
      dir,
      cwd,
      files,
      today,
      projectName: (pid) => view.projects[pid]?.name ?? null,
      now: () => this.now(),
      onStep: (step, done) => {
        if (!done) m.steps!.push(step);
        m.stage = step.stage === 'reading' ? 'extracting' : step.stage;
        m.stageText = stageText(step);
        saving = saving.then(() => this.save(userId, doc));
      },
    });
    await saving;
    rmSync(cwd, { recursive: true, force: true });
    doc.meta = { analyzer: 'claude-code', ok: run.ok, reason: run.reason ?? null, ms: run.ms, costUsd: run.costUsd ?? null, usage: run.usage ?? null, utilization: run.utilization ?? null };
    this.deps.cfg.print(`inbox ${m.id}: claude-code ${JSON.stringify(doc.meta)}`);
    if (!run.ok) return run.reason === 'timeout' ? 'Claude Code 超过 90 秒' : run.reason === 'limit' ? 'Claude Code 额度用完' : run.reason === 'invalid' ? 'Claude Code 的结果格式不对' : 'Claude Code 出错';

    // Its answer, checked like DeepSeek's: real ids and codes only, due dates only from the item's own sentence.
    const j = run.json!;
    const raw = Array.isArray(j.items) ? (j.items as Record<string, unknown>[]).slice(0, 8) : null;
    if (!raw) return 'Claude Code 的结果格式不对';
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const pageOf = (q: string | null) => {
      if (!q || !doc.pagesText) return null;
      const i = doc.pagesText.findIndex((p) => p.includes(q.slice(0, 20)));
      return i >= 0 ? i + 1 : null;
    };
    const items: InboxItem[] = [];
    const answers: Record<string, unknown>[] = [];
    for (const r of raw) {
      const itemText = str(r.text);
      if (!itemText) continue;
      const id = `x${items.length + 1}`;
      const q = str(r.quote);
      const quote = q && text.includes(q.slice(0, 24)) ? q : sentenceOf(itemText, text);
      const due = str(r.due);
      items.push({ id, type: r.type === 'hyp' ? 'hyp' : 'need', text: clip(itemText, 120), due: ownDue(due && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null, quote), quote, page: pageOf(quote), projectId: null, ...(r.umbrella === true ? { umbrella: true } : {}) });
      answers.push({ id, projectId: r.projectId, duplicateOf: r.duplicateOf, revises: r.revises, dueConflict: r.dueConflict });
    }
    m.summary = str(j.summary) ? clip(str(j.summary)!, 120) : null;
    if (!items.length && (j.nature === 'context' || j.nature === 'reference') && !doc.asNeed) {
      // Something to keep, not to do: routed by its candidates alone.
      const readable = this.deps.service.readable(userId);
      const cands = (Array.isArray(j.candidates) ? (j.candidates as Record<string, unknown>[]) : [])
        .filter((c) => typeof c.projectId === 'string' && readable.has(c.projectId))
        .slice(0, 3)
        .map((c) => ({ projectId: c.projectId as Id, reason: str(c.reason) ?? '' }));
      m.routing = { candidates: cands };
      this.classify(userId, doc, text, { nature: j.nature, reference: j.reference });
      m.stage = 'done';
      m.status = 'ready';
      m.progress = null;
      delete m.stageText;
      await this.save(userId, doc);
      return true;
    }
    if (!items.length) {
      m.status = 'empty';
      m.stage = 'done';
      m.progress = null;
      delete m.stageText;
      await this.save(userId, doc);
      return true;
    }
    const routed = applyAnswer(view, all, items, { candidates: j.candidates, newProject: j.newProject, items: answers });
    if (!routed) return 'Claude Code 的结果对不上你的项目';
    const first = items.filter((i) => i.due).sort((a, b) => a.due!.localeCompare(b.due!))[0];
    if (first) m.due = { date: first.due!, quote: first.quote };
    m.stage = 'extracting';
    await this.save(userId, doc);
    for (const it of routed.items) {
      m.items.push(it);
      await this.save(userId, doc);
      await sleep(60);
    }
    m.routing = routed.routing;
    m.stage = 'checking';
    await this.save(userId, doc);
    m.items = this.markRounds(m, routed.items);
    this.classify(userId, doc, text, { nature: j.nature, reference: j.reference });
    m.stage = 'done';
    m.status = 'ready';
    m.progress = null;
    delete m.stageText;
    await this.save(userId, doc);
    return true;
  }

  // ---------------------------------------------------------------- reroute

  /** The user picked another project (or a new one): the items are re-checked there, not re-extracted. Followed by `rev`. */
  async reroute(userId: Id, id: string, req: { projectId?: Id; newProject?: { name?: string }; itemIds?: string[] }): Promise<{ rev: number }> {
    const { doc, createdAt } = await this.load(userId, id);
    const m = doc.material;
    if (m.status !== 'ready' || m.stage !== 'done') throw new ApiError('BAD_REQUEST', { field: 'status' });
    if (!!req.projectId === !!req.newProject) throw new ApiError('BAD_REQUEST', { field: 'projectId' });
    if (req.projectId && !this.deps.service.readable(userId).has(req.projectId)) throw new ApiError('NOT_A_MEMBER');
    const ids = new Set(Array.isArray(req.itemIds) && req.itemIds.length ? req.itemIds : m.items.map((i) => i.id));
    for (const x of ids) if (!m.items.some((i) => i.id === x)) throw new ApiError('BAD_REQUEST', { field: 'itemIds' });
    m.stage = 'checking';
    m.stageText = '重新比对';
    await this.save(userId, doc, createdAt);
    const rev = m.rev;
    void (async () => {
      const view = this.deps.service.view(userId);
      const chosen = m.items.filter((i) => ids.has(i.id));
      let updated: InboxItem[];
      const routing = m.routing ?? { candidates: [] };
      if (req.projectId) {
        updated = await checkAgainst(this.deps.ai, view, userId, req.projectId, chosen);
        const had = routing.candidates.find((c) => c.projectId === req.projectId);
        routing.candidates = [had ?? { projectId: req.projectId, reason: '你选的项目' }, ...routing.candidates.filter((c) => c.projectId !== req.projectId)];
      } else {
        updated = chosen.map((it) => {
          const { duplicateOf: _d, conflict: _c, revNeedId: _r, createsRound: _cr, followsDue: _f, ...rest } = it;
          return { ...rest, type: it.type === 'rev' ? ('need' as const) : it.type, projectId: null };
        });
        const prev = routing.newProject;
        routing.newProject = {
          name: clip(req.newProject?.name?.trim() || prev?.name || m.title.replace(/\.[a-z0-9]{2,4}$/i, ''), 40),
          reason: prev?.reason ?? '你选择新建项目',
          firstRound: prev?.firstRound ?? (m.due ? { title: clip(m.title, 24), due: m.due.date, quote: m.due.quote } : null),
          template: prev?.template ?? null,
        };
      }
      // A newProject only stays while some item still goes to it.
      const merged = m.items.map((i) => updated.find((u) => u.id === i.id) ?? i);
      if (merged.every((i) => i.projectId)) delete routing.newProject;
      m.routing = routing;
      m.items = this.markRounds(m, merged);
    })()
      .catch((e: unknown) => this.deps.cfg.print(`inbox reroute ${id}: ${(e as Error).message}`))
      .finally(() => {
        m.stage = 'done';
        delete m.stageText;
        void this.save(userId, doc, createdAt);
      });
    return { rev };
  }

  async retry(userId: Id, id: string, as?: 'need'): Promise<{ rev: number }> {
    const { doc, createdAt } = await this.load(userId, id);
    if (as === 'need') doc.asNeed = true;
    delete doc.material.nature;
    delete doc.material.reference;
    const m = doc.material;
    if (m.status === 'committed' || m.status === 'analyzing') throw new ApiError('BAD_REQUEST');
    Object.assign(m, { status: 'analyzing', stage: 'reading', progress: null, summary: null, items: [], routing: null, steps: [] });
    delete m.fallbackReason;
    delete m.stageText;
    delete m.error;
    delete m.due;
    await this.save(userId, doc, createdAt);
    this.enqueue(id);
    return { rev: m.rev };
  }

  // ---------------------------------------------------------------- delete, 最近删除

  /**
   * Soft delete. Committed: `hide` keeps what went into projects, `undo` undoes the batch first (within
   * its undo window). An `input:` / `proposal:` item with no row of its own: its pending extracts are
   * ignored / the proposal rejected (the existing paths; nothing to restore).
   */
  async remove(userId: Id, id: string, mode: InboxRemoveMode = 'hide'): Promise<{ ok: true }> {
    if (mode !== 'hide' && mode !== 'undo') throw new ApiError('BAD_REQUEST', { field: 'mode' });
    if (id.startsWith('input:') || id.startsWith('proposal:')) {
      const row = await this.deps.accounts.inbox(id);
      if (!row || row.userId !== userId) return this.dismiss(userId, id);
    }
    const { doc } = await this.load(userId, id, true);
    if (doc.deleted) return { ok: true };
    const m = doc.material;
    if (m.status === 'analyzing') throw new ApiError('BAD_REQUEST', { field: 'status' });
    if (m.status === 'committed' && mode === 'undo') {
      await this.undo(userId, id);
      return this.trashIt(userId, id, 'undo');
    }
    return this.trashIt(userId, id, m.status === 'committed' ? 'hide' : 'pending');
  }

  private async trashIt(userId: Id, id: string, mode: InboxTrashCard['mode']): Promise<{ ok: true }> {
    const { doc, createdAt } = await this.load(userId, id, true);
    const at = this.now();
    doc.deleted = { at, mode };
    doc.material.deletedAt = at;
    await this.save(userId, doc, createdAt);
    return { ok: true };
  }

  /** A project's pending items shown in the inbox: ignore the extracts it shows / reject the proposal. */
  private async dismiss(userId: Id, id: string): Promise<{ ok: true }> {
    const s = this.deps.service.view(userId);
    if (id.startsWith('input:')) {
      const input = s.inputs[id.slice(6)];
      if (!input || !this.deps.service.readable(userId).has(input.projectId)) throw new ApiError('NOT_FOUND');
      for (const x of input.extracts) {
        if (x.state !== null || (x.conflict && input.privateTo === null) || x.type === 'action') continue;
        await this.submit(userId, { type: 'extract.ignored', payload: { inputId: input.id, extractId: x.id } } as Command);
      }
      return { ok: true };
    }
    const p = s.proposals[id.slice(9)];
    if (!p || !this.deps.service.readable(userId).has(p.projectId)) throw new ApiError('NOT_FOUND');
    if (p.status === 'open') await this.submit(userId, { type: 'proposal.rejected', payload: { proposalId: p.id } } as Command);
    return { ok: true };
  }

  async removeMany(userId: Id, ids: string[], mode: InboxRemoveMode = 'hide'): Promise<{ removed: string[]; failed: { id: string; code: string }[] }> {
    const removed: string[] = [];
    const failed: { id: string; code: string }[] = [];
    for (const id of ids) {
      try {
        await this.remove(userId, id, mode);
        removed.push(id);
      } catch (e) {
        failed.push({ id, code: (e as { code?: string }).code ?? 'ERROR' });
      }
    }
    return { removed, failed };
  }

  /** 清空已处理: committed (kept in their projects) and empty materials. */
  async clearProcessed(userId: Id): Promise<{ removed: number }> {
    let removed = 0;
    for (const r of await this.deps.accounts.inboxOf(userId)) {
      const doc = r.doc as Doc;
      if (doc.deleted || (doc.material.status !== 'committed' && doc.material.status !== 'empty')) continue;
      await this.trashIt(userId, r.id, doc.material.status === 'committed' ? 'hide' : 'pending');
      removed++;
    }
    return { removed };
  }

  async trash(userId: Id): Promise<{ items: InboxTrashCard[] }> {
    const items: InboxTrashCard[] = [];
    for (const r of await this.deps.accounts.inboxOf(userId)) {
      const d = (r.doc as Doc).deleted;
      if (!d) continue;
      items.push({ ...this.card((r.doc as Doc).material), deletedAt: d.at, mode: d.mode, purgeAt: new Date(Date.parse(d.at) + TRASH_MS).toISOString() });
    }
    items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
    return { items };
  }

  async restore(userId: Id, id: string): Promise<{ ok: true }> {
    const { doc, createdAt } = await this.load(userId, id, true);
    if (!doc.deleted) return { ok: true };
    doc.deleted = null;
    delete doc.material.deletedAt;
    await this.save(userId, doc, createdAt);
    return { ok: true };
  }

  /**
   * Only the row goes. What a commit put into projects keeps its own copy (the input's text and blob
   * reference), and blobs are never deleted, so every source a need or input cites stays openable.
   */
  async purge(userId: Id, id: string): Promise<{ ok: true }> {
    const { doc } = await this.load(userId, id, true);
    if (!doc.deleted) throw new ApiError('BAD_REQUEST', { field: 'deletedAt' });
    await this.deps.accounts.deleteInbox(id);
    return { ok: true };
  }

  // ---------------------------------------------------------------- commit and undo

  private async submit(userId: Id, cmd: Command): Promise<void> {
    await this.deps.service.submit(userId, { ...cmd, id: `ev-${randomUUID()}` } as Command);
  }

  /**
   * The DDL a need due `due` goes under in `projectId`: one with that due date; else, only when `create`
   * (the user confirmed 「新建截止」), a new one, shared within the batch and taken back on undo; else none.
   */
  /**
   * Items whose new need would end up under no deadline: no picked deadline, no date with an open or
   * new deadline that day, no parent with one, and no current deadline in the project to fall under.
   */
  private missingDue(s: State, id: string, virtual: boolean, byId: Map<string, InboxItem>, req: InboxCommitReq): string[] {
    const proposal = virtual && id.startsWith('proposal:');
    const input = virtual && id.startsWith('input:') ? s.inputs[id.slice(6)] : null;
    type Act = InboxCommitReq['items'][number];
    const key = (a: Act) => ('newProject' in a.target ? '' : a.target.projectId);
    const creates = (a: Act) => {
      if (a.action !== 'accept') return false;
      if (proposal) return true;
      if (input) {
        const x = input.extracts.find((y) => y.id === a.itemId);
        return x?.type === 'new' || x?.type === 'hyp';
      }
      const it = byId.get(a.itemId)!;
      return !it.conflict && (it.type === 'need' || it.type === 'hyp');
    };
    const dueOf = (a: Act): IsoDate | null => {
      if (a.due !== undefined) return a.due;
      if (input) return input.extracts.find((y) => y.id === a.itemId)?.due ?? null;
      const it = byId.get(a.itemId)!;
      return proposal ? null : (it.due ?? it.followsDue ?? null);
    };
    const wants = (a: Act) => a.createRound ?? (!virtual && byId.get(a.itemId)!.createsRound?.default === true);
    const openOn = (pid: Id, d: IsoDate) => !!pid && projectRounds(s, pid).some((r) => r.due === d && r.status !== 'delivered' && !r.span && !r.removed);
    const acts = req.items.filter(creates);
    const willMake = new Map<string, Set<IsoDate>>();
    const add = (k: string, d: IsoDate) => willMake.set(k, new Set([...(willMake.get(k) ?? []), d]));
    if (req.newProject?.firstRound?.due && req.items.some((a) => a.action !== 'skip' && 'newProject' in a.target)) add('', req.newProject.firstRound.due);
    for (const a of acts) {
      const d = dueOf(a);
      if (d && !a.roundId && !openOn(key(a), d) && wants(a)) add(key(a), d);
    }
    const own = (a: Act) => {
      const d = dueOf(a);
      return !!a.roundId || (!!d && (openOn(key(a), d) || !!willMake.get(key(a))?.has(d)));
    };
    const fromParent = (a: Act, depth: number): boolean => {
      if (virtual || depth > 5) return false;
      const p = a.parent !== undefined ? a.parent : (byId.get(a.itemId)!.suggestedParent ?? null);
      if (!p) return false;
      const pa = req.items.find((x) => x.itemId === p && key(x) === key(a));
      if (pa) return pa.action === 'merge' ? !!(pa.mergeInto && s.needs[pa.mergeInto]?.roundId) : creates(pa) && (own(pa) || fromParent(pa, depth + 1));
      return !!s.needs[p]?.roundId && s.needs[p]!.projectId === key(a);
    };
    const current = (k: string) => (k ? !!currentRound(s, k) : false) || (willMake.get(k)?.size ?? 0) > 0;
    return acts.filter((a) => !own(a) && !fromParent(a, 0) && !current(key(a))).map((a) => a.itemId);
  }

  private async roundFor(userId: Id, projectId: Id, due: IsoDate, title: string, made: Map<string, Id>, create: boolean, plan: UndoStep[]): Promise<Id | null> {
    const s = this.deps.service.view(userId);
    const hit = projectRounds(s, projectId).find((r) => r.due === due && r.status !== 'delivered' && !r.span);
    if (hit) return hit.id;
    const key = `${projectId}|${due}`;
    if (made.has(key)) return made.get(key)!;
    if (!create) return null;
    const roundId = `rnd-${randomUUID()}`;
    const today = this.today();
    await this.submit(userId, { type: 'round.created', payload: { roundId, projectId, title: clip(title, 40), kind: 'hard', start: today < due ? today : due, due } } as Command);
    made.set(key, roundId);
    plan.push({ t: 'round', roundId });
    return roundId;
  }

  async commit(userId: Id, id: string, req: InboxCommitReq): Promise<InboxCommitRes> {
    let doc: Doc;
    let createdAt: string | undefined;
    const row = await this.deps.accounts.inbox(id);
    // Pending items still in their project; once committed (and maybe undone) a row like any other.
    const virtual = (id.startsWith('input:') || id.startsWith('proposal:')) && !(row && row.userId === userId);
    if (row && row.userId === userId) {
      doc = row.doc as Doc;
      if (doc.deleted) throw new ApiError('BAD_REQUEST', { field: 'deletedAt' });
      createdAt = row.createdAt;
    } else if (virtual) {
      const material = this.virtual(userId, id);
      const input = id.startsWith('input:') ? this.deps.service.view(userId).inputs[id.slice(6)] : null;
      doc = { material, given: { source: 'project' }, contentHash: id, text: input ? input.body.map((b) => b.text).join('\n') : material.title, batch: null };
    } else throw new ApiError('NOT_FOUND');
    const m = doc.material;
    if (m.status !== 'ready') throw new ApiError('BAD_REQUEST', { field: 'status' });
    if (!Array.isArray(req.items) || !req.items.length) throw new ApiError('BAD_REQUEST', { field: 'items' });
    const byId = new Map(m.items.map((i) => [i.id, i]));
    for (const a of req.items) {
      if (!byId.has(a.itemId)) throw new ApiError('BAD_REQUEST', { field: 'itemId' });
      if (!['accept', 'merge', 'skip'].includes(a.action)) throw new ApiError('BAD_REQUEST', { field: 'action' });
      if (a.action === 'merge' && !a.mergeInto) throw new ApiError('BAD_REQUEST', { field: 'mergeInto' });
    }
    const wantsNew = req.items.some((a) => a.action !== 'skip' && 'newProject' in a.target);
    if (wantsNew && (!req.newProject || !req.newProject.name?.trim())) throw new ApiError('BAD_REQUEST', { field: 'newProject' });
    const readable = this.deps.service.readable(userId);
    for (const a of req.items) {
      if (a.action === 'skip' || 'newProject' in a.target) continue;
      if (!readable.has(a.target.projectId)) throw new ApiError('NOT_A_MEMBER');
      if (virtual && a.target.projectId !== byId.get(a.itemId)!.projectId) throw new ApiError('BAD_REQUEST', { field: 'target' });
    }
    const sv = this.deps.service.view(userId);
    for (const a of req.items) {
      if (a.roundTitle !== undefined && typeof a.roundTitle !== 'string') throw new ApiError('BAD_REQUEST', { field: 'roundTitle' });
      if (a.roundId === undefined || a.action === 'skip') continue;
      const r = typeof a.roundId === 'string' ? sv.rounds[a.roundId] : undefined;
      if (!r || r.removed || 'newProject' in a.target || r.projectId !== a.target.projectId) throw new ApiError('BAD_REQUEST', { field: 'roundId' });
    }
    // Every need it makes gets a deadline (the user's rule): else nothing is written and the client asks for dates.
    const missing = this.missingDue(sv, id, virtual, byId, req);
    if (missing.length) throw new ApiError('NEEDS_DUE', { itemIds: missing });

    const plan: UndoStep[] = [];
    const made = new Map<string, Id>();
    let created = 0;
    let merged = 0;
    let changedDue = 0;
    let revised = 0;
    const projectIds = new Set<Id>();
    const needOf: Record<string, Id> = {};
    /** Before a revision goes in: what the need said, for undo. */
    const noteRevision = (needId: Id | null | undefined, inputId: Id, extractId: Id) => {
      const n = needId ? this.deps.service.view(userId).needs[needId] : null;
      if (!n) return;
      // Accepting a revision adds revision `${inputId}:${extractId}` and a work item of the same id on the need.
      plan.push({ t: 'revised', needId: n.id, prev: (n.kind === 'ext' ? n.accept : n.expect) ?? n.title, revisionId: `${inputId}:${extractId}` });
      plan.push({ t: 'work', workId: `${inputId}:${extractId}` });
      revised++;
    };
    try {
      let newProjectId: Id | null = null;
      if (wantsNew) {
        newProjectId = `p-${randomUUID()}`;
        await this.submit(userId, { type: 'project.created', payload: { projectId: newProjectId, name: clip(req.newProject!.name, 40) } } as Command);
        plan.push({ t: 'project', projectId: newProjectId });
        const fr = req.newProject!.firstRound;
        if (fr?.due) await this.roundFor(userId, newProjectId, fr.due, fr.title || req.newProject!.name, made, true, plan);
      }
      const target = (a: InboxCommitReq['items'][number]) => ('newProject' in a.target ? newProjectId! : a.target.projectId);

      if (virtual && id.startsWith('proposal:')) {
        const a = req.items[0]!;
        const p = this.deps.service.view(userId).proposals[id.slice(9)]!;
        if (a.action === 'skip') await this.submit(userId, { type: 'proposal.rejected', payload: { proposalId: p.id } } as Command);
        else if (a.action === 'merge') {
          await this.submit(userId, { type: 'proposal.rejected', payload: { proposalId: p.id } } as Command);
          merged += await this.recordMerge(userId, p.projectId, a.mergeInto!, m.title, p.title, plan);
          needOf[a.itemId] = a.mergeInto!;
        } else {
          const needId = `n-${randomUUID()}`;
          const roundId =
            a.roundId ??
            (a.due ? await this.roundFor(userId, p.projectId, a.due, a.roundTitle?.trim() || p.title, made, a.createRound === true, plan) : null) ??
            currentRound(this.deps.service.view(userId), p.projectId)?.id ??
            null;
          await this.submit(userId, { type: 'proposal.accepted', payload: { proposalId: p.id, needId, roundId } } as Command);
          plan.push({ t: 'need', needId, kind: p.kind === 'hyp' ? 'hyp' : 'ext' });
          needOf[a.itemId] = needId;
          created++;
        }
        projectIds.add(p.projectId);
      } else if (virtual) {
        const input = this.deps.service.view(userId).inputs[id.slice(6)]!;
        // The deadlines it makes come first, so an undated item finds the project's current one.
        for (const a of req.items) {
          const x = input.extracts.find((y) => y.id === a.itemId)!;
          const due = a.due !== undefined ? a.due : x.due;
          if (a.action === 'accept' && (x.type === 'new' || x.type === 'hyp') && !a.roundId && due && a.createRound === true) await this.roundFor(userId, input.projectId, due, a.roundTitle?.trim() || x.text, made, true, plan);
        }
        for (const a of req.items) {
          const x = input.extracts.find((y) => y.id === a.itemId)!;
          if (a.action === 'skip') {
            await this.submit(userId, { type: 'extract.ignored', payload: { inputId: input.id, extractId: x.id } } as Command);
            continue;
          }
          projectIds.add(input.projectId);
          if (a.action === 'merge') {
            await this.submit(userId, { type: 'extract.ignored', payload: { inputId: input.id, extractId: x.id } } as Command);
            merged += await this.recordMerge(userId, input.projectId, a.mergeInto!, input.title, x.text, plan);
            needOf[a.itemId] = a.mergeInto!;
          } else if (x.type === 'new' || x.type === 'hyp') {
            const needId = `n-${randomUUID()}`;
            const due = a.due !== undefined ? a.due : x.due;
            const roundId = a.roundId ?? (due ? await this.roundFor(userId, input.projectId, due, a.roundTitle?.trim() || x.text, made, a.createRound === true, plan) : null);
            await this.submit(userId, { type: 'extract.accepted', payload: { inputId: input.id, extractId: x.id, needId, ...(roundId ? { roundId } : {}) } } as Command);
            plan.push({ t: 'need', needId, kind: x.type === 'hyp' ? 'hyp' : 'ext' }, { t: 'work', workId: `${input.id}:${x.id}` });
            needOf[a.itemId] = needId;
            created++;
          } else {
            if (x.type === 'rev') noteRevision(x.needId, input.id, x.id);
            if (x.type === 'rev' && x.needId) needOf[a.itemId] = x.needId;
            await this.submit(userId, { type: 'extract.accepted', payload: { inputId: input.id, extractId: x.id } } as Command);
          }
        }
      } else {
        // One input per target project, carrying that project's items as extracts, then each decided.
        const { paras } = toItems(doc.text ?? m.title, 'p');
        const groups = new Map<Id, InboxCommitReq['items']>();
        for (const a of req.items) {
          if (a.action === 'skip') continue;
          const pid = target(a);
          groups.set(pid, [...(groups.get(pid) ?? []), a]);
        }
        const scene: Scene = m.kind === 'mail' ? 'mail' : m.kind === 'chat' ? 'chat' : 'doc';
        for (const [pid, unordered] of groups) {
          projectIds.add(pid);
          const inputId = `in-${randomUUID()}`;
          // Parents: the one the commit gives, else the suggested one; an item of this project's group (as an
          // extract id, or the need it merges into) or an existing need. Parents are accepted before their steps.
          const inGroup = new Map(unordered.map((a) => [a.itemId, a]));
          const parentOf = (a: InboxCommitReq['items'][number]): string | null => {
            const p = a.parent !== undefined ? a.parent : (byId.get(a.itemId)!.suggestedParent ?? null);
            if (!p || p === a.itemId) return null;
            const pa = inGroup.get(p);
            if (pa) return pa.action === 'merge' ? (pa.mergeInto ?? null) : pa.action === 'accept' && !byId.get(p)!.conflict ? p : null;
            const n = this.deps.service.view(userId).needs[p];
            return n && n.projectId === pid ? n.id : null;
          };
          const depth = (a: InboxCommitReq['items'][number]): number => {
            let d = 0;
            for (let cur: string | null = parentOf(a); cur && inGroup.has(cur) && d < 5; cur = parentOf(inGroup.get(cur)!)) d++;
            return d;
          };
          const acts = [...unordered].sort((x, y) => depth(x) - depth(y));
          // The deadlines it makes come first (one per date), so an undated item finds the project's current one.
          for (const a of acts) {
            const it = byId.get(a.itemId)!;
            const d = a.due !== undefined ? a.due : (it.due ?? it.followsDue ?? null);
            const makes = a.action === 'accept' && !it.conflict && (it.type === 'need' || it.type === 'hyp');
            if (makes && !a.roundId && d && (a.createRound ?? it.createsRound?.default === true)) await this.roundFor(userId, pid, d, a.roundTitle?.trim() || (it.createsRound?.due === d ? it.createsRound.title : it.text), made, true, plan);
          }
          const paraOf = (q: string | null) => (q ? (paras.find((p) => p.text === q || p.text.includes(q.slice(0, 20)))?.id ?? null) : null);
          const extracts: ExtractInput[] = acts.map((a) => {
            const it = byId.get(a.itemId)!;
            const creates = a.action === 'accept' && !it.conflict && (it.type === 'need' || it.type === 'hyp');
            const revises = a.action === 'accept' && !it.conflict && it.type === 'rev' && it.revNeedId;
            return {
              id: it.id,
              type: creates ? (it.type === 'hyp' ? 'hyp' : 'new') : revises ? 'rev' : 'action',
              text: it.text,
              paraId: paraOf(it.quote),
              ...(revises ? { needId: it.revNeedId } : {}),
              ...(creates && parentOf(a) ? { parent: parentOf(a) } : {}),
              due: a.due !== undefined ? a.due : (it.due ?? it.followsDue ?? null),
            };
          });
          const fileKind = m.kind === 'pdf' || m.kind === 'docx' ? m.kind : 'txt';
          await this.submit(userId, {
            type: 'input.imported',
            payload: {
              inputId,
              projectId: pid,
              kind: fileKind,
              title: m.title,
              from: null,
              date: this.today(),
              blobHash: fileKind === 'txt' ? null : (doc.given.blobHash ?? null),
              body: paras,
              extracts,
              detector: 'inbox',
              scene,
              ...(m.summary ? { summary: clip(m.summary, 200) } : {}),
              private: false,
            },
          } as Command);
          plan.push({ t: 'input', inputId, scene });
          for (const a of acts) {
            const it = byId.get(a.itemId)!;
            const x = extracts.find((e) => e.id === it.id)!;
            if (a.action === 'merge') {
              await this.submit(userId, { type: 'extract.accepted', payload: { inputId, extractId: x.id } } as Command);
              merged += await this.recordMerge(userId, pid, a.mergeInto!, m.title, it.text, plan);
              needOf[a.itemId] = a.mergeInto!;
            } else if (it.conflict) {
              if (a.conflict === 'apply') {
                const need = this.deps.service.view(userId).needs[it.conflict.needId];
                if (need) {
                  const roundId = await this.roundFor(userId, need.projectId, it.conflict.new, need.title, made, true, plan);
                  await this.submit(userId, { type: 'need.updated', payload: { needId: need.id, roundId } } as Command);
                  plan.push({ t: 'moved', needId: need.id, roundId: need.roundId });
                  changedDue++;
                  needOf[a.itemId] = need.id;
                }
                await this.submit(userId, { type: 'extract.accepted', payload: { inputId, extractId: x.id } } as Command);
              } else await this.submit(userId, { type: 'extract.ignored', payload: { inputId, extractId: x.id } } as Command);
            } else if (x.type === 'new' || x.type === 'hyp') {
              const needId = `n-${randomUUID()}`;
              // Its deadline: the one picked, else its date's, else its parent's (else the core puts it under the current one).
              const par = parentOf(a);
              const parentNeed = par ? (needOf[par] ?? par) : null;
              const roundId =
                a.roundId ??
                (x.due ? await this.roundFor(userId, pid, x.due, a.roundTitle?.trim() || (it.createsRound?.due === x.due ? it.createsRound.title : it.text), made, a.createRound ?? it.createsRound?.default === true, plan) : null) ??
                (parentNeed ? (this.deps.service.view(userId).needs[parentNeed]?.roundId ?? null) : null);
              await this.submit(userId, { type: 'extract.accepted', payload: { inputId, extractId: x.id, needId, ...(roundId ? { roundId } : {}) } } as Command);
              plan.push({ t: 'need', needId, kind: x.type === 'hyp' ? 'hyp' : 'ext' }, { t: 'work', workId: `${inputId}:${x.id}` });
              needOf[a.itemId] = needId;
              created++;
            } else {
              if (x.type === 'rev') noteRevision(x.needId, inputId, x.id);
              if (x.type === 'rev' && x.needId) needOf[a.itemId] = x.needId;
              await this.submit(userId, { type: 'extract.accepted', payload: { inputId, extractId: x.id } } as Command);
            }
          }
        }
      }
    } catch (e) {
      // Half a commit is worse than none: take back what was written, then report.
      await this.revert(userId, plan).catch(() => undefined);
      throw e;
    }
    const summary: InboxCommitRes = {
      batchId: `batch-${randomUUID()}`,
      projectIds: [...projectIds],
      created,
      merged,
      changedDue,
      revised,
      undoUntil: new Date(this.deps.cfg.now().getTime() + UNDO_MS).toISOString(),
    };
    // What B5 reports: deadlines made, and new needs left under none.
    const after = this.deps.service.view(userId);
    summary.createdRounds = plan.flatMap((x) => {
      const r = x.t === 'round' ? after.rounds[x.roundId] : null;
      return r ? [{ roundId: r.id, projectId: r.projectId, title: r.title, due: r.due }] : [];
    });
    const createdNeeds = new Set(plan.flatMap((x) => (x.t === 'need' ? [x.needId] : [])));
    summary.undatedItems = Object.entries(needOf).filter(([, nid]) => createdNeeds.has(nid) && after.needs[nid] && !after.needs[nid]!.roundId).map(([item]) => item);
    doc.batch = { summary, at: this.now(), plan, needOf, seq: this.deps.service.head };
    m.status = 'committed';
    m.committed = { ...summary, at: this.now() };
    await this.save(userId, doc, createdAt);
    return summary;
  }

  /** 合并到: the material's sentence becomes a work item on the existing need (its source hangs there). */
  private async recordMerge(userId: Id, projectId: Id, needId: Id, title: string, why: string, plan: UndoStep[]): Promise<number> {
    const need = this.deps.service.view(userId).needs[needId];
    if (!need || need.projectId !== projectId) throw new ApiError('BAD_REQUEST', { field: 'mergeInto' });
    const workId = `w-${randomUUID()}`;
    await this.submit(userId, { type: 'work.recorded', payload: { workId, projectId, needId, src: 'doc', text: clip(title, 80), why: clip(why, 200), date: this.today() } } as Command);
    plan.push({ t: 'work', workId });
    return 1;
  }

  /** Takes a batch back with compensating events, newest first; the deadlines and inputs it made go last. */
  private async revert(userId: Id, plan: UndoStep[]): Promise<void> {
    const projects: Id[] = [];
    const later: UndoStep[] = [];
    for (const step of [...plan].reverse()) {
      if (step.t === 'round' || step.t === 'input') {
        later.push(step);
        continue;
      }
      if (step.t === 'need') {
        // Deleted, not just dropped: an undone commit leaves nothing in the views (old clients see 不做 / 搁置).
        // Already deleted by hand: nothing to do. Later needs of the batch come first, so children go before parents.
        if (!this.deps.service.view(userId).needs[step.needId]) continue;
        await this.submit(userId, { type: 'need.status_set', payload: { needId: step.needId, status: step.kind === 'hyp' ? 'parked' : 'dropped', deleted: true } } as Command);
      } else if (step.t === 'work') {
        // The work item the batch put on a need (its source in 脉络): ignored, unless it already is.
        await this.submit(userId, { type: 'work.ignored', payload: { workId: step.workId } } as Command).catch((e: unknown) => this.deps.cfg.print(`inbox undo: work ${step.workId} kept (${(e as Error).message})`));
      } else if (step.t === 'moved') {
        await this.submit(userId, { type: 'need.updated', payload: { needId: step.needId, roundId: step.roundId } } as Command);
      } else if (step.t === 'revised') {
        // The batch's revision is retracted (gone from the history); if another came after it, a new one restores the text.
        const payload = { needId: step.needId, revisionId: `undo-${randomUUID()}`, text: step.prev, why: '撤销收进来的修订', date: this.today() };
        await this.submit(userId, { type: 'need.revised', payload: { ...payload, retracts: step.revisionId } } as Command).catch(() =>
          this.submit(userId, { type: 'need.revised', payload: { ...payload, revisionId: `undo-${randomUUID()}` } } as Command),
        );
      } else if (step.t === 'project') projects.push(step.projectId);
    }
    for (const step of later) {
      try {
        if (step.t === 'round') await this.submit(userId, { type: 'round.updated', payload: { roundId: step.roundId, removed: true } } as Command);
        else if (step.t === 'input') await this.submit(userId, { type: 'input.scene_set', payload: { inputId: step.inputId, scene: step.scene, removed: true } } as Command);
      } catch (e) {
        // Something else went under that deadline since: it stays.
        this.deps.cfg.print(`inbox undo: ${step.t} kept (${(e as Error).message})`);
      }
    }
    // A project the batch created is archived when nothing else went into it since.
    const s = this.deps.service.view(userId);
    const ours = new Set(plan.filter((p) => p.t === 'need').map((p) => (p as { needId: Id }).needId));
    for (const pid of projects) {
      const other = Object.values(s.needs).some((n: Need) => n.projectId === pid && !ours.has(n.id));
      if (!other && !s.projects[pid]?.archived) await this.submit(userId, { type: 'project.archived', payload: { projectId: pid } } as Command);
    }
  }

  /**
   * Why undo is not allowed now, or null. Past the undo window; or, in a project with other members, the
   * caller did not bring the material in (a row is its adder's own; an `input:` / `proposal:` one was
   * brought in by the input's importer / the proposal's author).
   */
  private undoBlocked(userId: Id, id: string, batch: Batch): 'undoUntil' | 'addedBy' | null {
    if (batch.summary.undoUntil < this.now()) return 'undoUntil';
    const s = this.deps.service.view(userId);
    const adder = id.startsWith('input:') ? s.inputs[id.slice(6)]?.importedBy : id.startsWith('proposal:') ? s.proposals[id.slice(9)]?.by : userId;
    if (adder !== userId && batch.summary.projectIds.some((pid) => (s.projects[pid]?.memberIds.length ?? 0) > 1)) return 'addedBy';
    return null;
  }

  /** Item id -> need: recorded at commit; for older batches, the need an accepted extract made, or the need a revision changed. */
  private needsOf(userId: Id, id: string, doc: Doc): Record<string, Id> {
    const b = doc.batch;
    if (!b) return {};
    if (b.needOf) return b.needOf;
    const s = this.deps.service.view(userId);
    const inputIds = b.plan.flatMap((x) => (x.t === 'input' ? [x.inputId] : []));
    if (id.startsWith('input:')) inputIds.push(id.slice(6));
    const out: Record<string, Id> = {};
    for (const it of doc.material.items) {
      for (const iid of inputIds) {
        const x = s.inputs[iid]?.extracts.find((e) => e.id === it.id);
        if (x?.resultNeedId) out[it.id] = x.resultNeedId;
      }
      if (!out[it.id] && it.type === 'rev' && it.revNeedId) out[it.id] = it.revNeedId;
    }
    return out;
  }

  /** A committed material's items name the need each one went to (`needId`). */
  private withNeedIds(userId: Id, doc: Doc): InboxMaterial {
    if (doc.material.status !== 'committed' || !doc.batch) return doc.material;
    const map = this.needsOf(userId, doc.material.id, doc);
    return { ...doc.material, items: doc.material.items.map((it) => (map[it.id] ? { ...it, needId: map[it.id] } : it)) };
  }

  /** What `undo` would do now, without writing: each need it touches, the deadlines and project it may take away, and changes since the commit. */
  async undoPreview(userId: Id, id: string): Promise<InboxUndoPreview> {
    const { doc } = await this.load(userId, id, true);
    const b = doc.batch;
    if (doc.material.status !== 'committed' || !b) throw new ApiError('BAD_REQUEST', { field: 'status' });
    const s = this.deps.service.view(userId);
    const itemOf = new Map(Object.entries(this.needsOf(userId, id, doc)).map(([item, need]) => [need, item]));
    const items: InboxUndoPreview['items'] = [];
    const add = (needId: Id, action: InboxUndoPreview['items'][number]['action'], extra: { from?: IsoDate | null; to?: IsoDate | null } = {}) => {
      const n = s.needs[needId];
      // Already deleted by hand: undo leaves it alone.
      if (!n || items.some((x) => x.needId === needId && x.action === action)) return;
      items.push({ itemId: itemOf.get(needId) ?? null, needId, projectId: n.projectId, code: n.code, title: n.title, kind: n.kind, action, ...extra });
    };
    for (const step of b.plan) {
      if (step.t === 'need') add(step.needId, 'delete');
      else if (step.t === 'revised') add(step.needId, 'restore');
      else if (step.t === 'moved') {
        const n = s.needs[step.needId];
        const due = (rid: Id | null) => (rid ? (s.rounds[rid]?.due ?? null) : null);
        add(step.needId, 'revert-due', { from: due(n?.roundId ?? null), to: due(step.roundId) });
      } else if (step.t === 'work' && step.workId.startsWith('w-')) {
        const w = s.work[step.workId];
        if (w?.needId && !w.ignored) add(w.needId, 'unmerge');
      }
    }
    const touched = new Set(items.filter((x) => x.action !== 'unmerge').map((x) => x.needId));
    const deadlines = b.plan.flatMap((x) => {
      const r = x.t === 'round' ? s.rounds[x.roundId] : null;
      return r && !r.removed ? [{ roundId: r.id, projectId: r.projectId, title: r.title, due: r.due }] : [];
    });
    const np = b.plan.find((x) => x.t === 'project') as { projectId: Id } | undefined;
    // Changes since the commit to the needs undo deletes or rewrites, by anyone (`byMe` marks the caller's own).
    let from = b.seq;
    if (from === undefined) {
      from = 0;
      for (let q = 1; q <= this.deps.service.head; q++) if ((this.deps.service.eventAt(q)?.recordedAt ?? '') <= b.at) from = q;
    }
    const changedSince: InboxUndoPreview['changedSince'] = [];
    for (let q = from + 1; q <= this.deps.service.head; q++) {
      const e = this.deps.service.eventAt(q);
      if (!e) continue;
      const pl = e.payload as Record<string, unknown>;
      let needId: Id | null = null;
      let what: InboxUndoPreview['changedSince'][number]['what'] | null = null;
      if (e.type === 'need.status_set') [needId, what] = [pl.needId as Id, 'status'];
      else if (e.type === 'need.updated') [needId, what] = [pl.needId as Id, pl.title !== undefined ? 'title' : pl.roundId !== undefined ? 'round' : pl.ownerId !== undefined ? 'owner' : 'parent'];
      else if (e.type === 'need.revised') [needId, what] = [pl.needId as Id, 'text'];
      else if (e.type === 'work.recorded' || e.type === 'work.linked') [needId, what] = [(pl.needId as Id | undefined) ?? null, 'work'];
      else if (e.type === 'need.created') [needId, what] = [(pl.parentId as Id | undefined) ?? null, 'child'];
      if (!needId || !what || !touched.has(needId)) continue;
      const n = s.needs[needId]!;
      changedSince.push({
        needId,
        code: n.code,
        title: n.title,
        what,
        ...(what === 'status' ? { status: pl.status as Need['status'] } : {}),
        by: e.actorId,
        byName: this.deps.service.current.users[e.actorId]?.displayName ?? e.actorId,
        byMe: e.actorId === userId,
        at: e.recordedAt,
      });
    }
    const blocked = this.undoBlocked(userId, id, b);
    const ref = b.summary.reference;
    const refTitle = ref ? await this.deps.references?.get(userId, ref.projectId, ref.referenceId).then((r) => r.title).catch(() => null) : null;
    return {
      ...(ref && refTitle ? { reference: { referenceId: ref.referenceId, title: refTitle } } : {}),
      allowed: blocked === null,
      ...(blocked ? { reason: blocked } : {}),
      undoUntil: b.summary.undoUntil,
      projectIds: b.summary.projectIds,
      items,
      deadlines,
      newProject: np && s.projects[np.projectId] && !s.projects[np.projectId]!.archived ? np.projectId : null,
      changedSince,
    };
  }

  async undo(userId: Id, id: string): Promise<{ ok: true }> {
    const { doc, createdAt } = await this.load(userId, id);
    const m = doc.material;
    if (m.status !== 'committed' || !doc.batch) throw new ApiError('BAD_REQUEST', { field: 'status' });
    const blocked = this.undoBlocked(userId, id, doc.batch);
    if (blocked === 'undoUntil') throw new ApiError('BAD_REQUEST', { field: 'undoUntil' });
    if (blocked === 'addedBy') throw new ApiError('NOT_AUTHORISED', { field: 'addedBy' });
    const ref = doc.batch.summary.reference;
    // Added as a reference: it goes to the project's 最近删除 (already removed there: nothing to do).
    if (ref) await this.deps.references?.remove(userId, ref.projectId, ref.referenceId).catch(() => undefined);
    await this.revert(userId, doc.batch.plan);
    doc.batch = null;
    m.status = 'ready';
    m.committed = null;
    await this.save(userId, doc, createdAt);
    return { ok: true };
  }
}

