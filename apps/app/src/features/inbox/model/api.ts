import { Platform } from 'react-native';
import { mockInbox } from './mock';

/*
 * The personal inbox (mobile-v2 「需求」 tab) through the app's `api()` (S's `inbox.*` routes), so it
 * works on web, iOS and desktop. Materials are the user's own until committed into projects; the
 * existing per-project pending items come back as materials too (`input:<id>`, `proposal:<id>`).
 * An analysis is followed by long-polling `inbox.get` with the last `rev`. Until the server has these
 * routes a local mock stands in, but only in dev builds, with `?inboxmock=1`, or EXPO_PUBLIC_INBOX_MOCK=1.
 */

export type CardKind = 'text' | 'pdf' | 'docx' | 'image' | 'mail' | 'chat' | 'proposal';
export type MaterialStatus = 'analyzing' | 'ready' | 'committed' | 'empty' | 'failed';
export type Stage = 'reading' | 'extracting' | 'routing' | 'checking' | 'done';

export interface InboxCard {
  id: string;
  kind: CardKind;
  title: string;
  /** 「邮件」「项目 Agent」「12 条消息」「PDF 6 页」…, shown next to the time. */
  source: string;
  addedAt: string;
  status: MaterialStatus;
  stage?: Stage;
  progress?: { page: number; pages: number } | null;
  counts: { items: number; projects: number; duplicates: number; conflicts: number };
  projectIds: string[];
  committed?: { projectIds: string[]; count: number };
  error?: { code: string; message?: string };
}

/** An item the analysis found. A2's review reads the details; B2 shows type and text as they arrive. */
export interface InboxItem {
  id: string;
  type: 'need' | 'hyp' | 'rev';
  text: string;
  [k: string]: unknown;
}

/** One tool call of the analysis (Claude Code): shown as a grey line in the block of its stage. */
export interface InboxStep {
  id: string;
  /** The raw tool name: 'Read', 'mcp__meetless__list_needs', 'mcp__meetless__search'… */
  tool: string;
  summary: string;
  stage: Exclude<Stage, 'done'>;
  /** Null while it runs. */
  ok: boolean | null;
  at?: string;
}

export interface InboxMaterial extends InboxCard {
  rev: number;
  /** Who analysed it; `deepseek` with a reason when the server fell back from Claude Code. */
  analyzer?: 'claude-code' | 'deepseek';
  fallbackReason?: string;
  steps?: InboxStep[];
  /** The server's own words for what is happening now, when it sends them. */
  stageText?: string;
  sizeBytes?: number;
  pages?: number;
  summary?: string;
  due?: { date: string; quote?: string } | null;
  items: InboxItem[];
  /** The project suggestion (B3), set once the analysis is done; A2 reads it. */
  routing?: unknown;
}

export interface InboxList {
  pending: InboxCard[];
  recent: InboxCard[];
  older: number;
  badge: number;
}

export interface CommitResult {
  batchId: string;
  projectIds: string[];
  created: number;
  merged: number;
  revised?: number;
  changedDue: number;
  undoUntil: string;
  /** Deadlines the commit made (newer servers). */
  createdRounds?: { roundId: string; projectId: string; title: string; due: string }[];
  /** Items whose new need ended up under no deadline (newer servers). */
  undatedItems?: string[];
  /** Added as one of the project's references (A2's 加为 X 的参考, inbox.addReference) instead of needs. */
  reference?: { referenceId: string; title: string };
}

export type AddSource = 'paste' | 'file' | 'camera' | 'album' | 'drop' | 'share';

type R<T> = { ok: true; data: T } | { ok: false; code: string };
/** The app's `api`, loosely typed: the `inbox.*` names arrive in `@meetless/api` with S's v3. */
export type ApiFn = (name: string, input: Record<string, unknown>) => Promise<R<unknown>>;

export class InboxError extends Error {
  /** The server's error details, e.g. NEEDS_DUE's `{ itemIds }`. */
  constructor(
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(code);
  }
}

