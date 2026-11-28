import type {
  AgentReply,
  ArtifactKind,
  Id,
  InputKind,
  IsoDate,
  IsoTime,
  NeedContext,
  NeedKind,
  NeedStatus,
  Requester,
  Scene,
  SearchHit,
  Seq,
  WorkEffect,
} from '@meetless/core';
import type { McpToolName } from './mcp';

export interface UserInfo {
  id: Id;
  displayName: string;
  locale: string;
}

/** `me`'s response (contract §3 doesn't name it; the controller ruling does). */
export interface MeRes {
  user: UserInfo;
  devAuth: boolean;
  /** Whether free questions to the project agent go to a model (server-side key), and which. */
  ai: { enabled: boolean; provider: 'deepseek' | null };
}

export interface InviteInfo {
  id: Id;
  projectId: Id | null;
  roleId: Id | null;
  createdBy: Id | null;
  createdAt: IsoTime;
  usedBy: Id | null;
  usedAt: IsoTime | null;
  revokedAt: IsoTime | null;
}

export interface AgentTokenInfo {
  id: Id;
  label: string;
  createdAt: IsoTime;
  lastUsedAt: IsoTime | null;
  revokedAt: IsoTime | null;
}

export interface AgentCall {
  id: Id;
  at: IsoTime;
  tokenId: Id;
  client: string | null;
  tool: McpToolName;
  projectId: Id | null;
  needCode: string | null;
  ok: boolean;
  code: string | null;
}

export interface NeedSummary {
  projectId: Id;
  code: string;
  kind: NeedKind;
  title: string;
  status: NeedStatus;
  round: number | null;
  owner: string | null;
  version: number;
  link: string;
}

export interface ArtifactRead {
  artifact: {
    id: Id;
    projectId: Id;
    kind: ArtifactKind;
    title: string;
    where: string;
    url: string | null;
    needCodes: string[];
  };
  version: { id: Id; label: string; date: IsoDate; note: string; url: string | null; mediaType: string | null } | null;
  text: string[];
}

type OfficeConfigRes =
  | { available: true; documentServerUrl: string; config: Record<string, unknown> }
  | { available: false; reason: 'not_configured' | 'unsupported_kind' | 'no_file' | 'unavailable' };

/**
 * The HTTP route contract. Keyed by `ApiName`; each entry is the request shape
 * (path params are fields of `req`, see `requestParts` in routes.ts) and the response shape.
 */
