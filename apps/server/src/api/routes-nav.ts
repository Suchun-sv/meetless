import type { ApiName, NavPrefs } from '@meetless/api';
import { type Handler } from './frame';

/**
 * ⌘L 切换器 (switcher-v1): the caller's own project groups, recent projects and creation defaults,
 * in their settings doc under `nav`. Each part is replaced whole; unknown ids are kept (a project the
 * caller cannot see is just not shown).
 */
const EMPTY: NavPrefs = { groups: [], collapsed: [], recent: [], lastTemplate: null, needDefaults: {} };
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const ids = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 64)) : []);

function clean(raw: Partial<NavPrefs>, cur: NavPrefs): NavPrefs {
  const next = { ...cur };
  if (raw.groups !== undefined)
    next.groups = (Array.isArray(raw.groups) ? raw.groups : []).slice(0, 40).map((g, i) => ({ id: str(g?.id, 32) || `g${i}`, name: str(g?.name, 30), projectIds: ids(g?.projectIds, 500) }));
  if (raw.collapsed !== undefined) next.collapsed = ids(raw.collapsed, 60);
  if (raw.recent !== undefined)
    next.recent = (Array.isArray(raw.recent) ? raw.recent : [])
      .filter((r) => r && typeof r.projectId === 'string')
      .slice(0, 30)
      .map((r) => ({ projectId: r.projectId.slice(0, 64), at: str(r.at, 40) }));
  if (raw.lastTemplate !== undefined) next.lastTemplate = raw.lastTemplate === null ? null : str(raw.lastTemplate, 30);
  if (raw.needDefaults !== undefined && raw.needDefaults && typeof raw.needDefaults === 'object') {
    const out: NavPrefs['needDefaults'] = {};
    for (const [k, v] of Object.entries(raw.needDefaults).slice(0, 500))
      out[k.slice(0, 64)] = { workspace: v?.workspace === true, worktree: v?.worktree === true, agent: v?.agent === true, deadline: v?.deadline === true };
    next.needDefaults = out;
  }
  if (raw.newProject !== undefined && raw.newProject && typeof raw.newProject === 'object') {
    const root = str(raw.newProject.root, 200).trim().replace(/\/+$/, '');
    next.newProject = { paseo: raw.newProject.paseo !== false, agent: raw.newProject.agent === true, root: /^~?\//.test(root) && !root.includes('..') ? root : '~/projects' };
  }
  return next;
}

export const NAV_HANDLERS: Partial<{ [K in ApiName]: Handler<K> }> = {
  'nav.get': async ({ p, deps }) => {
    const doc = (await deps.accounts.userSettings(p.userId)) ?? {};
    return { ...EMPTY, ...((doc.nav as NavPrefs | undefined) ?? {}) };
  },
  'nav.set': async ({ p, req, deps }) => {
    const doc = (await deps.accounts.userSettings(p.userId)) ?? {};
    const next = clean(req as Partial<NavPrefs>, { ...EMPTY, ...((doc.nav as NavPrefs | undefined) ?? {}) });
    await deps.accounts.putUserSettings(p.userId, { ...doc, nav: next });
    return next;
  },
};