/** Never in production builds: only a dev build or EXPO_PUBLIC_INBOX_MOCK=1 may use the mock; without the routes the inbox falls back to the per-project items in core. */
const MOCK_ALLOWED = __DEV__ || process.env.EXPO_PUBLIC_INBOX_MOCK === '1';
/** `?inboxmock=1` forces the mock on web, but only where the mock is allowed at all. */
const EXPLICIT_MOCK = MOCK_ALLOWED && Platform.OS === 'web' && typeof location !== 'undefined' && /[?&]inboxmock=/.test(location.search);
let mock = EXPLICIT_MOCK;
let available: boolean | null = mock ? true : null;

/** Whether the server has the inbox routes (or a dev mock stands in); null until the first call. */
export function inboxAvailable(): boolean | null {
  return available;
}

const fromMock = <T,>(name: string, input: Record<string, unknown>) =>
  mockInbox.call<T>(name, input).catch((e: unknown) => {
    throw new InboxError(e instanceof Error ? e.message : 'MOCK', (e as { details?: unknown }).details);
  });

function unavailable<T>(name: string, input: Record<string, unknown>): Promise<T> {
  if (MOCK_ALLOWED) {
    mock = true;
    available = true;
    return fromMock<T>(name, input);
  }
  available = false;
  throw new InboxError('INBOX_UNAVAILABLE');
}

async function call<T>(api: ApiFn, name: string, input: Record<string, unknown>): Promise<T> {
  if (mock) return fromMock<T>(name, input);
  if (available === false) throw new InboxError('INBOX_UNAVAILABLE');
  let r: R<unknown>;
  try {
    r = await api(name, input);
  } catch {
    return unavailable<T>(name, input);
  }
  if (!r.ok) {
    // A server without the inbox answers the list with NOT_FOUND (404); for one material NOT_FOUND is real.
    if (/NOT_AVAILABLE|UNKNOWN|ROUTE|HTTP_404/.test(r.code) || (name === 'inbox.list' && r.code === 'NOT_FOUND')) return unavailable<T>(name, input);
    throw new InboxError(r.code, (r as { details?: unknown }).details);
  }
  available = true;
  return r.data as T;
}

export const listInbox = (api: ApiFn) => call<InboxList>(api, 'inbox.list', {});
/** The material; while it is analysing, the server holds the call (up to 20 s) until it changes past `rev`. */
export const getMaterial = (api: ApiFn, materialId: string, rev?: number) => call<InboxMaterial>(api, 'inbox.get', { materialId, ...(rev !== undefined ? { rev } : {}) });
/** Pasted text, or an uploaded file or photo (`blobHash` from `bridge.uploadBlob`) with iOS's on-device OCR text when there is some. */
export const addMaterial = (
  api: ApiFn,
  input: { source: AddSource; text?: string; blobHash?: string; mediaType?: string; fileName?: string; ocrText?: string | null },
) => call<{ id: string; rev: number; existing: boolean }>(api, 'inbox.add', input as Record<string, unknown>);
export const commitMaterial = (api: ApiFn, materialId: string, body: Record<string, unknown>) => call<CommitResult>(api, 'inbox.commit', { materialId, ...body });
export const undoMaterial = (api: ApiFn, materialId: string) => call<{ ok: true }>(api, 'inbox.undo', { materialId });
export const retryMaterial = (api: ApiFn, materialId: string) => call<{ rev: number }>(api, 'inbox.retry', { materialId });
/**
 * Deletes one material into 最近删除. A committed one is `hide` (只从列表移除, the default: project
 * content stays) or `undo` (撤销并删除: the batch is undone first, only before `undoUntil`). An
 * `input:` / `proposal:` item has no row: its pending extracts are ignored, or the proposal rejected,
 * and that cannot be restored.
 */
