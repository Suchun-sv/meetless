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
  /** Its deadline's title and due date (a period: span true). */
  roundTitle?: string | null;
  deadline?: IsoDate | null;
  span?: boolean;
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
  'projects.list': { req: Record<string, never>; res: { projects: { id: Id; name: string; sample: boolean; archived?: boolean; deadline?: { title: string; due: IsoDate } | null }[] } };
  /** The brief [0] for agents (the same shape as context.brief). */
  'context.agentBrief': { req: { projectId: Id }; res: ContextBrief };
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
  // --- 上下文: the same library under its new name (references.* stay as aliases).
  'context.list': { req: { projectId: Id; needId?: Id }; res: { references: Reference[]; byNeed: Record<Id, number> } };
  'context.item': { req: { projectId: Id; referenceId: string }; res: ReferenceDetail };
  'context.add': { req: { projectId: Id } & ReferenceAddReq; res: Reference };
  'context.update': { req: { projectId: Id; referenceId: string; title?: string; purpose?: string | null; needIds?: Id[] }; res: Reference };
  'context.remove': { req: { projectId: Id; referenceId: string }; res: { ok: true } };
  'context.restore': { req: { projectId: Id; referenceId: string }; res: Reference };
  'context.deleted': { req: { projectId: Id }; res: { references: DeletedReference[] } };
  'context.purge': { req: { projectId: Id; referenceId: string }; res: { ok: true } };
  'context.repos': { req: Record<string, never>; res: { repos: { path: string; name: string; branch: string | null; lastCommitAt: IsoTime | null }[] } };
  'inbox.addContext': { req: { materialId: string; projectId: Id; needIds?: Id[]; purpose?: string | null; title?: string }; res: { referenceId: string; projectId: Id } };
  // --- MCP context tools (agent tokens; a project-scoped token reaches its own project only).
  /** Writes the item's text (`part: 'text'`, editable kinds only) or its 整理版 (`note`): the whole `text`, or `replace` one exact passage. Stored as a version. */
  'context.editText': { req: { projectId: Id; referenceId: string; part: 'text' | 'note'; text?: string; replace?: { old: string; new: string }; why?: string }; res: { reference: Reference; version: ContextVersionInfo } };
  /** Newest first. `by`: me, agent (any agent or Claude Code) or all. */
  'context.versions': { req: { projectId: Id; referenceId: string; by?: 'me' | 'agent' | 'all' }; res: { versions: ContextVersionInfo[] } };
  /** One version with its text after it and the diff to the previous one (`lines`, and unified `diff`). */
  'context.version': { req: { projectId: Id; versionId: string }; res: ContextVersionInfo & { after: string | null; diff: string | null; lines: ContextDiffLine[] } };
  /** Between two versions of the item (by v; default: the newest and the one before), grouped by heading, with changed character ranges. */
  'context.diff': { req: { projectId: Id; referenceId: string; from?: number; to?: number }; res: ContextDiff };
  /** `mode: 'to'` (default): back to that version. `undo`: take that change back (to the version before it). Always a new version. */
  'context.revert': { req: { projectId: Id; versionId?: string; referenceId?: string; v?: number; mode?: 'to' | 'undo' }; res: { reference: Reference; version: ContextVersionInfo; versionId: string } };
  /** The 上下文简报 [0], four sections. */
  'context.brief': { req: { projectId: Id }; res: ContextBrief };
  /** One section's text (a new version of [0]; [0] is made on its first write). */
  'context.briefUpdate': { req: { projectId: Id; key: BriefKey; text: string; why?: string }; res: ContextBrief };
  /** The reading page was opened: clears 「Agent 刚改过」 for this user. */
  'context.markSeen': { req: { projectId: Id; referenceId: string }; res: { ok: true } };
  /** Who changed which [n] when, newest first (脉络's 「Agent 修改了上下文 [n]」). `before` pages back. */
  'context.activity': { req: { projectId: Id; before?: IsoTime; limit?: number }; res: { items: ContextVersionInfo[] } };
  'context.agentUpdate': { req: { projectId: Id; n: number; title?: string; purpose?: string; needCodes?: string[]; why?: string }; res: Reference };
  'context.agentEdit': { req: { projectId: Id; n: number; part: 'text' | 'note'; text?: string; replace?: { old: string; new: string }; why?: string }; res: { n: number; part: 'text' | 'note'; versionId: string; chars: number } };
  'context.agentRemove': { req: { projectId: Id; n: number }; res: { ok: true } };
  'context.agentAdd': { req: ApiSpec['references.agentAdd']['req']; res: Reference };
  'context.agentList': { req: { projectId: Id }; res: { items: ContextListItem[] } };
  'context.agentRead': { req: { projectId: Id; n: number; part?: 'text' | 'note'; offset?: number; limit?: number }; res: ContextRead };
  'context.agentSearch': { req: { q: string; projectId?: Id; limit?: number }; res: { hits: ContextHit[] } };
  'inbox.settings': { req: Record<string, never>; res: InboxSettings };
  'inbox.setSettings': { req: { analyzer: InboxAnalyzer }; res: InboxSettings };
  /** 工作台: the caller's own links for a project (Paseo, code, any page), private to them. */
  'workbench.get': { req: { projectId: Id }; res: Workbench };
  /** Replaces the caller's own (unmanaged) links; managed ones are kept. */
  'workbench.set': { req: { projectId: Id; links: WorkLinkInput[] }; res: Workbench };
  /** The Paseo plugin (an agent token): replaces the managed links it keeps for the project. */
  'workbench.agentSync': { req: { projectId: Id; links: WorkLinkInput[] }; res: Workbench };
  /** Saves the project's workspace layout (panes and which tabs sit in each); the caller's own. */
  'workbench.setLayout': { req: { projectId: Id; layout: WorkLayout }; res: Workbench };
  /** Paseo workspaces bound to the project's needs, with what the plugin last saw of them. */
  'paseo.get': { req: { projectId: Id }; res: PaseoView };
  /** Binds (on) or unbinds an existing Paseo workspace to a need. */
  'paseo.bind': { req: { projectId: Id; needId: Id; workspaceId: string; on: boolean }; res: PaseoView };
  /** Asks the plugin to create a workspace for the need (and start an agent on it); bound once made. */
  'paseo.create': { req: { projectId: Id; needId: Id; title: string; cwd?: string; worktree?: boolean; startAgent?: boolean }; res: PaseoView };
  /** Per project: sessions waiting on the user and running, over its linked and bound workspaces; last activity. */
  'paseo.overview': { req: Record<string, never>; res: { byProject: Record<Id, { waiting: number; running: number; lastAt: IsoTime | null }> } };
  /** 「在工作区打开」: a signed link (30 days, re-checked on use) to a file the caller can read. */
  'files.open': { req: { hash: string; name?: string }; res: { url: string } };
  /** ⌘L 切换器: the caller's groups, recent projects and creation defaults (private to them). */
  'nav.get': { req: Record<string, never>; res: NavPrefs };
  /** Replaces the given parts of the caller's NavPrefs. */
  'nav.set': { req: Partial<NavPrefs>; res: NavPrefs };
  /** A new project's own Paseo workspace (template): folder `cwd` is made if missing, then linked to the project. */
  'paseo.createProject': { req: { projectId: Id; title: string; cwd: string; startAgent?: boolean }; res: PaseoView };
  /** Drops a failed create request from the list. */
  'paseo.dismiss': { req: { projectId: Id; requestId: string }; res: PaseoView };
  /** The Paseo plugin: what the daemon has now. Answers with the bound workspaces per project. */
  'paseo.agentSnapshot': { req: PaseoSnapshot; res: { binds: Record<Id, string[]> } };
  /** The Paseo plugin: create requests not yet done. */
  'paseo.agentRequests': { req: Record<string, never>; res: { items: PaseoRequest[] } };
  /** The Paseo plugin: a create request is done (workspaceId) or failed (error). */
  'paseo.agentDone': { req: { requestId: string; workspaceId?: string; error?: string }; res: { ok: true } };
}