export interface ApiSpec {
  me: { req: Record<string, never>; res: MeRes };
  'invites.create': { req: { projectId: Id; roleId: Id | null }; res: { code: string; invite: InviteInfo } };
  'invites.list': { req: { projectId: Id }; res: { invites: InviteInfo[] } };
  'invites.revoke': { req: { projectId: Id; inviteId: Id }; res: { revoked: true } };
  'invites.redeem': {
    req: { code: string; displayName: string; locale: string };
    res: { token: string; user: UserInfo; projectId: Id | null };
  };
  'tokens.create': { req: { label: string }; res: { token: string; info: AgentTokenInfo } };
  'tokens.list': { req: Record<string, never>; res: { tokens: AgentTokenInfo[] } };
  'tokens.revoke': { req: { tokenId: Id }; res: { revoked: true } };
  'agentCalls.list': { req: { limit?: number }; res: { calls: AgentCall[] } };
  'agentSetup.get': {
    req: Record<string, never>;
    res: { serverUrl: string; mcpUrl: string; claudeCommand: string; codexToml: string; guidePath: string };
  };
  /** Token-agnostic setup instructions (the Agents page's own text); `<TOKEN>` is a placeholder. */
  'agent.guide': { req: Record<string, never>; res: { markdown: string } };
  /** One question to the project agent, answered from the caller's own view (generated, or the rule answer as fallback). */
  /**
   * Content to add (需要：1. ... 2. ...) is imported as the input `in-<messageId>` (private with
   * `private: true`, the composer's 「仅自己」) and answered with intent `added`.
   */
  'agent.ask': { req: { projectId: Id | 'home'; question: string; threadId?: Id; messageId?: Id; private?: boolean }; res: { reply: AgentReply } };
  'inputs.import': {
    req: {
      projectId: Id;
      inputId: Id;
      title: string;
      kind: InputKind;
      blobHash: string | null;
      text: string | null;
      from: Requester | null;
      date: IsoDate;
      private: boolean;
      /** The scene when the text shows none (detected otherwise): the composer sends `agent`; default `doc`. */
      scene?: Scene;
    };
    res: { inputId: Id; seq: Seq; extracts: number };
  };
  'office.config': { req: { projectId: Id; artifactId: Id; versionId: Id }; res: OfficeConfigRes };
  'context.get': {
    req: { projectId: Id; code: string; locale?: 'zh-CN' | 'en' };
    res: NeedContext & { recordedFetch: boolean };
  };
  'projects.list': { req: Record<string, never>; res: { projects: { id: Id; name: string; sample: boolean }[] } };
  'needs.list': {
    req: { projectId: Id; kind?: NeedKind; status?: NeedStatus; round?: 'current' | number };
    res: { needs: NeedSummary[] };
  };
  search: {
    req: { q: string; projectId?: Id; limit?: number };
    res: { hits: (SearchHit & { needCode: string | null })[] };
  };
  'artifacts.read': { req: { projectId: Id; artifactId: Id; versionId?: Id }; res: ArtifactRead };
  'work.record': {
    req: { projectId: Id; code: string; text: string; why?: string | null; effect?: WorkEffect | null; date?: IsoDate };
    res: { workId: Id; seq: Seq };
  };
  'needs.propose': {
    req: {
      projectId: Id;
      kind: NeedKind;
      title: string;
      accept?: string;
      expect?: string;
      verify?: string;
      why?: string;
      parentCode?: string;
    };
    res: { proposalId: Id; seq: Seq };
  };
  'needs.verdict': {
    req: { projectId: Id; code: string; status: 'testing' | 'held' | 'refuted' | 'parked'; verdict: string };
    res: { seq: Seq };
  };
  /** Coordinator ruling: `session.revoke`. S implements it; the client's `signOut()` calls it. */
  'session.revoke': { req: Record<string, never>; res: { revoked: true } };
  // --- A project's Claude Code session (cc.*): members read, the owner (project creator) acts.
  'cc.status': { req: { projectId: Id }; res: CcStatus };
  'cc.history': { req: { projectId: Id; before?: string; limit?: number }; res: { items: CcItem[]; before: string | null } };
  /** Starts a turn: the first one mints the project's agent token, writes its folder and creates the session. */
  'cc.turn': { req: { projectId: Id; text: string }; res: { turnId: string; next: number } };
  /** Long-poll (up to 20 s) for a turn's events after `after`; without `turnId`, the latest turn. */
  'cc.events': { req: { projectId: Id; turnId?: string; after?: number }; res: { events: CcEvent[]; next: number; done: boolean } };
  'cc.cancel': { req: { projectId: Id }; res: { cancelled: boolean } };
  'cc.approve': { req: { projectId: Id; approvalId: string; allow: boolean }; res: { ok: true } };
  'cc.handoff': { req: { projectId: Id }; res: { commands: CcHandoffCommand[] } };
  /** The read-only code repo (a path on the server machine), kept server-side, not as an event. */
  'cc.repo': { req: { projectId: Id; repoPath: string | null }; res: { repoPath: string | null } };
  // --- The 「需求」 inbox: materials with no project yet, the caller's own (server-side rows, not events).
  'inbox.list': { req: Record<string, never>; res: { pending: InboxCard[]; recent: InboxCard[]; older: number; badge: number } };
  /** A file or image is uploaded first (`bridge.uploadBlob`); its hash comes here. */
  'inbox.add': { req: InboxAddReq; res: { id: string; rev: number; existing: boolean } };
  /** With `rev`, waits (up to 20 s) while the material is analysing and still at that revision. */
  'inbox.get': { req: { materialId: string; rev?: number }; res: InboxMaterial };
  'inbox.commit': { req: { materialId: string } & InboxCommitReq; res: InboxCommitRes };
  'inbox.undo': { req: { materialId: string }; res: { ok: true } };
  /** What `inbox.undo` (and 「撤销并删除」) would do now; writes nothing. */
  'inbox.undoPreview': { req: { materialId: string }; res: InboxUndoPreview };
  /** `as: 'need'`: analysed again as needs, never as a reference (「还是当需求拆」). */
  'inbox.retry': { req: { materialId: string; as?: 'need' }; res: { rev: number } };
  /** 「加为 X 项目的参考」: the material becomes a reference of the project; undone by inbox.undo (the reference goes to 最近删除). */
  'inbox.addReference': { req: { materialId: string; projectId: Id; needIds?: Id[]; purpose?: string | null; title?: string }; res: { referenceId: string; projectId: Id } };
  /**
   * Soft delete (to 最近删除, purged after 30 days). A committed material: `hide` (default; what went
   * into projects stays) or `undo` (the batch is undone first, within its undo window). An `input:` /
   * `proposal:` item (a project's pending extracts / an agent proposal) has no row: its pending
   * extracts are ignored / the proposal rejected, which cannot be restored here.
   */
  'inbox.remove': { req: { materialId: string; mode?: InboxRemoveMode }; res: { ok: true } };
  /** `inbox.remove` for each id; one failing does not stop the rest. */
  'inbox.removeMany': { req: { ids: string[]; mode?: InboxRemoveMode }; res: { removed: string[]; failed: { id: string; code: string }[] } };
  /** 清空已处理: every committed or empty material, in `hide` mode. */
  'inbox.clearProcessed': { req: Record<string, never>; res: { removed: number } };
  /** 最近删除, newest first. */
  'inbox.trash': { req: Record<string, never>; res: { items: InboxTrashCard[] } };
  /** Back to the list (an `undo`-mode material comes back pending, as the undo left it). */
  'inbox.restore': { req: { materialId: string }; res: { ok: true } };
  /** Deletes a material in 最近删除 for good. */
  'inbox.purge': { req: { materialId: string }; res: { ok: true } };
  /** The user picked another project (or a new one) for some or all items: re-checked, not re-extracted. */
  'inbox.reroute': { req: { materialId: string; projectId?: Id; newProject?: { name?: string }; itemIds?: string[] }; res: { rev: number } };
  // --- Deleting needs: `need.status_set` with `deleted`, which installed clients read as 不做 / 搁置.
  /** With `cascade`, also its hypotheses and sub-needs (those the caller can see); otherwise they move up to its parent. */
  'need.delete': { req: { projectId: Id; needId: Id; cascade?: boolean }; res: { deleted: Id[] } };
  /** Within 30 days of the delete. Restoring a cascade root brings back what went with it. */
  'need.restore': { req: { projectId: Id; needId: Id }; res: { restored: Id[] } };
  /**
   * 新需求 from the UI: every need gets a deadline. `roundId`, else `due` (under that day's open deadline,
   * else a new one titled `roundTitle`), else its parent's deadline; none of these: 422 NEEDS_DUE.
   * (`need.created` through /v1/commands still takes no round, for installed clients.)
   */
  'need.create': { req: NeedCreateReq; res: { needId: Id; roundId: Id; createdRound: { roundId: Id; title: string; due: IsoDate } | null } };
  /** The project's 最近删除: needs deleted in the last 30 days (not those deleted with a root, which are listed under it). */
  'needs.deleted': { req: { projectId: Id }; res: { needs: DeletedNeedCard[] } };
  // --- 「参考」: each project's reference library (server rows, not events), readable by its members.
  'references.list': { req: { projectId: Id; needId?: Id }; res: { references: Reference[]; byNeed: Record<Id, number> } };
  /** With a document's extracted text (clipped). */
  'references.get': { req: { projectId: Id; referenceId: string }; res: ReferenceDetail };
  'references.add': { req: { projectId: Id } & ReferenceAddReq; res: Reference };
  'references.update': { req: { projectId: Id; referenceId: string; title?: string; purpose?: string | null; needIds?: Id[] }; res: Reference };
  /** Soft: to 最近删除 for 30 days. */
  'references.remove': { req: { projectId: Id; referenceId: string }; res: { ok: true } };
  'references.restore': { req: { projectId: Id; referenceId: string }; res: Reference };
  'references.deleted': { req: { projectId: Id }; res: { references: DeletedReference[] } };
  /** For good (a repo this server cloned is deleted too). */
  'references.purge': { req: { projectId: Id; referenceId: string }; res: { ok: true } };
  /** The git repos under ~/github on the server (R4's picker); only for accounts that run Claude Code sessions. */
  /** MCP add_reference: a link, a repo (GitHub URL or ~/github path) or a text document, with linked need codes. */
  'references.agentAdd': { req: { projectId: Id; kind: ReferenceKind; title?: string; purpose?: string; url?: string; path?: string; text?: string; fileName?: string; needCodes?: string[] }; res: Reference };
  'references.repos': { req: Record<string, never>; res: { repos: { path: string; name: string; branch: string | null; lastCommitAt: IsoTime | null }[] } };
  'inbox.settings': { req: Record<string, never>; res: InboxSettings };
  'inbox.setSettings': { req: { analyzer: InboxAnalyzer }; res: InboxSettings };
}