export const removeMaterial = (api: ApiFn, materialId: string, mode?: 'hide' | 'undo') => call<{ ok: true }>(api, 'inbox.remove', { materialId, ...(mode ? { mode } : {}) });
export const removeMaterials = (api: ApiFn, ids: string[], mode?: 'hide' | 'undo') => call<{ removed: string[]; failed: { id: string; code: string }[] }>(api, 'inbox.removeMany', { ids, ...(mode ? { mode } : {}) });
/** 清空已处理: every committed and empty material, 只从列表移除 (project content always stays). */
export const clearProcessed = (api: ApiFn) => call<{ removed: number }>(api, 'inbox.clearProcessed', {});

/** A material in 最近删除: how it was deleted, and when it goes for good. */
export interface InboxTrashCard extends InboxCard {
  deletedAt: string;
  mode: 'pending' | 'hide' | 'undo';
  purgeAt: string;
}
export const listTrash = (api: ApiFn) => call<{ items: InboxTrashCard[] }>(api, 'inbox.trash', {});
/** Back to its group: pending → 待你确认, hide → 最近收进来的, undo → pending again. */
export const restoreMaterial = (api: ApiFn, materialId: string) => call<{ ok: true }>(api, 'inbox.restore', { materialId });
/** For good. Sources that project items still cite stay openable. */
export const purgeMaterial = (api: ApiFn, materialId: string) => call<{ ok: true }>(api, 'inbox.purge', { materialId });

/** D4: what 「撤销并删除」 would do, from the server (S2's inbox.undoPreview). */
export interface InboxUndoPreview {
  /** False past `undoUntil`, or (`addedBy`) in a shared project when someone else brought it in. */
  allowed: boolean;
  reason?: 'undoUntil' | 'addedBy';
  undoUntil: string;
  projectIds: string[];
  items: { itemId: string | null; needId: string; projectId: string; code: string; title: string; kind: string; action: 'delete' | 'restore' | 'revert-due' | 'unmerge'; from?: string | null; to?: string | null }[];
  deadlines: { roundId: string; projectId: string; title: string; due: string }[];
  newProject: string | null;
  changedSince: { needId: string; code: string; title: string; what: string; status?: string; by: string; byName: string; byMe: boolean; at: string }[];
}
export const undoPreview = (api: ApiFn, materialId: string) => call<InboxUndoPreview>(api, 'inbox.undoPreview', { materialId });

/** Seeds the mock with the signed-in user's projects so its suggestions name real ones. */
export const seedMockProjects = (ids: string[]) => mockInbox.seed(ids);

// ---------------------------------------------------------------- A2 (review): the user picks the project
/**
 * S's `inbox.reroute`: move all items (or `itemIds`) to `projectId` or a new project; the server re-checks
 * them against it (no re-extraction). Resolves with the material once its `stage` is 'done' again.
 */
export async function rerouteMaterial(
  api: ApiFn,
  materialId: string,
  body: { projectId?: string; newProject?: { name?: string }; itemIds?: string[] },
): Promise<InboxMaterial> {
  let { rev } = await call<{ rev: number }>(api, 'inbox.reroute', { materialId, ...body });
  for (let i = 0; i < 10; i++) {
    const m = await getMaterial(api, materialId, rev - 1);
    if (m.stage === 'done' || m.stage === undefined) return m;
    rev = m.rev + 1;
  }
  return getMaterial(api, materialId);
}

/**
 * Add a material as one of the project's references (参考) instead of splitting it into needs: S2's
 * route (S2, 2026-11-29): the material becomes committed with committed.reference; inbox.undo takes it back.
 */
/** 「还是当需求拆」 when a reference has no items: re-analyse forcing nature 'need'. */
export const retryAsNeeds = (api: ApiFn, materialId: string) => call<{ rev: number }>(api, 'inbox.retry', { materialId, as: 'need' });

export const addAsReference = (api: ApiFn, materialId: string, body: { projectId: string; needIds: string[]; purpose?: string; title?: string }) =>
  call<{ referenceId: string; projectId: string }>(api, 'inbox.addReference', { materialId, ...body });
