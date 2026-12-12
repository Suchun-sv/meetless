import type { ApiName } from './types';

export interface RouteDef {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  auth: 'user' | 'agent' | 'none';
  from: readonly ('app' | 'mcp')[];
}

/**
 * The route table (contract §3), plus `session.revoke` (coordinator ruling).
 * Path params are the `:name` segments of `path`; they are fields of the route's `req`.
 */
export const API_ROUTES = {
  me: { method: 'GET', path: '/v1/me', auth: 'user', from: ['app'] },
  'invites.create': { method: 'POST', path: '/v1/projects/:projectId/invites', auth: 'user', from: ['app'] },
  'invites.list': { method: 'GET', path: '/v1/projects/:projectId/invites', auth: 'user', from: ['app'] },
  'invites.revoke': {
    method: 'DELETE',
    path: '/v1/projects/:projectId/invites/:inviteId',
    auth: 'user',
    from: ['app'],
  },
  'invites.redeem': { method: 'POST', path: '/v1/invites/redeem', auth: 'none', from: ['app'] },
  'tokens.create': { method: 'POST', path: '/v1/tokens', auth: 'user', from: ['app'] },
  'tokens.list': { method: 'GET', path: '/v1/tokens', auth: 'user', from: ['app'] },
  'tokens.revoke': { method: 'DELETE', path: '/v1/tokens/:tokenId', auth: 'user', from: ['app'] },
  'agentCalls.list': { method: 'GET', path: '/v1/agent-calls', auth: 'user', from: ['app'] },
  'agentSetup.get': { method: 'GET', path: '/v1/agent-setup', auth: 'user', from: ['app'] },
  'agent.guide': { method: 'GET', path: '/v1/agent/guide', auth: 'user', from: ['app'] },
  'agent.ask': { method: 'POST', path: '/v1/agent/ask', auth: 'user', from: ['app'] },
  'inputs.import': { method: 'POST', path: '/v1/projects/:projectId/inputs', auth: 'user', from: ['app'] },
  'office.config': {
    method: 'GET',
    path: '/v1/projects/:projectId/artifacts/:artifactId/versions/:versionId/office',
    auth: 'user',
    from: ['app'],
  },
  'context.get': {
    method: 'GET',
    path: '/v1/projects/:projectId/needs/:code/context',
    auth: 'agent',
    from: ['app', 'mcp'],
  },
  'projects.list': { method: 'GET', path: '/v1/projects', auth: 'agent', from: ['mcp'] },
  'needs.list': { method: 'GET', path: '/v1/projects/:projectId/needs', auth: 'agent', from: ['mcp'] },
  search: { method: 'GET', path: '/v1/search', auth: 'agent', from: ['mcp'] },
  'artifacts.read': { method: 'GET', path: '/v1/projects/:projectId/artifacts/:artifactId', auth: 'agent', from: ['mcp'] },
  'work.record': { method: 'POST', path: '/v1/projects/:projectId/work', auth: 'agent', from: ['mcp'] },
  'needs.propose': { method: 'POST', path: '/v1/projects/:projectId/proposals', auth: 'agent', from: ['mcp'] },
  'needs.verdict': {
    method: 'POST',
    path: '/v1/projects/:projectId/needs/:code/verdict',
    auth: 'agent',
    from: ['mcp'],
  },
  'session.revoke': { method: 'DELETE', path: '/v1/session', auth: 'user', from: ['app'] },
  'cc.status': { method: 'GET', path: '/v1/projects/:projectId/cc/status', auth: 'user', from: ['app'] },
  'cc.history': { method: 'GET', path: '/v1/projects/:projectId/cc/history', auth: 'user', from: ['app'] },
  'cc.turn': { method: 'POST', path: '/v1/projects/:projectId/cc/turn', auth: 'user', from: ['app'] },
  'cc.events': { method: 'GET', path: '/v1/projects/:projectId/cc/events', auth: 'user', from: ['app'] },
  'cc.cancel': { method: 'POST', path: '/v1/projects/:projectId/cc/cancel', auth: 'user', from: ['app'] },
  'cc.approve': { method: 'POST', path: '/v1/projects/:projectId/cc/approve', auth: 'user', from: ['app'] },
  'cc.handoff': { method: 'GET', path: '/v1/projects/:projectId/cc/handoff', auth: 'user', from: ['app'] },
  'cc.repo': { method: 'POST', path: '/v1/projects/:projectId/cc/repo', auth: 'user', from: ['app'] },
  'inbox.list': { method: 'GET', path: '/v1/inbox', auth: 'user', from: ['app'] },
  'inbox.add': { method: 'POST', path: '/v1/inbox', auth: 'user', from: ['app'] },
  'inbox.get': { method: 'GET', path: '/v1/inbox/:materialId', auth: 'user', from: ['app'] },
  'inbox.commit': { method: 'POST', path: '/v1/inbox/:materialId/commit', auth: 'user', from: ['app'] },
  'inbox.undo': { method: 'POST', path: '/v1/inbox/:materialId/undo', auth: 'user', from: ['app'] },
  'inbox.undoPreview': { method: 'GET', path: '/v1/inbox/:materialId/undo-preview', auth: 'user', from: ['app'] },
  'inbox.retry': { method: 'POST', path: '/v1/inbox/:materialId/retry', auth: 'user', from: ['app'] },
  'inbox.remove': { method: 'DELETE', path: '/v1/inbox/:materialId', auth: 'user', from: ['app'] },
  'inbox.removeMany': { method: 'POST', path: '/v1/inbox-remove', auth: 'user', from: ['app'] },
  'inbox.clearProcessed': { method: 'POST', path: '/v1/inbox-clear', auth: 'user', from: ['app'] },
  'inbox.trash': { method: 'GET', path: '/v1/inbox-trash', auth: 'user', from: ['app'] },
  'inbox.restore': { method: 'POST', path: '/v1/inbox/:materialId/restore', auth: 'user', from: ['app'] },
  'inbox.purge': { method: 'DELETE', path: '/v1/inbox-trash/:materialId', auth: 'user', from: ['app'] },
  'need.delete': { method: 'POST', path: '/v1/projects/:projectId/needs/:needId/delete', auth: 'user', from: ['app'] },
  'need.restore': { method: 'POST', path: '/v1/projects/:projectId/needs/:needId/restore', auth: 'user', from: ['app'] },
  'need.create': { method: 'POST', path: '/v1/projects/:projectId/needs', auth: 'user', from: ['app'] },
  'needs.deleted': { method: 'GET', path: '/v1/projects/:projectId/deleted-needs', auth: 'user', from: ['app'] },
  'inbox.reroute': { method: 'POST', path: '/v1/inbox/:materialId/reroute', auth: 'user', from: ['app'] },
  'references.list': { method: 'GET', path: '/v1/projects/:projectId/references', auth: 'user', from: ['app'] },
  'references.get': { method: 'GET', path: '/v1/projects/:projectId/references/:referenceId', auth: 'user', from: ['app'] },
  'references.add': { method: 'POST', path: '/v1/projects/:projectId/references', auth: 'user', from: ['app'] },
  'references.update': { method: 'POST', path: '/v1/projects/:projectId/references/:referenceId', auth: 'user', from: ['app'] },
  'references.remove': { method: 'DELETE', path: '/v1/projects/:projectId/references/:referenceId', auth: 'user', from: ['app'] },
  'references.restore': { method: 'POST', path: '/v1/projects/:projectId/references/:referenceId/restore', auth: 'user', from: ['app'] },
  'references.deleted': { method: 'GET', path: '/v1/projects/:projectId/deleted-references', auth: 'user', from: ['app'] },
  'references.purge': { method: 'DELETE', path: '/v1/projects/:projectId/deleted-references/:referenceId', auth: 'user', from: ['app'] },
  'references.repos': { method: 'GET', path: '/v1/references/repos', auth: 'user', from: ['app'] },
  'inbox.addReference': { method: 'POST', path: '/v1/inbox/:materialId/reference', auth: 'user', from: ['app'] },
  'references.agentAdd': { method: 'POST', path: '/v1/projects/:projectId/agent-references', auth: 'agent', from: ['mcp'] },
  'context.list': { method: 'GET', path: '/v1/projects/:projectId/context', auth: 'user', from: ['app'] },
  'context.item': { method: 'GET', path: '/v1/projects/:projectId/context/:referenceId', auth: 'user', from: ['app'] },
  'context.add': { method: 'POST', path: '/v1/projects/:projectId/context', auth: 'user', from: ['app'] },
  'context.update': { method: 'POST', path: '/v1/projects/:projectId/context/:referenceId', auth: 'user', from: ['app'] },
  'context.remove': { method: 'DELETE', path: '/v1/projects/:projectId/context/:referenceId', auth: 'user', from: ['app'] },
  'context.restore': { method: 'POST', path: '/v1/projects/:projectId/context/:referenceId/restore', auth: 'user', from: ['app'] },
  'context.deleted': { method: 'GET', path: '/v1/projects/:projectId/deleted-context', auth: 'user', from: ['app'] },
  'context.purge': { method: 'DELETE', path: '/v1/projects/:projectId/deleted-context/:referenceId', auth: 'user', from: ['app'] },
  'context.repos': { method: 'GET', path: '/v1/context/repos', auth: 'user', from: ['app'] },
  'inbox.addContext': { method: 'POST', path: '/v1/inbox/:materialId/context', auth: 'user', from: ['app'] },
  'context.editText': { method: 'POST', path: '/v1/projects/:projectId/context/:referenceId/text', auth: 'user', from: ['app'] },
  'context.versions': { method: 'GET', path: '/v1/projects/:projectId/context/:referenceId/versions', auth: 'user', from: ['app'] },
  'context.version': { method: 'GET', path: '/v1/projects/:projectId/context-versions/:versionId', auth: 'user', from: ['app'] },
  'context.revert': { method: 'POST', path: '/v1/projects/:projectId/context-revert', auth: 'user', from: ['app'] },
  'context.diff': { method: 'GET', path: '/v1/projects/:projectId/context/:referenceId/diff', auth: 'user', from: ['app'] },
  'context.brief': { method: 'GET', path: '/v1/projects/:projectId/brief', auth: 'user', from: ['app'] },
  'context.briefUpdate': { method: 'POST', path: '/v1/projects/:projectId/brief', auth: 'user', from: ['app'] },
  'context.markSeen': { method: 'POST', path: '/v1/projects/:projectId/context/:referenceId/seen', auth: 'user', from: ['app'] },
  'context.activity': { method: 'GET', path: '/v1/projects/:projectId/context-activity', auth: 'user', from: ['app'] },
  'context.agentUpdate': { method: 'POST', path: '/v1/projects/:projectId/agent-context/:n', auth: 'agent', from: ['mcp'] },
  'context.agentEdit': { method: 'POST', path: '/v1/projects/:projectId/agent-context/:n/text', auth: 'agent', from: ['mcp'] },
  'context.agentRemove': { method: 'DELETE', path: '/v1/projects/:projectId/agent-context/:n', auth: 'agent', from: ['mcp'] },
  'context.agentAdd': { method: 'POST', path: '/v1/projects/:projectId/agent-context', auth: 'agent', from: ['mcp'] },
  'context.agentBrief': { method: 'GET', path: '/v1/projects/:projectId/agent-brief', auth: 'agent', from: ['mcp'] },
  'context.agentList': { method: 'GET', path: '/v1/projects/:projectId/agent-context', auth: 'agent', from: ['mcp'] },
  'context.agentRead': { method: 'GET', path: '/v1/projects/:projectId/agent-context/:n', auth: 'agent', from: ['mcp'] },
  'context.agentSearch': { method: 'GET', path: '/v1/agent-context-search', auth: 'agent', from: ['mcp'] },
  'inbox.settings': { method: 'GET', path: '/v1/inbox-settings', auth: 'user', from: ['app'] },
  'inbox.setSettings': { method: 'POST', path: '/v1/inbox-settings', auth: 'user', from: ['app'] },
  'workbench.get': { method: 'GET', path: '/v1/projects/:projectId/workbench', auth: 'user', from: ['app'] },
  'workbench.set': { method: 'POST', path: '/v1/projects/:projectId/workbench', auth: 'user', from: ['app'] },
  'workbench.setLayout': { method: 'POST', path: '/v1/projects/:projectId/workbench-layout', auth: 'user', from: ['app'] },
  'workbench.agentSync': { method: 'POST', path: '/v1/projects/:projectId/agent-workbench', auth: 'agent', from: ['mcp'] },
  'paseo.overview': { method: 'GET', path: '/v1/me/paseo-overview', auth: 'user', from: ['app'] },
  'files.open': { method: 'POST', path: '/v1/file-open', auth: 'user', from: ['app'] },
  'nav.get': { method: 'GET', path: '/v1/me/nav', auth: 'user', from: ['app'] },
  'nav.set': { method: 'POST', path: '/v1/me/nav', auth: 'user', from: ['app'] },
  'paseo.createProject': { method: 'POST', path: '/v1/projects/:projectId/paseo-project', auth: 'user', from: ['app'] },
  'paseo.get': { method: 'GET', path: '/v1/projects/:projectId/paseo', auth: 'user', from: ['app'] },
  'paseo.bind': { method: 'POST', path: '/v1/projects/:projectId/paseo-bind', auth: 'user', from: ['app'] },
  'paseo.create': { method: 'POST', path: '/v1/projects/:projectId/paseo-new', auth: 'user', from: ['app'] },
  'paseo.dismiss': { method: 'POST', path: '/v1/projects/:projectId/paseo-dismiss', auth: 'user', from: ['app'] },
  'paseo.agentSnapshot': { method: 'POST', path: '/v1/agent-paseo/snapshot', auth: 'agent', from: ['mcp'] },
  'paseo.agentRequests': { method: 'GET', path: '/v1/agent-paseo/requests', auth: 'agent', from: ['mcp'] },
  'paseo.agentDone': { method: 'POST', path: '/v1/agent-paseo/requests/:requestId', auth: 'agent', from: ['mcp'] },
} as const satisfies Record<ApiName, RouteDef>;