export type InboxRemoveMode = 'hide' | 'undo';

export type ReferenceKind = 'doc' | 'link' | 'repo';

export interface Reference {
  id: string;
  projectId: Id;
  /** Its number in the project, 「见 [n]」: given on add, never reused (a removed one leaves a gap, a restored one keeps it). */
  seq: number;
  kind: ReferenceKind;
  title: string;
  /** One line: what it is for. */
  purpose: string | null;
  /** The purpose was prefilled by the AI. */
  purposeAuto?: boolean;
  /** How it came in: the 参考 page, the 需求 inbox, the project chat, an agent over MCP. */
  via?: 'upload' | 'inbox' | 'chat' | 'mcp';
  /** Linked needs (deleted ones drop out). */
  needIds: Id[];
  addedBy: Id;
  addedAt: IsoTime;
  updatedAt: IsoTime;
  /** Opens at GET /v1/blobs/:blobHash. */
  doc?: { blobHash: string; fileName: string; mediaType: string; size: number; pages?: number };
  link?: { url: string; site: 'web' | 'notion' | 'overleaf' | 'github' };
  /** `path` is on the server: a shallow clone (github) or a directory inside ~/github (local). Read-only for agents. */
  repo?: {
    source: 'github' | 'local';
    url: string | null;
    path: string;
    name: string;
    state: 'cloning' | 'ready' | 'failed';
    error?: string;
    /** The checked-out branch and its latest commit. A GitHub clone follows the remote's default branch. */
    branch?: string;
    commit?: { sha: string; subject: string; at: IsoTime };
    /** Last fetch of a GitHub clone (on open, a Claude Code turn, every 10 minutes at most). */
    fetchedAt?: IsoTime;
    /** Fetching has failed since then: the clone keeps its last version. */
    staleSince?: IsoTime;
  };
  deletedAt?: IsoTime;
}