/** 工作台 tabs: `paseo` a Paseo workspace, `code` a code-server folder, `web` any page. */
export type WorkLinkKind = 'paseo' | 'code' | 'web';
export interface WorkLinkInput {
  kind: WorkLinkKind;
  label: string;
  url: string;
}
export interface WorkLink extends WorkLinkInput {
  id: string;
  /** Kept by the Paseo plugin (replaced on each sync, not editable). */
  managed: boolean;
}
/** One workspace pane (Gleeok's column): its tabs by link id, the shown one, its share of the width. */
export interface WorkPane {
  id: string;
  name: string;
  tabs: string[];
  active: string | null;
  flex: number;
}
export interface WorkLayout {
  panes: WorkPane[];
  /** How many of the panes show (1–3); the rest keep their tabs. */
  visible?: number;
  /** Managed tabs the user closed: not put back by the next sync (reopened from 新标签页). */
  closed?: string[];
}
export interface Workbench {
  links: WorkLink[];
  managedAt: IsoTime | null;
  layout: WorkLayout | null;
}

/** One personal project group (⌘L 切换器 and the sidebar): its name and projects, in order. */
export interface NavGroup {
  id: string;
  name: string;
  projectIds: Id[];
}
export interface NavPrefs {
  groups: NavGroup[];
  /** Group ids shown folded. */
  collapsed: string[];
  /** Most recently entered first: project id and when. */
  recent: { projectId: Id; at: IsoTime }[];
  /** The template last used for a new project. */
  lastTemplate: string | null;
  /** New need defaults per project: open a workspace, its worktree, start an agent, attach to the deadline. */
  needDefaults: Record<Id, { workspace: boolean; worktree: boolean; agent: boolean; deadline: boolean }>;
  /** New projects (设置 › 新建项目): also create a Paseo project in `root`/<name>, and start an agent there. */
  newProject?: { paseo: boolean; root: string; agent: boolean };
}

