import { readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CLIENT_HEADER, MCP_PATH, MCP_TOOLS, MCP_WRITE_TOOLS, requestParts, type ApiErrorBody, type McpToolName } from '@meetless/api';
import { stripFrontMatter } from '../accounts/guide';
import { z } from 'zod';
import type { Id } from '@meetless/core';
import { authenticateRequest, errorResponse, type ApiDeps } from '../api/frame';
import type { Principal } from '../auth';
import type { CcManager } from '../cc/manager';
import { toRoute, TOOL_DESCRIPTION, TOOL_INPUT } from './tools';

/** This server package's version, reported as the MCP server's version. */
const VERSION = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

/** The largest JSON-RPC request body `/mcp` accepts (TOO_LARGE above it), the same as the API's. */
export const MCP_BODY_LIMIT = 1024 * 1024;

/** What a tool call forwards to the route it runs: the caller's own credentials, client name and address. */
interface Forward {
  authorization: string;
  client: string | null;
  /** The outer request's `request.ip`, so a failed inner authentication is counted against the caller, not 127.0.0.1. */
  ip: string;
}

const toolError = (code: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: `Meetless error ${code}` }] });

const firstHeader = (v: string | string[] | undefined): string | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

/**
 * Runs one tool: `toRoute`, then the route itself through the same Fastify app (`app.inject`),
 * with the caller's Authorization and client header. Auth, privacy, agent-call recording and
 * error mapping all happen in the route's frame; nothing is recorded here. 2xx: the data as
 * `structuredContent`, text = the markdown (`get_need_context`) or pretty JSON. Otherwise a
 * tool error naming only the error code.
 */
async function runTool(app: FastifyInstance, tool: McpToolName, args: Record<string, unknown>, fwd: Forward): Promise<CallToolResult> {
  const route = toRoute(tool, args);
  if ('error' in route) return toolError(route.error);
  const parts = requestParts(route.name, route.req, '');
  const headers: Record<string, string> = { authorization: fwd.authorization };
  if (fwd.client !== null) headers[CLIENT_HEADER] = fwd.client;
  if (parts.body !== null) headers['content-type'] = 'application/json';
  const res = await app.inject({ method: parts.method, url: parts.url, headers, remoteAddress: fwd.ip, ...(parts.body !== null ? { payload: parts.body } : {}) });
  let data: unknown = null;
  try {
    data = JSON.parse(res.body);
  } catch {
    data = null;
  }
  const isObject = data !== null && typeof data === 'object' && !Array.isArray(data);
  if (res.statusCode >= 200 && res.statusCode < 300 && isObject) {
    const record = data as Record<string, unknown>;
    const text = tool === 'get_need_context' && typeof record.markdown === 'string' ? record.markdown : JSON.stringify(record, null, 2);
    return { content: [{ type: 'text', text }], structuredContent: record };
  }
  const code = isObject ? (data as Partial<ApiErrorBody>).error?.code : undefined;
  return toolError(typeof code === 'string' && code !== '' ? code : 'INTERNAL');
}

/**
 * A fresh MCP server for one request, with the seven `MCP_TOOLS` (nothing else, so never
 * `remember` or `recall`) and the skill body (front matter stripped) as `instructions`
 * (contract §12.1's "optionally pass the skill body as the MCP server's instructions").
 */
function mcpServerFor(
  app: FastifyInstance,
  fwd: Forward,
  instructions: string,
  cc: { projectId: Id; manager: CcManager } | null,
  readOnly = false,
  defaultProject: { id: Id; name: string | null } | null = null,
): McpServer {
  // A default project (X-Meetless-Project, ?project=, or a project-scoped token's own): projectId may be left out.
  const said = defaultProject ? `${instructions}\n\nThis connection's default project is ${defaultProject.name ? `「${defaultProject.name}」 ` : ''}(${defaultProject.id}): leave projectId out and the tools use it.` : instructions;
  const server = new McpServer({ name: 'meetless', version: VERSION }, { instructions: said });
  // A read-only token (the inbox's analysis) gets the reading tools only, plus the list of its projects.
  for (const tool of MCP_TOOLS.filter((t) => !readOnly || !MCP_WRITE_TOOLS.has(t))) {
    const shape = TOOL_INPUT[tool];
    const inputSchema =
      defaultProject && 'projectId' in shape ? { ...shape, projectId: z.string().optional().describe(`Defaults to this connection's project ${defaultProject.id}.`) } : shape;
    server.registerTool(tool, { description: TOOL_DESCRIPTION[tool], inputSchema }, (args: Record<string, unknown>) =>
      runTool(app, tool, defaultProject && 'projectId' in shape && (args.projectId === undefined || args.projectId === '') && args.link === undefined ? { ...args, projectId: defaultProject.id } : args, fwd),
    );
  }
  if (readOnly) {
    server.registerTool('list_projects', { description: 'The projects this user belongs to: id, name.', inputSchema: {} }, async () => {
      const headers: Record<string, string> = { authorization: fwd.authorization };
      const res = await app.inject({ method: 'GET', url: '/v1/projects', headers, remoteAddress: fwd.ip });
      return res.statusCode === 200 ? { content: [{ type: 'text', text: res.body }] } : toolError('INTERNAL');
    });
  }
  // A project's own Claude Code session (its project-scoped token): its --permission-prompt-tool.
  // Held open until the project owner answers in the app (ten minutes at most).
  if (cc) {
    server.registerTool(
      'approve',
      {
        description: 'Permission prompt for this project session: asks the project owner in Meetless and returns their decision.',
        inputSchema: { tool_name: z.string(), input: z.record(z.string(), z.unknown()), tool_use_id: z.string().optional() },
      },
      async (args: { tool_name: string; input: Record<string, unknown> }) => {
        const decision = await cc.manager.requestApproval(cc.projectId, args.tool_name, args.input ?? {});
        return { content: [{ type: 'text', text: JSON.stringify(decision) }] };
      },
    );
  }
  return server;
}

