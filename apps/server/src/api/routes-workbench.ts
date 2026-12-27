import { createHash, randomUUID } from 'node:crypto';
import type { ApiName, WorkLayout, WorkLink, WorkLinkInput, Workbench } from '@meetless/api';
import type { Id } from '@meetless/core';
import { ApiError, type ApiDeps, type Handler } from './frame';
import { reqString } from './fields';

/**
 * 工作台 (design 2026-11-29, from Gleeok's project workspace): per user and project, the pages that
 * open next to the project (Paseo workspace, code-server, any https page). Private to the user, kept
 * in their settings doc under `workbench[projectId]`; not events. `managed` links come from the Paseo
 * plugin and are replaced whole on each sync; the user's own links are replaced whole on save.
 */
interface Stored {
  own?: WorkLink[];
  managed?: WorkLink[];
  managedAt?: string;
  layout?: WorkLayout;
}

const KINDS = new Set(['paseo', 'code', 'web']);
const MAX_LINKS = 20;

function clean(raw: unknown, managed: boolean, field: string): WorkLink[] {
  if (!Array.isArray(raw)) throw new ApiError('BAD_REQUEST', { field });
  if (raw.length > MAX_LINKS) throw new ApiError('TOO_LARGE', { field });
  return raw.map((x, i) => {
    const l = (x ?? {}) as Partial<WorkLinkInput & { id: unknown }>;
    const kind = typeof l.kind === 'string' && KINDS.has(l.kind) ? (l.kind as WorkLinkInput['kind']) : 'web';
    const url = typeof l.url === 'string' ? l.url.trim() : '';
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new ApiError('BAD_REQUEST', { field: `${field}[${i}].url` });
    }
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || url.length > 2000) throw new ApiError('BAD_REQUEST', { field: `${field}[${i}].url` });
    const label = (typeof l.label === 'string' ? l.label.trim() : '').slice(0, 60) || u.host;
    // Managed links are rebuilt on every sync: an id from the address keeps open tabs from reloading.
    const id = managed
      ? `wm-${createHash('sha1').update(u.href).digest('hex').slice(0, 10)}`
      : typeof l.id === 'string' && /^[\w-]{1,64}$/.test(l.id)
        ? l.id
        : `wl-${randomUUID().slice(0, 8)}`;
    return { id, kind, label, url: u.href, managed };
  });
}

async function load(deps: ApiDeps, userId: Id, projectId: Id): Promise<{ doc: Record<string, unknown>; all: Record<string, Stored>; cur: Stored }> {
  if (!deps.service.readable(userId).has(projectId)) throw new ApiError('NOT_A_MEMBER');
  const doc = (await deps.accounts.userSettings(userId)) ?? {};
  const all = (doc.workbench && typeof doc.workbench === 'object' ? doc.workbench : {}) as Record<string, Stored>;
  return { doc, all, cur: all[projectId] ?? {} };
}

/** Each page once: managed links by id (several workspaces in one folder share its code page), and an
 * own link the user (or 在工作区打开) added for a page the plugin now keeps is dropped for the managed one. */
const view = (s: Stored): Workbench => {
  const seen = new Set<string>();
  const managed = (s.managed ?? []).filter((l) => !seen.has(l.id) && !!seen.add(l.id));
  const urls = new Set(managed.map((l) => l.url));
  return { links: [...managed, ...(s.own ?? []).filter((l) => !urls.has(l.url))], managedAt: s.managedAt ?? null, layout: s.layout ?? null };
};

/** At most 3 panes (the design's 1–3 columns); ids and names short, flex positive. Tab ids are not checked here: the client drops unknown ones. */
function cleanLayout(raw: unknown): WorkLayout {
  const panes = (raw as { panes?: unknown } | null)?.panes;
  if (!Array.isArray(panes) || panes.length < 1 || panes.length > 3) throw new ApiError('BAD_REQUEST', { field: 'layout.panes' });
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const v = (raw as { visible?: unknown }).visible;
  return {
    visible: typeof v === 'number' && v >= 1 && v <= 3 ? Math.round(v) : panes.length,
    closed: (() => {
      const c = (raw as { closed?: unknown }).closed;
      return Array.isArray(c) ? c.filter((x): x is string => typeof x === 'string').slice(0, 60).map((x) => x.slice(0, 64)) : [];
    })(),
    panes: panes.map((x, i) => {
      const p = (x ?? {}) as Record<string, unknown>;
      const tabs = Array.isArray(p.tabs) ? p.tabs.filter((t): t is string => typeof t === 'string').slice(0, 40).map((t) => t.slice(0, 64)) : [];
      const flex = typeof p.flex === 'number' && Number.isFinite(p.flex) && p.flex > 0 ? Math.min(p.flex, 10) : 1;
      return { id: str(p.id, 32) || `p${i}`, name: str(p.name, 20), tabs, active: typeof p.active === 'string' ? p.active.slice(0, 64) : null, flex };
    }),
  };
}

async function save(deps: ApiDeps, userId: Id, projectId: Id, patch: Partial<Stored>): Promise<Workbench> {
  const { doc, all, cur } = await load(deps, userId, projectId);
  const next = { ...cur, ...patch };
  await deps.accounts.putUserSettings(userId, { ...doc, workbench: { ...all, [projectId]: next } });
  return view(next);
}

export const WORKBENCH_HANDLERS: Partial<{ [K in ApiName]: Handler<K> }> = {
  'workbench.get': async ({ p, req, deps }) => view((await load(deps, p.userId, reqString(req.projectId, 'projectId'))).cur),
  'workbench.set': async ({ p, req, deps }) => save(deps, p.userId, reqString(req.projectId, 'projectId'), { own: clean(req.links, false, 'links') }),
  'workbench.setLayout': async ({ p, req, deps }) => save(deps, p.userId, reqString(req.projectId, 'projectId'), { layout: cleanLayout(req.layout) }),
  'workbench.agentSync': async ({ p, req, deps }) =>
    save(deps, p.userId, reqString(req.projectId, 'projectId'), { managed: clean(req.links, true, 'links'), managedAt: new Date().toISOString() }),
};
