import { randomUUID } from 'node:crypto';
import type { ApiName, DeletedNeedCard } from '@meetless/api';
import { clip, projectRounds, type DeletedNeed, type Id, type Need } from '@meetless/core';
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
  'need.create': async ({ p, req, deps }) => {
    const projectId = reqString(req.projectId, 'projectId');
    const title = reqString(req.title, 'title');
    deps.service.requireMember(p.userId, projectId);
    const v = deps.service.view(p.userId);
    const today = deps.cfg.now().toISOString().slice(0, 10);
    let roundId: Id | null = null;
    let createdRound: { roundId: Id; title: string; due: string } | null = null;
    if (req.roundId) {
      const r = v.rounds[req.roundId];
      if (!r || r.removed || r.projectId !== projectId) throw new ApiError('BAD_REQUEST', { field: 'roundId' });
      roundId = r.id;
    } else if (req.due) {
      if (typeof req.due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(req.due)) throw new ApiError('BAD_REQUEST', { field: 'due' });
      const hit = projectRounds(v, projectId).find((r) => r.due === req.due && r.status !== 'delivered' && !r.span);
      roundId = hit?.id ?? null;
    } else if (req.parentId) {
      roundId = v.needs[req.parentId]?.roundId ?? null;
    }
    if (!roundId && !req.due) throw new ApiError('NEEDS_DUE', { field: 'due' });
    if (!roundId) {
      const id = `rnd-${randomUUID()}`;
      const rt = clip((typeof req.roundTitle === 'string' && req.roundTitle.trim()) || title, 40);
      await deps.service.submit(p.userId, { id: `ev-${randomUUID()}`, type: 'round.created', payload: { roundId: id, projectId, title: rt, kind: 'hard', start: today < req.due! ? today : req.due!, due: req.due! } } as Command);
      roundId = id;
      createdRound = { roundId: id, title: rt, due: req.due! };
    }
    const needId = typeof req.needId === 'string' && req.needId ? req.needId : `n-${randomUUID()}`;
    const payload: Record<string, unknown> = {
      needId,
      projectId,
      kind: req.kind,
      title,
      roundId,
      source: req.source ?? { src: 'doc', date: today, quote: title, ref: '新需求' },
    };
    for (const f of ['parentId', 'ownerId', 'requester', 'accept', 'expect', 'verify', 'private'] as const) if (req[f] !== undefined) payload[f] = req[f];
    try {
      await deps.service.submit(p.userId, { id: `ev-${randomUUID()}`, type: 'need.created', payload } as Command);
    } catch (e) {
      // The deadline made for it goes again.
      if (createdRound) await deps.service.submit(p.userId, { id: `ev-${randomUUID()}`, type: 'round.updated', payload: { roundId: createdRound.roundId, removed: true } } as Command).catch(() => undefined);
      throw e;
    }
    return { needId, roundId, createdRound };
  },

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
