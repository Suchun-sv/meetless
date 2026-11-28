import type { ApiName, ReferenceAddReq } from '@meetless/api';
import { ApiError, type ApiDeps, type Handler } from './frame';
import { reqString } from './fields';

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
  'references.purge': async ({ p, req, deps }) => refs(deps).purge(p.userId, reqString(req.projectId, 'projectId'), reqString(req.referenceId, 'referenceId')),
};
