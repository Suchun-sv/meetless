/**
 * The inbox review's shapes, per S's inbox API (2026-11-28): the item and routing details A3's
 * `features/inbox/model/api.ts` leaves loose. Read through `reviewOf(material)`.
 */
export type IsoDate = string;

export interface InboxItem {
  id: string;
  type: 'need' | 'hyp' | 'rev';
  text: string;
  quote?: string | null;
  page?: number | null;
  due?: IsoDate | null;
  /** Per-item routing: null = the new project. */
  projectId?: string | null;
  /** The same thing as an existing need: offer 合并到. */
  duplicateOf?: string | null;
  conflict?: { needId: string; field: 'due'; old: IsoDate; new: IsoDate } | null;
  revNeedId?: string | null;
  /** The suggested project has no deadline on this item's date: committing with `createRound` makes one (S, 2026-11-28). */
  createsRound?: { due: IsoDate; title: string; /** Turn the 新建截止 switch on (2026-11-29: the project has no deadline to fall back to). */ default?: boolean } | null;
  /** The material's overall task this item belongs under (another item's id): 「挂在 x1 下」, which the user can turn off. */
  suggestedParent?: string | null;
  /** No date of its own: it goes under the deadline of this date (the overall task's, or the material's only date). */
  followsDue?: IsoDate | null;
  /** The material's overall task (the others suggest it as parent). */
  umbrella?: boolean;
}

export interface RoutingCandidate {
  projectId: string;
  reason: string;
  reasonBold?: string[];
  roundId?: string | null;
}

export interface NewProjectSuggestion {
  name: string;
  reason?: string;
  firstRound?: { title: string; due: IsoDate; quote?: string | null } | null;
  template?: string | null;
}

export interface Routing {
  candidates: RoutingCandidate[];
  newProject?: NewProjectSuggestion | null;
}

/** The fields of an inbox material the review reads. */
export interface ReviewMaterial {
  id: string;
  kind: string;
  title: string;
  source: string;
  /** When it came in (S: `addedAt`; `at` in A3's first draft). */
  addedAt?: string;
  at?: string;
  status: 'analyzing' | 'ready' | 'committed' | 'empty' | 'failed';
  /** Set while it sits in 最近删除 (status stays as it was); commit/addReference refuse it. */
  deletedAt?: string | null;
  pages?: number | null;
  summary?: string | null;
  due?: { date: IsoDate; quote: string } | null;
  items: InboxItem[];
  routing: Routing | null;
  projectIds?: string[];
  error?: { code: string; message: string } | null;
  stage?: string;
  /** Who analysed it; `fallbackReason` is set when the server fell back to DeepSeek. */
  analyzer?: 'claude-code' | 'deepseek' | string;
  fallbackReason?: string | null;
  /** The analyzer's verdict: a reference (参考) rather than needs; absent = needs. (`kind` stays the file kind.) */
  /** 'context' since the 参考 → 上下文 rename (S2 still sends 'reference' to older clients). */
  nature?: 'need' | 'reference' | 'context';
  reference?: { kind: 'doc' | 'link' | 'repo'; title: string; purpose: string | null; source?: string; suggestedNeeds: { needId: string; reason?: string }[] } | null;
  committed?: { batchId: string; at: string; projectIds: string[]; created: number; merged: number; changedDue: number; undoUntil: string; /** Added as a reference (参考) instead of needs. */ reference?: { referenceId: string; projectId: string } } | null;
}

/** A3's material, read as the review's shape (its item and routing types are loose on purpose). */
export function reviewOf(m: unknown): ReviewMaterial {
  return m as ReviewMaterial;
}

/** S's commit body. */
export interface CommitBody {
  items: {
    itemId: string;
    action: 'accept' | 'merge' | 'skip';
    target: { projectId: string } | { newProject: true };
    due?: IsoDate | null;
    mergeInto?: string;
    conflict?: 'keep' | 'apply';
    /** Make the item's `createsRound` deadline; otherwise it goes under the current one. */
    createRound?: boolean;
    /** The item it hangs under (its `suggestedParent`), or null when the user turned that off. */
    parent?: string | null;
    /** Attach to this existing deadline (picked in 选截止). */
    roundId?: string;
    /** The new deadline's title when the user edited it in 选截止. */
    roundTitle?: string;
  }[];
  newProject?: { name: string; firstRound: { title: string; due: IsoDate } | null; template: string | null };
}

export interface CommitResult {
  batchId: string;
  projectIds: string[];
  created: number;
  merged: number;
  changedDue: number;
  /** Existing needs revised by the material (S, 2026-11-28). */
  revised?: number;
  undoUntil: string;
  /** Deadlines the commit made, and new needs that ended up under none (S2, v3 257dfef). */
  createdRounds?: { roundId: string; projectId: string; title: string; due: IsoDate }[];
  undatedItems?: string[];
  /** Set when the material went in as a reference (参考) instead of needs. */
  reference?: { referenceId: string; title: string };
}

/** Materials made from a project's own pending items (`input:` / `proposal:`): their items stay in that project. */
export function fixedProject(m: ReviewMaterial): boolean {
  return m.id.startsWith('input:') || m.id.startsWith('proposal:');
}
