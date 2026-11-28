import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { InboxStep } from '@meetless/api';
import type { CcConfig } from '../cc/config';
import { ccChildEnv } from '../cc/manager';

/**
 * The inbox's analysis by Claude Code (sonnet) in the user's own folder `<cc home>/_inbox/<userId>/`:
 * the material as files, the user's projects as a digest, and the meetless MCP with a read-only token.
 * Nothing else: no shell, no web, no edits, so no approval is ever asked. The answer is one JSON
 * object, checked by the caller like DeepSeek's.
 */

export const READ_TOOLS = ['list_projects', 'list_needs', 'search', 'get_need_context', 'read_artifact'].map((t) => `mcp__meetless__${t}`);
const DENIED = ['Bash', 'WebFetch', 'WebSearch', 'Edit', 'Write', 'NotebookEdit', 'Task', 'mcp__meetless__record_work', 'mcp__meetless__propose_need', 'mcp__meetless__set_verdict'];
export const CC_TIMEOUT_MS = 90_000;

export interface ClaudeRun {
  ok: boolean;
  /** Why it failed: 'timeout' | 'limit' | 'error' | 'invalid'. */
  reason?: string;
  json?: Record<string, unknown>;
  ms: number;
  costUsd?: number;
  usage?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** The account's weekly quota as the run saw it (0..1). */
  utilization?: number;
}

const PROMPT = (today: string, files: string[]) => `You analyse one piece of material the user dropped into their Meetless inbox. Today is ${today}.
Files in this folder: ${files.join(', ')}. projects.md lists the user's projects, their deadlines and needs (codes like N3).
Read the material, then decide which project each item belongs to. Use the meetless tools only if projects.md is not enough.
Work fast: a few tool calls at most.

Answer with one JSON object and nothing else:
{"summary":"<one Chinese sentence, at most 80 characters>",
 "items":[{"type":"need"|"hyp"|"rev","text":"<the work item, Chinese, short>","due":"YYYY-MM-DD"|null,"quote":"<the exact sentence of the material it comes from>",
           "projectId":"<project id>"|null,"duplicateOf":"<need code>"|null,"revises":"<need code>"|null,"dueConflict":"<need code>"|null,"umbrella":true|false}],
 "candidates":[{"projectId":"<id>","reason":"<one short Chinese sentence>","bold":["<keyword or need code in the reason>"]}],
 "newProject":null|{"name":"<short Chinese name>","reason":"<one Chinese sentence>","firstRound":{"title":"<deadline title>","due":"YYYY-MM-DD"|null,"quote":"<sentence>"|null}},
 "nature":"need"|"reference",
 "reference":null|{"title":"<short title>","purpose":"<what it is for in that project, Chinese, at most 30 characters>","needs":[{"code":"<need code of the suggested project>","reason":"<short Chinese reason>"}]}}
Rules:
- items: things someone must do or check (need), or a claim to test (hyp). At most 8.
- due: only when the item's own sentence names a date or deadline (resolve relative dates against today); otherwise null.
- quote: copy the sentence from the material exactly.
- candidates: best first, at most 3, only clearly matching projects. newProject only when none fits (then candidates is [] and every projectId is null).
- nature: "reference" when the material is mainly something to consult (a paper, documentation, a spec or background notes, a link, a code repo) rather than work to do; then fill reference (needs: existing needs of the first candidate project it helps with, at most 5) and still list items only for concrete work in it (may be []). Otherwise "need" and reference null.
- umbrella: true for the one item that is the overall task the other items are steps of (at most one); false otherwise.
- duplicateOf: same work as an existing need of that project. revises: changes an existing need. dueConflict: same work, different deadline.
- Never invent ids or codes. No dot symbols in text.`;

/** The material, the projects digest and (for an image) the picture with its OCR text, in a fresh subfolder. */
export function stageFiles(dir: string, materialId: string, text: string, projects: string, image: string | null, imageExt: string): { cwd: string; files: string[] } {
  const cwd = join(dir, materialId);
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(cwd, { recursive: true });
  const files: string[] = [];
  writeFileSync(join(cwd, 'projects.md'), `${projects}\n`);
  files.push('projects.md');
  if (image) {
    copyFileSync(image, join(cwd, `material.${imageExt}`));
    files.push(`material.${imageExt}`);
    writeFileSync(join(cwd, 'ocr.txt'), `${text}\n`);
    files.push('ocr.txt (text recognised in the image)');
  } else {
    writeFileSync(join(cwd, 'material.txt'), `${text}\n`);
    files.push('material.txt');
  }
  return { cwd, files };
}

/** The folder's own settings and the MCP config with the user's read-only token. */
export function writeFolderConfig(dir: string, mcpUrl: string, token: string): void {
  mkdirSync(join(dir, '.claude'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'settings.json'), `${JSON.stringify({ permissions: { allow: ['Read(./**)', ...READ_TOOLS], deny: DENIED, defaultMode: 'default' } }, null, 2)}\n`);
  writeFileSync(join(dir, '.mcp.json'), `${JSON.stringify({ mcpServers: { meetless: { type: 'http', url: mcpUrl, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)}\n`, { mode: 0o600 });
}

