import type { ApiName, InboxAddReq, InboxRemoveMode } from '@meetless/api';
import { ApiError, type ApiDeps, type Handler } from './frame';
import { optInt, reqString } from './fields';

/** The 「需求」 inbox (src/inbox/manager.ts): every route acts on the caller's own materials only. */
const inbox = (deps: ApiDeps) => {
  if (!deps.inbox) throw new ApiError('NOT_AVAILABLE');
  return deps.inbox;
};

const mode = (v: unknown): InboxRemoveMode => {
  if (v === undefined || v === null || v === 'hide') return 'hide';
  if (v === 'undo') return 'undo';
  throw new ApiError('BAD_REQUEST', { field: 'mode' });
};

export const INBOX_HANDLERS: Partial<{ [K in ApiName]: Handler<K> }> = {
  'inbox.list': async ({ p, deps }) => inbox(deps).list(p.userId),
  'inbox.add': async ({ p, req, deps }) => {
    const r = req as unknown as Record<string, unknown>;
    for (const f of ['text', 'blobHash', 'mediaType', 'fileName', 'ocrText']) if (r[f] !== undefined && r[f] !== null && typeof r[f] !== 'string') throw new ApiError('BAD_REQUEST', { field: f });
    return inbox(deps).add(p.userId, req as InboxAddReq);
  },
  'inbox.get': async ({ p, req, deps }) => inbox(deps).get(p.userId, reqString(req.materialId, 'materialId'), optInt(req.rev, 'rev')),
  'inbox.commit': async ({ p, req, deps }) => inbox(deps).commit(p.userId, reqString(req.materialId, 'materialId'), req),
  'inbox.undo': async ({ p, req, deps }) => inbox(deps).undo(p.userId, reqString(req.materialId, 'materialId')),
  'inbox.undoPreview': async ({ p, req, deps }) => inbox(deps).undoPreview(p.userId, reqString(req.materialId, 'materialId')),
  'inbox.retry': async ({ p, req, deps }) => inbox(deps).retry(p.userId, reqString(req.materialId, 'materialId'), req.as === 'need' ? 'need' : undefined),
  'inbox.addReference': async ({ p, req, deps }) => inbox(deps).addReference(p.userId, reqString(req.materialId, 'materialId'), req),
  'inbox.addContext': async ({ p, req, deps }) => inbox(deps).addReference(p.userId, reqString(req.materialId, 'materialId'), req),
  'inbox.remove': async ({ p, req, deps }) => inbox(deps).remove(p.userId, reqString(req.materialId, 'materialId'), mode(req.mode)),
  'inbox.removeMany': async ({ p, req, deps }) => {
    if (!Array.isArray(req.ids) || req.ids.some((x) => typeof x !== 'string')) throw new ApiError('BAD_REQUEST', { field: 'ids' });
    return inbox(deps).removeMany(p.userId, req.ids, mode(req.mode));
  },
  'inbox.clearProcessed': async ({ p, deps }) => inbox(deps).clearProcessed(p.userId),
  'inbox.trash': async ({ p, deps }) => inbox(deps).trash(p.userId),
  'inbox.restore': async ({ p, req, deps }) => inbox(deps).restore(p.userId, reqString(req.materialId, 'materialId')),
  'inbox.purge': async ({ p, req, deps }) => inbox(deps).purge(p.userId, reqString(req.materialId, 'materialId')),
  'inbox.reroute': async ({ p, req, deps }) => {
    if (req.projectId !== undefined && typeof req.projectId !== 'string') throw new ApiError('BAD_REQUEST', { field: 'projectId' });
    if (req.itemIds !== undefined && (!Array.isArray(req.itemIds) || req.itemIds.some((x) => typeof x !== 'string'))) throw new ApiError('BAD_REQUEST', { field: 'itemIds' });
    return inbox(deps).reroute(p.userId, reqString(req.materialId, 'materialId'), req);
  },
  'inbox.settings': async ({ p, deps }) => inbox(deps).settings(p.userId),
  'inbox.setSettings': async ({ p, req, deps }) => inbox(deps).setSettings(p.userId, req.analyzer),
};
