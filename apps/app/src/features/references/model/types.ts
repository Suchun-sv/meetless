import type { Id } from '@meetless/core';

/** S2's reference types (packages/api, routes references.*). */
import type { Reference as ApiReference, ReferenceAddReq, ReferenceKind } from '@meetless/api';

export type { ReferenceKind };

/** Fields references-v1 renders when the server sends them (S2 adds them piece by piece). */
export interface RepoExtra {
  branch?: string;
  commit?: { sha: string; subject: string; at: string };
  fetchedAt?: string;
  /** A fetch failed: the clone keeps its last version (「未能更新」). */
  staleSince?: string;
}
export type Reference = Omit<ApiReference, 'repo'> & {
  /** The permanent [n] within the project. */
  seq?: number;
  via?: 'inbox' | 'upload' | 'chat' | 'mcp';
  repo?: NonNullable<ApiReference['repo']> & RepoExtra;
};
export type DeletedReference = Reference & { deletedAt: string; purgeAt: string };
/** references.get: the reference plus a doc's extracted text, a repo's README summary and top-level tree. */
export type ReferenceDetail = Reference & { text?: string; note?: string; readme?: string; tree?: { name: string; dir: boolean }[] };
/** A repo under ~/github offered by the add sheet. */
export interface LocalRepo {
  path: string;
  name: string;
  branch?: string;
  lastCommitAt?: string;
}
export type AddReference = ReferenceAddReq;
export type LinkSite = NonNullable<Reference['link']>['site'];

export interface ReferenceList {
  references: Reference[];
  /** needId -> how many live references link it (「参考 N 份」). */
  byNeed: Record<Id, number>;
}

export interface UpdateReference {
  title?: string;
  purpose?: string | null;
  needIds?: Id[];
}

/** A refused call: the server's code and, for a 400, the field it names. */
export class ReferenceError extends Error {
  constructor(
    readonly code: string,
    readonly field?: string,
    /** The underlying message (a read failure's, an upload's), shown in brackets. */
    readonly detail?: string,
  ) {
    super(code);
  }
}