/** A tool call as B2 shows it. */
function stepOf(id: string, name: string, input: Record<string, unknown>, projectName: (id: string) => string | null, at: string): InboxStep {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  let summary = '';
  let stage: InboxStep['stage'] = 'checking';
  if (name === 'Read') {
    summary = basename(str(input.file_path));
    stage = 'reading';
  } else if (name === 'mcp__meetless__list_projects') {
    summary = '你的项目';
    stage = 'routing';
  } else if (name === 'mcp__meetless__list_needs') {
    summary = projectName(str(input.projectId)) ?? str(input.projectId);
  } else if (name === 'mcp__meetless__search') summary = str(input.q);
  else if (name === 'mcp__meetless__get_need_context') summary = str(input.code) || str(input.link);
  else summary = Object.values(input).filter((v) => typeof v === 'string').join(' ').slice(0, 60);
  return { id, tool: name, summary: summary.slice(0, 80), stage, ok: null, at };
}

export function stageText(s: InboxStep): string {
  if (s.tool === 'Read') return `读取 ${s.summary}`;
  if (s.tool.endsWith('list_projects')) return '查看你的项目';
  if (s.tool.endsWith('list_needs')) return `查看 ${s.summary} 的需求`;
  if (s.tool.endsWith('search')) return `搜索 ${s.summary}`;
  if (s.tool.endsWith('get_need_context')) return `查看需求 ${s.summary}`;
  return `${s.tool.replace(/^mcp__meetless__/, '')} ${s.summary}`.trim();
}

/** The first JSON object in the reply (inside a code fence or not). */
function jsonOf(text: string): Record<string, unknown> | null {
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fence ? fence[1]! : text;
  const a = body.indexOf('{');
  const b = body.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const j = JSON.parse(body.slice(a, b + 1)) as unknown;
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function runClaude(opts: {
  cfg: CcConfig;
  dir: string;
  cwd: string;
  files: string[];
  today: string;
  projectName: (id: string) => string | null;
  onStep: (step: InboxStep, done: boolean) => void;
  now: () => string;
}): Promise<ClaudeRun> {
  const t0 = Date.now();
  const args = [
    '-p',
    PROMPT(opts.today, opts.files),
    '--model',
    'sonnet',
    '--output-format',
    'stream-json',
    '--verbose',
    '--strict-mcp-config',
    '--mcp-config',
    join(opts.dir, '.mcp.json'),
    '--setting-sources',
    'project,local',
    '--allowedTools',
    ['Read', ...READ_TOOLS].join(','),
    '--disallowedTools',
    DENIED.join(','),
  ];
  return new Promise((resolve) => {
    const child = spawn(opts.cfg.claudeBin, args, { cwd: opts.cwd, env: ccChildEnv(opts.cfg), stdio: ['ignore', 'pipe', 'pipe'] });
    const out: ClaudeRun = { ok: false, ms: 0 };
    const steps = new Map<string, InboxStep>();
    let settled = false;
    let buf = '';
    let stderr = '';
    const finish = (r: Partial<ClaudeRun>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (child.exitCode === null) child.kill('SIGTERM');
      resolve({ ...out, ...r, ms: Date.now() - t0 });
    };
    const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), CC_TIMEOUT_MS);
    const line = (l: string) => {
      let e: Record<string, unknown>;
      try {
        e = JSON.parse(l) as Record<string, unknown>;
      } catch {
        return;
      }
      if (e.type === 'rate_limit_event') {
        const u = (e.rate_limit_info as { utilization?: unknown } | undefined)?.utilization;
        if (typeof u === 'number') out.utilization = u;
      } else if (e.type === 'assistant') {
        for (const b of ((e.message as { content?: unknown[] })?.content ?? []) as { type?: string; id?: string; name?: string; input?: Record<string, unknown> }[]) {
          if (b.type === 'tool_use' && b.id && b.name) {
            const s = stepOf(b.id, b.name, b.input ?? {}, opts.projectName, opts.now());
            steps.set(b.id, s);
            opts.onStep(s, false);
          }
        }
      } else if (e.type === 'user') {
        for (const b of ((e.message as { content?: unknown[] })?.content ?? []) as { type?: string; tool_use_id?: string; is_error?: boolean }[]) {
          const s = b.type === 'tool_result' && b.tool_use_id ? steps.get(b.tool_use_id) : undefined;
          if (s) {
            s.ok = !b.is_error;
            opts.onStep(s, true);
          }
        }
      } else if (e.type === 'result') {
        out.costUsd = typeof e.total_cost_usd === 'number' ? e.total_cost_usd : undefined;
        const u = e.usage as Record<string, unknown> | undefined;
        const n = (v: unknown) => (typeof v === 'number' ? v : 0);
        if (u) out.usage = { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens) };
        const text = String(e.result ?? '');
        if (e.is_error) return finish({ ok: false, reason: /limit|quota|usage|rate/i.test(`${text} ${String(e.subtype ?? '')}`) ? 'limit' : 'error' });
        const json = jsonOf(text);
        finish(json ? { ok: true, json } : { ok: false, reason: 'invalid' });
      }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d: string) => {
      buf += d;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (l.trim()) line(l);
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d: string) => {
      stderr = (stderr + d).slice(-1000);
    });
    child.on('error', () => finish({ ok: false, reason: 'error' }));
    child.on('close', () => finish({ ok: false, reason: /limit|quota/i.test(stderr) ? 'limit' : 'error' }));
  });
}