type FromOf<K extends ApiName> = (typeof API_ROUTES)[K]['from'][number];
type AuthOf<K extends ApiName> = (typeof API_ROUTES)[K]['auth'];

/** The `ApiName`s whose route is reachable from the app with authentication (contract §3). */
export type AppApiName = {
  [K in ApiName]: 'app' extends FromOf<K> ? (AuthOf<K> extends 'none' ? never : K) : never;
}[ApiName];

export const APP_ROUTE_NAMES: readonly AppApiName[] = (Object.keys(API_ROUTES) as ApiName[]).filter(
  (name): boolean => {
    const route = API_ROUTES[name];
    return (route.from as readonly string[]).includes('app') && route.auth !== 'none';
  },
) as AppApiName[];

/**
 * Builds the method, URL and body for a route call. Path params come from `input` and are
 * URL-encoded; they are never repeated in the query or body. GET/DELETE put the remaining
 * defined fields of `input` in the query string; POST puts them in a JSON body.
 */
export function requestParts(
  name: ApiName,
  input: unknown,
  base: string,
): { method: 'GET' | 'POST' | 'DELETE'; url: string; body: string | null } {
  const route = API_ROUTES[name];
  const req = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const paramNames: string[] = [];
  const path = route.path.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_match: string, param: string) => {
    paramNames.push(param);
    return encodeURIComponent(String(req[param]));
  });
  const rest: Record<string, unknown> = {};
  for (const key of Object.keys(req)) {
    if (!paramNames.includes(key)) rest[key] = req[key];
  }

  let url = `${base}${path}`;
  let body: string | null = null;
  if (route.method === 'POST') {
    body = JSON.stringify(rest);
  } else {
    const pairs: string[] = [];
    for (const [key, value] of Object.entries(rest)) {
      if (value === undefined) continue;
      pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
    if (pairs.length > 0) url += `?${pairs.join('&')}`;
  }
  return { method: route.method, url, body };
}
