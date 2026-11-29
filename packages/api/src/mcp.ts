import type { Id, IsoDate, WorkEffect } from '@meetless/core';
import type { ApiName, ApiRequest, ApiResponse, ArtifactRead } from './types';

export const MCP_TOOLS = [
  'get_need_context',
  'list_needs',
  'search',
  'read_artifact',
  'record_work',
  'propose_need',
  'set_verdict',
  'add_reference',
  'list_context',
  'read_context',
  'search_context',
  'add_context',
  'update_context',
  'edit_context_text',
  'remove_context',
] as const;

export type McpToolName = (typeof MCP_TOOLS)[number];

export const MCP_WRITE_TOOLS: ReadonlySet<McpToolName> = new Set<McpToolName>([
  'record_work',
  'propose_need',
  'set_verdict',
  'add_reference',
  'add_context',
  'update_context',
  'edit_context_text',
  'remove_context',
]);

export const MCP_TOOL_ROUTE: { [K in McpToolName]: ApiName } = {
  get_need_context: 'context.get',
  list_needs: 'needs.list',
  search: 'search',
  read_artifact: 'artifacts.read',
  record_work: 'work.record',
  propose_need: 'needs.propose',
  set_verdict: 'needs.verdict',
  add_reference: 'references.agentAdd',
  list_context: 'context.agentList',
  read_context: 'context.agentRead',
  search_context: 'context.agentSearch',
  add_context: 'context.agentAdd',
  update_context: 'context.agentUpdate',
  edit_context_text: 'context.agentEdit',
  remove_context: 'context.agentRemove',
} as const;

export type NeedRef = { link: string } | { projectId: Id; code: string };

export interface McpToolSpec {
  get_need_context: { in: NeedRef & { locale?: 'zh-CN' | 'en' }; out: ApiResponse<'context.get'> };
  list_needs: { in: { projectId: Id } & ApiRequest<'needs.list'>; out: ApiResponse<'needs.list'> };
  search: { in: ApiRequest<'search'>; out: ApiResponse<'search'> };
  read_artifact: { in: ApiRequest<'artifacts.read'>; out: ArtifactRead };
  record_work: { in: NeedRef & { text: string; why?: string; effect?: WorkEffect; date?: IsoDate }; out: ApiResponse<'work.record'> };
  propose_need: { in: { projectId: Id } & Omit<ApiRequest<'needs.propose'>, 'projectId'>; out: ApiResponse<'needs.propose'> };
  set_verdict: {
    in: NeedRef & { status: 'testing' | 'held' | 'refuted' | 'parked'; verdict: string };
    out: ApiResponse<'needs.verdict'>;
  };
  add_reference: { in: ApiRequest<'references.agentAdd'>; out: ApiResponse<'references.agentAdd'> };
  list_context: { in: ApiRequest<'context.agentList'>; out: ApiResponse<'context.agentList'> };
  read_context: { in: ApiRequest<'context.agentRead'>; out: ApiResponse<'context.agentRead'> };
  search_context: { in: ApiRequest<'context.agentSearch'>; out: ApiResponse<'context.agentSearch'> };
  add_context: { in: ApiRequest<'context.agentAdd'>; out: ApiResponse<'context.agentAdd'> };
  update_context: { in: ApiRequest<'context.agentUpdate'>; out: ApiResponse<'context.agentUpdate'> };
  edit_context_text: { in: ApiRequest<'context.agentEdit'>; out: ApiResponse<'context.agentEdit'> };
  remove_context: { in: ApiRequest<'context.agentRemove'>; out: ApiResponse<'context.agentRemove'> };
}

/**
 * The server's Streamable HTTP MCP endpoint (stateless, POST). Not an `API_ROUTES` entry:
 * it is served by the official MCP TypeScript SDK's server transport, with a bearer agent
 * token (same agent-token rules as `API_ROUTES`), inside the server process.
 */
export const MCP_PATH = '/mcp' as const;