/** JSON-RPC's own error shape, which MCP clients read, for the methods a stateless server does not serve. */
const methodNotAllowed = async (_req: FastifyRequest, reply: FastifyReply) =>
  reply
    .code(405)
    .header('allow', 'POST')
    .send({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null });

/**
 * `POST MCP_PATH`: MCP over Streamable HTTP, stateless (contract §12.1).
 * - The bearer token is checked in `onRequest`, before the body is read, by the same
 *   `authenticateRequest` and sign-in limiter as every `/v1/*` route (any principal kind, as on
 *   `auth: 'agent'` routes). Failure: 401 UNAUTHENTICATED / TOKEN_REVOKED, or 429 RATE_LIMITED
 *   with Retry-After, in the API error shape. No MCP processing happens without a principal.
 * - Per request: a fresh `McpServer` and a session-less transport with JSON responses; the reply
 *   is hijacked and both are closed when the response closes.
 * - `GET` and `DELETE` answer 405 with `Allow: POST` (no SSE stream, no sessions).
 */
export function registerMcp(app: FastifyInstance, deps: ApiDeps): void {
  // Built once for the server's lifetime, not per request: the skill markdown never changes
  // while the process is running.
  const instructions = stripFrontMatter(deps.skillMarkdown).trim();
  const principals = new WeakMap<FastifyRequest, Principal>();
  app.route({
    method: 'POST',
    url: MCP_PATH,
    bodyLimit: MCP_BODY_LIMIT,
    onRequest: async (req) => {
      principals.set(req, await authenticateRequest(deps.auth, req, deps.rateLimits.signIn));
    },
    handler: async (req, reply) => {
      const fwd: Forward = { authorization: req.headers.authorization ?? '', client: firstHeader(req.headers[CLIENT_HEADER]), ip: req.ip };
      const p = principals.get(req);
      const scope = p?.projectId;
      const asked = firstHeader(req.headers['x-meetless-project']) ?? (typeof (req.query as Record<string, unknown> | undefined)?.project === 'string' ? String((req.query as Record<string, unknown>).project) : null);
      const pid = scope ?? (asked && asked.trim() ? asked.trim().slice(0, 100) : null);
      const def = pid ? { id: pid, name: deps.service.current.projects[pid]?.name ?? null } : null;
      const server = mcpServerFor(app, fwd, instructions, scope && deps.cc ? { projectId: scope, manager: deps.cc } : null, p?.readOnly === true, def);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      reply.hijack();
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        transport.close().catch(() => undefined);
        server.close().catch(() => undefined);
      };
      reply.raw.on('close', close);
      try {
        await server.connect(transport);
        await transport.handleRequest(req.raw, reply.raw, req.body);
      } catch (e) {
        req.log.error(e);
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { 'content-type': 'application/json' });
          reply.raw.end(JSON.stringify({ error: { code: 'INTERNAL' } }));
        } else {
          reply.raw.end();
        }
        close();
      }
    },
    errorHandler: async (err, req, reply) => {
      const out = errorResponse(err);
      if (out.status >= 500) req.log.error(err);
      for (const [k, v] of Object.entries(out.headers ?? {})) reply.header(k, v);
      return reply.code(out.status).send(out.body);
    },
  });
  app.get(MCP_PATH, methodNotAllowed);
  app.delete(MCP_PATH, methodNotAllowed);
}