/** references.get extras: a document's text; a repo's README (first 40 lines) and its top two levels of files (`name` is the path). */
export interface ReferenceDetail extends Reference {
  text?: string;
  readme?: string;
  tree?: { name: string; dir: boolean; note?: string }[];
}

export type DeletedReference = Reference & { deletedAt: IsoTime; purgeAt: IsoTime };

/**
 * doc: `blobHash` (uploaded first) + `fileName` (md, txt, pdf, docx) + `mediaType`; link: `url` (http/https);
 * repo: `url` (https://github.com/owner/name, cloned) or `path` (a directory inside ~/github on the server).
 */
export interface ReferenceAddReq {
  kind: ReferenceKind;
  title?: string;
  purpose?: string;
  needIds?: Id[];
  blobHash?: string;
  fileName?: string;
  mediaType?: string;
  url?: string;
  path?: string;
}

export interface NeedCreateReq {
  projectId: Id;
  /** Client-made id (idempotent retries); absent: the server makes one. */
  needId?: Id;
  kind: NeedKind;
  title: string;
  roundId?: Id | null;
  due?: IsoDate;
  roundTitle?: string;
  parentId?: Id | null;
  ownerId?: Id | null;
  requester?: Requester | null;
  accept?: string | null;
  expect?: string | null;
  verify?: string | null;
  private?: boolean;
  /** Default: { src: 'doc', date: today, quote: title, ref: '新需求' }. */
  source?: { src: string; date: IsoDate; quote: string; ref: string };
}

