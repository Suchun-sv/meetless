import { randomUUID } from 'node:crypto';
import type { ApiName, DeletedNeedCard } from '@meetless/api';
import type { DeletedNeed, Id, Need } from '@meetless/core';
import type { Command } from '../service';
import { ApiError, type ApiDeps, type Handler } from './frame';
import { reqString } from './fields';

/** A deleted need can be restored for 30 days; after that it stays deleted (the event log keeps it). */
const RESTORE_MS = 30 * 86400_000;

const submit = (deps: ApiDeps, userId: Id, payload: Record<string, unknown>) =>
  deps.service.submit(userId, { id: `ev-${randomUUID()}`, type: 'need.status_set', payload } as Command);

const restoreUntil = (d: DeletedNeed) => new Date(Date.parse(d.deleted.at) + RESTORE_MS).toISOString();

/**
 * Deletes and restores ride on `need.status_set` (`deleted: true | null`): installed clients whose
 * core does not know the field apply it as a status change to 不做 / 搁置 and back.
 */
export const NEED_HANDLERS: Partial<{ [K in ApiName]: Handler<K> }> = {
  'need.delete': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    const needId = reqString(req.needId, 'needId');
    if (req.cascade !== undefined && typeof req.cascade !== 'boolean') throw new ApiError('BAD_REQUEST', { field: 'cascade' });
    deps.service.requireMember(p.userId, projectId);
    const v = deps.service.view(p.userId);
    const root = v.needs[needId];
    if (!root || root.projectId !== projectId) throw new ApiError('NOT_FOUND');
    // Descendants deepest first, so each goes with no live child left and old clients see every one dropped.
    const order: Need[] = [];
    const walk = (id: Id) => {
      for (const c of Object.values(v.needs)) {
        if (c.parentId !== id) continue;
        walk(c.id);
        order.push(c);
      }
    };
    if (req.cascade) walk(root.id);
    const drop = (n: Need) => (n.kind === 'hyp' ? 'parked' : 'dropped');
    for (const c of order) await submit(deps, p.userId, { needId: c.id, status: drop(c), deleted: true, deletedWith: root.id });
    await submit(deps, p.userId, { needId: root.id, status: drop(root), deleted: true, ...(req.cascade ? { cascade: true } : {}) });
    return { deleted: [...order.map((c) => c.id), root.id] };
  },

  'need.restore': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    const needId = reqString(req.needId, 'needId');
    deps.service.requireMember(p.userId, projectId);
    const v = deps.service.view(p.userId);
    const d = v.deletedNeeds?.[needId];
    if (!d || d.projectId !== projectId) throw new ApiError('NOT_FOUND');
    if (restoreUntil(d) < deps.cfg.now().toISOString()) throw new ApiError('BAD_REQUEST', { field: 'restoreUntil' });
    // The root first, then what went with it, parents before children (they were deleted after their children).
    const rest = Object.values(v.deletedNeeds ?? {})
      .filter((x) => x.deleted.rootId === needId)
      .sort((a, b) => b.deleted.seq - a.deleted.seq);
    await submit(deps, p.userId, { needId, status: d.deleted.prevStatus, deleted: null });
    for (const x of rest) await submit(deps, p.userId, { needId: x.id, status: x.deleted.prevStatus, deleted: null });
    return { restored: [needId, ...rest.map((x) => x.id)] };
  },

  'needs.deleted': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    deps.service.requireMember(p.userId, projectId);
    const all = Object.values(deps.service.view(p.userId).deletedNeeds ?? {}).filter((d) => d.projectId === projectId);
    const ids = new Set(all.map((d) => d.id));
    const now = deps.cfg.now().toISOString();
    const needs: DeletedNeedCard[] = all
      // Listed under its root, unless that root is no longer deleted.
      .filter((d) => (d.deleted.rootId === null || !ids.has(d.deleted.rootId)) && restoreUntil(d) >= now)
      .sort((a, b) => b.deleted.seq - a.deleted.seq)
      .map((d) => ({
        id: d.id,
        code: d.code,
        kind: d.kind,
        title: d.title,
        status: d.deleted.prevStatus,
        parentId: d.parentId,
        deletedAt: d.deleted.at,
        deletedBy: d.deleted.by,
        cascade: d.deleted.cascade,
        with: all.filter((x) => x.deleted.rootId === d.id).map((x) => ({ id: x.id, code: x.code, kind: x.kind, title: x.title })),
        restoreUntil: restoreUntil(d),
      }));
    return { needs };
  },
};
