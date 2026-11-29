import type { ApiName, ReferenceAddReq } from '@meetless/api';
import { ApiError, clientOf, type ApiDeps, type Handler } from './frame';
import { optInt, reqString } from './fields';

/** 「参考」 (src/references/manager.ts): every route checks project membership. */
const refs = (deps: ApiDeps) => {
  if (!deps.references) throw new ApiError('NOT_AVAILABLE');
  return deps.references;
};

export const REFERENCE_HANDLERS: Partial<{ [K in ApiName]: Handler<K> }> = {
  'references.list': async ({ p, req, deps }) =>
    refs(deps).list(p.userId, reqString(req.projectId, 'projectId'), typeof req.needId === 'string' && req.needId ? req.needId : undefined),
  'references.get': async ({ p, req, deps }) => refs(deps).get(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId')),
  'references.add': async ({ p, req, deps }) => refs(deps).add(p.userId, reqString(req.projectId, 'projectId'), req as ReferenceAddReq),
  'references.update': async ({ p, req, deps }) => refs(deps).update(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId'), req),
  'references.remove': async ({ p, req, deps }) => refs(deps).remove(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId')),
  'references.restore': async ({ p, req, deps }) => refs(deps).restore(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId')),
  'references.deleted': async ({ p, req, deps }) => refs(deps).deleted(p.userId, reqString(req.projectId, 'projectId')),
  'references.agentAdd': async ({ p, req, deps }) => refs(deps).agentAdd(p.userId, { ...req, projectId: reqString(req.projectId, 'projectId') }),
  'references.repos': async ({ p, deps }) => refs(deps).repos(p.userId),
  'context.editText': async ({ p, req, deps }) => refs(deps).editTextById(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId'), req),
  'context.versions': async ({ p, req, deps }) =>
    refs(deps).versions(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId'), req.by === 'me' || req.by === 'agent' ? req.by : 'all'),
  'context.diff': async ({ p, req, deps }) =>
    refs(deps).diff(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId'), optInt(req.from, 'from'), optInt(req.to, 'to')),
  'context.agentBrief': async ({ p, req, deps }) => refs(deps).briefView(p.userId, reqString(req.projectId, 'projectId')),
  'context.brief': async ({ p, req, deps }) => refs(deps).briefView(p.userId, reqString(req.projectId, 'projectId')),
  'context.briefUpdate': async ({ p, req, deps }) => refs(deps).briefUpdate(p.userId, reqString(req.projectId, 'projectId'), req),
  'context.markSeen': async ({ p, req, deps }) => refs(deps).markSeen(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId')),
  'context.version': async ({ p, req, deps }) => refs(deps).versionOne(p.userId, reqString(req.projectId, 'projectId'), reqString(req.versionId, 'versionId')),
  'context.revert': async ({ p, req, deps }) => refs(deps).revert(p.userId, reqString(req.projectId, 'projectId'), req),
  'context.activity': async ({ p, req, deps }) =>
    refs(deps).activity(p.userId, reqString(req.projectId, 'projectId'), typeof req.before === 'string' && req.before ? req.before : undefined, optInt(req.limit, 'limit')),
  'context.agentUpdate': async ({ p, req, http, deps }) => refs(deps).agentUpdate(p.userId, clientOf(p, http), reqString(req.projectId, 'projectId'), Number(req.n), req),
  'context.agentEdit': async ({ p, req, http, deps }) => refs(deps).agentEdit(p.userId, clientOf(p, http), reqString(req.projectId, 'projectId'), Number(req.n), req),
  'context.agentRemove': async ({ p, req, http, deps }) => refs(deps).agentRemove(p.userId, clientOf(p, http), reqString(req.projectId, 'projectId'), Number(req.n)),
  'context.agentList': async ({ p, req, deps }) => refs(deps).agentList(p.userId, reqString(req.projectId, 'projectId')),
  'context.agentRead': async ({ p, req, deps }) =>
    refs(deps).agentRead(p.userId, reqString(req.projectId, 'projectId'), Number(req.n), req.part === 'note' ? 'note' : 'text', optInt(req.offset, 'offset'), optInt(req.limit, 'limit')),
  'context.agentSearch': async ({ p, req, deps }) =>
    refs(deps).agentSearch(p.userId, reqString(req.q, 'q'), typeof req.projectId === 'string' && req.projectId ? req.projectId : undefined, optInt(req.limit, 'limit')),
  'references.purge': async ({ p, req, deps }) => refs(deps).purge(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId')),
};

// 上下文: the new names run the same handlers.
const H = REFERENCE_HANDLERS as Record<string, unknown>;
for (const [to, from] of [
  ['context.list', 'references.list'],
  ['context.item', 'references.get'],
  ['context.add', 'references.add'],
  ['context.update', 'references.update'],
  ['context.remove', 'references.remove'],
  ['context.restore', 'references.restore'],
  ['context.deleted', 'references.deleted'],
  ['context.purge', 'references.purge'],
  ['context.repos', 'references.repos'],
  ['context.agentAdd', 'references.agentAdd'],
] as const)
  H[to] = H[from];