export interface InboxUndoPreview {
  /** False: past `undoUntil`, or (`addedBy`) a project with other members and the caller did not bring it in. */
  allowed: boolean;
  reason?: 'undoUntil' | 'addedBy';
  undoUntil: IsoTime;
  projectIds: Id[];
  /**
   * `delete`: a need or hypothesis the commit created (deleted, restorable from the project's 最近删除);
   * `restore`: a need the commit revised gets its earlier text back; `revert-due`: a need whose deadline
   * the commit changed goes back (`from` now, `to` after); `unmerge`: the sentence merged into a need leaves it.
   * Needs already deleted by hand are left out.
   */
  items: { itemId: string | null; needId: Id; projectId: Id; code: string; title: string; kind: NeedKind; action: 'delete' | 'restore' | 'revert-due' | 'unmerge'; from?: IsoDate | null; to?: IsoDate | null }[];
  /** Deadlines the commit made: removed unless something else went under them since. */
  deadlines: { roundId: Id; projectId: Id; title: string; due: IsoDate }[];
  /** The project the commit made: archived unless something else went into it since. */
  newProject: Id | null;
  /** A material added as a reference: undo moves it to the project's 最近删除. */
  reference?: { referenceId: string; title: string };
  /** Changes since the commit to the needs undo deletes or rewrites (not merge targets), oldest first. */
  changedSince: { needId: Id; code: string; title: string; what: 'status' | 'title' | 'round' | 'owner' | 'parent' | 'text' | 'work' | 'child'; status?: NeedStatus; by: Id; byName: string; byMe: boolean; at: IsoTime }[];
}

export interface InboxTrashCard extends InboxCard {
  deletedAt: IsoTime;
  /** `pending`: it was not committed; `hide` / `undo`: how a committed one was removed. */
  mode: 'pending' | InboxRemoveMode;
  purgeAt: IsoTime;
}

export interface DeletedNeedCard {
  id: Id;
  code: string;
  kind: NeedKind;
  title: string;
  /** The status it had, and gets back on restore. */
  status: NeedStatus;
  parentId: Id | null;
  deletedAt: IsoTime;
  deletedBy: Id;
  cascade: boolean;
  /** Deleted together with it (cascade). */
  with: { id: Id; code: string; kind: NeedKind; title: string }[];
  restoreUntil: IsoTime;
}

export type InboxAnalyzer = 'claude-code' | 'deepseek';

export interface InboxSettings {
  analyzer: InboxAnalyzer;
  /** False for users outside MEETLESS_CC_USERS or a server without Claude Code: DeepSeek always. */
  claudeCodeAvailable: boolean;
}

/** One tool call Claude Code made while analysing (B2's grey lines). */
export interface InboxStep {
  id: string;
  tool: string;
  summary: string;
  stage: 'reading' | 'extracting' | 'routing' | 'checking';
  ok: boolean | null;
  at: IsoTime;
}

export type InboxKind = 'text' | 'pdf' | 'docx' | 'image' | 'mail' | 'chat' | 'proposal';
export type InboxStatus = 'analyzing' | 'ready' | 'committed' | 'empty' | 'failed';
export type InboxStage = 'reading' | 'extracting' | 'routing' | 'checking' | 'done';
export type InboxSource = 'paste' | 'file' | 'camera' | 'album' | 'drop' | 'share' | 'agent' | 'project';