/** One Paseo agent (session) as the plugin last saw it. */
export interface PaseoAgentInfo {
  id: string;
  title: string | null;
  status: 'initializing' | 'idle' | 'running' | 'error' | 'closed';
  /** Waiting on the user (finished, error or a permission). */
  attention: boolean;
  updatedAt: IsoTime | null;
}
export interface PaseoWorkspaceInfo {
  id: string;
  title: string;
  cwd: string;
  /** Paseo's project (the repo's folder name). */
  project: string;
  agents: PaseoAgentInfo[];
}
export interface PaseoSnapshot {
  serverId: string;
  webBase: string;
  workspaces: PaseoWorkspaceInfo[];
  /** Workspaces the plugin links to each Meetless project (its folder mapping). */
  homes: Record<Id, string[]>;
}
export interface PaseoRequest {
  id: string;
  projectId: Id;
  /** Empty for a project's own workspace (paseo.createProject). */
  needId: Id;
  needCode: string;
  needTitle: string;
  title: string;
  cwd: string | null;
  worktree: boolean;
  startAgent: boolean;
  /** Make the folder first (a new project's ~/projects/<name>). */
  mkdir?: boolean;
  /** The need's meetless:// link, for the agent's first prompt. */
  link: string;
  at: IsoTime;
  error?: string | null;
}
export interface PaseoView {
  serverId: string | null;
  webBase: string | null;
  /** When the plugin last reported; null = never. */
  at: IsoTime | null;
  workspaces: PaseoWorkspaceInfo[];
  /** Workspace ids linked to this project in Paseo (listed first when binding). */
  home: string[];
  /** needId → bound workspace ids. */
  binds: Record<Id, string[]>;
  /** This project's create requests still pending or failed. */
  requests: PaseoRequest[];
}

export type InboxRemoveMode = 'hide' | 'undo';

export type ReferenceKind = 'doc' | 'link' | 'repo';
/** What MCP context tools report: `brief` is the project's 上下文简报 (number 0). */
export type ContextKind = ReferenceKind | 'brief';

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
  /** The project's 上下文简报 (seq 0, kind doc, at most one): read and written over MCP; not in references.list. */
  brief?: true;
  /** It has a 整理版 (a markdown version people and agents maintain; the original never changes). */
  hasNote?: boolean;
  /** Its text itself can be edited (md, txt, a link's note, the brief); PDF, docx and repos only through the 整理版. */
  textEditable?: boolean;
  /** When the 整理版 last changed. */
  noteUpdatedAt?: IsoTime;
  /** An agent changed it in the last 24 h and this user has not opened it since (「Agent 刚改过」). */
  agentChangedUnseen?: boolean;
  /** The list badge: agentEdited (as above) wins over digestUpdated (the 整理版 changed since this user last opened it). */
  badge?: { kind: 'agentEdited' | 'digestUpdated'; at: IsoTime; by?: ContextActor };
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
  /** The 整理版 (markdown). */
  note?: string;
  /** Reading aids (generated; points and anchors need the model, blocks and toc do not). */
  digest?: ContextDigest;
  readme?: string;
  tree?: { name: string; dir: boolean; note?: string }[];
}

export type DeletedReference = Reference & { deletedAt: IsoTime; purgeAt: IsoTime };

/** Who wrote: a person, Claude Code (a project session or the user's own), or another agent. */
export interface ContextActor {
  kind: 'agent' | 'cc' | 'user';
  id?: Id;
  name: string;
  /** The agent's client name (MCP), e.g. claude-code. */
  client?: string;
}

export interface ContextVersionInfo {
  id: string;
  /** Its number among the item's versions, 1 = first (the newest has the highest). */
  v: number;
  /** The previous version of the same part, if any. */
  prevVersionId: string | null;
  versionId: string;
  actor: ContextActor;
  /** One line, e.g. 「整理版 +3 −1 行」 or 「用途改为 …」. */
  summary: string;
  /** Why, as the writer said (MCP `why`, optional). */
  why?: string;
  plus: number;
  minus: number;
  referenceId: string;
  n: number;
  title: string;
  at: IsoTime;
  userId: Id;
  byName: string;
  /** The agent's name (MCP client) when an agent wrote it; null for a person. */
  agent: string | null;
  part: 'text' | 'note' | 'meta';
  action: 'add' | 'edit' | 'update' | 'remove' | 'restore' | 'revert';
  /** Lines added and removed (text and 整理版 writes). */
  added: number;
  removed: number;
  /** Detail changes: the fields before and after. */
  meta?: { before?: Record<string, unknown>; after?: Record<string, unknown>; from?: string };
}

export interface ContextDigest {
  /** Bumped each time it is generated again. */
  v: number;
  by: ContextActor;
  at: IsoTime;
  model: string | null;
  /** Of the 整理版 when there is one, else of the text. */
  of: 'text' | 'note';
  /** 3 to 5 key points; anchor is a block id, offset a character offset into that text. */
  points: { text: string; needIds?: Id[]; needId?: Id; anchor?: string; offset?: number }[];
  toc: { title: string; level: number; anchor: string; offset: number }[];
  /** Paragraphs, headings and quotes with their offsets; needIds where a passage bears on a need. */
  blocks: { id: string; kind: 'h' | 'p' | 'quote'; level?: number; text: string; offset: number; needIds?: Id[] }[];
  /** Passage → needs, as character ranges. */
  anchors: { blockId: string; offset: number; length: number; needIds: Id[] }[];
}

export type BriefKey = 'background' | 'constraints' | 'decisions' | 'status';

/** The project's 上下文简报 [0]. `v` 0 and empty texts while it was never written. */
export interface ContextBrief {
  referenceId: string | null;
  v: number;
  by: ContextActor | null;
  at: IsoTime | null;
  sections: { key: BriefKey; title: string; text: string; by: ContextActor | null; at: IsoTime | null; refs: number[]; needIds: Id[] }[];
}

export interface ContextDiffLine {
  op: ' ' | '+' | '-';
  text: string;
  /** Changed character ranges [start, end) inside a + or - line. */
  marks?: [number, number][];
}

export interface ContextDiff {
  from: number;
  to: number;
  actor: ContextActor;
  at: IsoTime;
  why?: string;
  plus: number;
  minus: number;
  part: 'text' | 'note' | 'meta';
  sections: { title: string; lines: ContextDiffLine[] }[];
}

export interface ContextListItem {
  n: number;
  title: string;
  kind: ContextKind;
  purpose: string | null;
  needs: string[];
  updatedAt: IsoTime;
  hasNote: boolean;
  /** A document's text length in characters (what read_context pages through). */
  chars: number;
}

export interface ContextRead {
  n: number;
  title: string;
  kind: ContextKind;
  /** `text`: the item itself (a document's text, extracted for PDF and docx; a link's URL and note; a repo's README and files). `note`: its 整理版. */
  part: 'text' | 'note';
  text: string;
  offset: number;
  total: number;
  /** Where the next page starts; absent at the end. */
  next?: number;
}

export interface ContextHit {
  projectId: Id;
  n: number;
  title: string;
  part: 'title' | 'purpose' | 'text' | 'note';
  offset: number;
  snippet: string;
}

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
  /** The analyzer's call: things to do, or material to consult (上下文; 'reference' is its earlier name, never sent now). Absent = need. */
  nature?: 'need' | 'context' | 'reference';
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
  nature?: 'need' | 'context' | 'reference';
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