export interface InboxAddReq {
  source: InboxSource;
  text?: string;
  blobHash?: string;
  mediaType?: string;
  fileName?: string;
  /** Text the device already recognised in the image (iOS Vision); the server OCRs when absent. */
  ocrText?: string;
}

export interface InboxItem {
  id: string;
  type: 'need' | 'hyp' | 'rev';
  text: string;
  due: IsoDate | null;
  /** The sentence it came from, and where (「第 2 页」). */
  quote: string | null;
  page: number | null;
  /** The suggested project; null = the suggested new project. */
  projectId: Id | null;
  /** A committed material: the need this item created, merged into, revised or moved. */
  needId?: Id;
  /** The same thing as this existing need: 合并到. */
  duplicateOf?: Id;
  /** Contradicts an existing need (its deadline). */
  conflict?: { needId: Id; field: 'due'; old: IsoDate | null; new: IsoDate };
  /** The existing need a revision changes. */
  revNeedId?: Id;
  /**
   * Its due date (own, or `followsDue`) has no deadline in the suggested project: accepting makes this one
   * (「新建截止」), shared by every item on that date. `default: true`: made unless the commit says `createRound: false`.
   */
  createsRound?: { due: IsoDate; title: string; default?: boolean };
  /** The overall task of the material (Claude Code says so, or the rules: 整体/总体/交付, or the one dated item among undated steps). */
  umbrella?: boolean;
  /** No date of its own: goes under the deadline of this date (the overall task's, or the material's only date) unless the commit gives `due`. */
  followsDue?: IsoDate;
  /** The item it is a step of (the overall task, or the item a hypothesis is about): set as its parent unless the commit gives `parent: null`. */
  suggestedParent?: string;
}

export interface InboxRouting {
  /** [0] is the suggestion; the rest are 也可能是. Empty with `newProject` = suggest a new project. */
  candidates: { projectId: Id; reason: string; reasonBold?: string[]; roundId?: Id }[];
  newProject?: { name: string; reason: string; firstRound: { title: string; due: IsoDate | null; quote: string | null } | null; template: 'activity' | 'paper' | 'course' | null };
}

export interface InboxCommitSummary {
  batchId: string;
  projectIds: Id[];
  created: number;
  merged: number;
  changedDue: number;
  /** Existing needs revised by the material. */
  revised: number;
  /** Deadlines the commit made. */
  createdRounds?: { roundId: Id; projectId: Id; title: string; due: IsoDate }[];
  /** Items whose new need ended up under no deadline. */
  undatedItems?: string[];
  /** Added as a reference instead (inbox.addReference). */
  reference?: { referenceId: string; projectId: Id };
  undoUntil: IsoTime;
}

export interface InboxMaterial {
  id: string;
  rev: number;
  kind: InboxKind;
  title: string;
  source: InboxSource;
  addedAt: IsoTime;
  status: InboxStatus;
  stage: InboxStage;
  /** Pages read so far; null = no pages (pasted text, chat): an indeterminate bar. */
  progress: { page: number; pages: number } | null;
  pages?: number;
  size?: number;
  mediaType?: string;
  summary: string | null;
  due?: { date: IsoDate; quote: string | null };
  items: InboxItem[];
  routing: InboxRouting | null;
  error?: { code: 'NO_TEXT' | 'TOO_LARGE' | 'UNREADABLE' | 'OCR_FAILED' | 'AI_FAILED' | 'TIMEOUT'; message: string };
  committed?: (InboxCommitSummary & { at: IsoTime }) | null;
  /** Set while it is in 最近删除. */
  deletedAt?: IsoTime;
  /** The analyzer's call: things to do, or material to consult (absent = need). */
  nature?: 'need' | 'reference';
  /** For a reference: what it would be added as, in the suggested project (routing.candidates[0]); the other candidates are 「也可以加到」. */
  reference?: { kind: ReferenceKind; title: string; purpose: string | null; source?: string; suggestedNeeds: { needId: Id; reason?: string }[] };
  /** Who analysed it; `fallbackReason` when Claude Code was tried and DeepSeek finished (「这次用 DeepSeek 分析」). */
  analyzer?: InboxAnalyzer;
  fallbackReason?: string;
  steps?: InboxStep[];
  /** A display line for the step running now. */
  stageText?: string;
}

export interface InboxCard {
  id: string;
  kind: InboxKind;
  title: string;
  source: InboxSource;
  addedAt: IsoTime;
  status: InboxStatus;
  stage?: InboxStage;
  progress?: { page: number; pages: number } | null;
  counts: { items: number; projects: number; duplicates: number; conflicts: number };
  projectIds: Id[];
  committed?: { projectIds: Id[]; count: number; reference?: { referenceId: string; projectId: Id } };
  nature?: 'need' | 'reference';
  error?: { code: string; message: string };
  /** The top AI-suggested projects, with one line each. */
  suggestions?: { projectId: Id; reason: string }[];
}

export interface InboxCommitReq {
  items: {
    itemId: string;
    action: 'accept' | 'merge' | 'skip';
    target: { projectId: Id } | { newProject: true };
    due?: IsoDate | null;
    mergeInto?: Id;
    /** A due conflict: keep the existing need's deadline, or apply the new one. */
    conflict?: 'keep' | 'apply';
    /** Make the new deadline `createsRound` names; absent = its `default` (true), so one-tap accept-all makes it. */
    createRound?: boolean;
    /** Parent: another item's id or an existing need's id; null = none; absent = `suggestedParent`. */
    parent?: string | null;
    /** Under this existing deadline of the target project (wins over `due`). */
    roundId?: Id;
    /** Title of the deadline `due` makes (default: `createsRound.title`). */
    roundTitle?: string;
  }[];
  newProject?: { name: string; firstRound: { title: string; due: IsoDate | null } | null; template: 'activity' | 'paper' | 'course' | null };
}

export type InboxCommitRes = InboxCommitSummary;

export type CcState = 'idle' | 'running_here' | 'in_use_elsewhere';

export interface CcStatus {
  /** False when this server runs no Claude Code sessions (MEETLESS_CC_HOME unset). */
  available: boolean;
  state: CcState;
  detail?: string;
  /** The caller is the project's owner (its creator): only they talk to the session. */
  owner: boolean;
  /** Null until the first turn. */
  session: { id: string; name: string } | null;
  repoPath: string | null;
  /** The turn running here, to reattach `cc.events` after a reload. */
  turn: { id: string; startedAt: IsoTime } | null;
}

export type CcItem =
  | { kind: 'user'; id: string; text: string; at: IsoTime }
  | { kind: 'assistant'; id: string; text: string; at: IsoTime }
  | { kind: 'tool'; id: string; name: string; summary: string; ok: boolean | null; at: IsoTime }
  | { kind: 'result'; id: string; costUsd?: number; at: IsoTime };

export type CcEvent = { seq: number } & (
  | { type: 'session'; sessionId: string }
  | { type: 'user'; id: string; text: string }
  /** Assistant text; the same `id` continues the same message. */
  | { type: 'text'; id: string; delta: string }
  | { type: 'tool'; id: string; name: string; summary: string }
  | { type: 'tool_result'; id: string; ok: boolean }
  | { type: 'permission'; approvalId: string; tool: string; input: string; expiresAt: IsoTime }
  | { type: 'permission_done'; approvalId: string; behavior: 'allow' | 'deny' }
  | { type: 'result'; costUsd?: number; durationMs?: number }
  | { type: 'error'; code: string; message: string }
);

export interface CcHandoffCommand {
  kind: 'terminal' | 'remote' | 'desktop';
  command: string;
  note: string;
}

export type ApiName = keyof ApiSpec;
export type ApiRequest<K extends ApiName> = ApiSpec[K]['req'];
export type ApiResponse<K extends ApiName> = ApiSpec[K]['res'];
