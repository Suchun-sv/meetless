import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { currentDeadline, type Artifact, type Id, type Input, type Project, type Round, type State } from '@meetless/core';
import { MCP_TOOLS } from '@meetless/api';
import type { BlobFiles } from '../blobs';
import { needCodes, whereOf, type LiveReference } from '../references/context';

/**
 * What a project's folder holds for its Claude Code session (all regenerated from the state, so
 * they are never edited by hand): CLAUDE.md, .claude/settings.json, materials/, the repo/ link,
 * and once the owner has started a session, .mcp.json and .meetless/session.json.
 */

const short = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 6);

/** Letters, digits, `-` and `_` only (so the folder is safe in a shell command), plus a stable suffix from the id. */
export function slugFor(name: string, projectId: Id): string {
  const base = name
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'project'}-${short(projectId)}`;
}

/** Writes `content` unless the file already holds exactly that. */
export function writeIfChanged(file: string, content: string | Buffer, mode?: number): boolean {
  const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  try {
    if (readFileSync(file).equals(data)) return false;
  } catch {
    // missing: write it
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data, mode === undefined ? undefined : { mode });
  if (mode !== undefined) chmodSync(file, mode);
  return true;
}

const roundsOf = (s: State, projectId: Id): Round[] =>
  Object.values(s.rounds)
    .filter((r) => r.projectId === projectId)
    .sort((a, b) => a.n - b.n);

const STATUS: Record<Round['status'], string> = { planned: '未开始', current: '进行中', delivered: '已交付' };

/** CLAUDE.md: the project as the owner sees it, the rules, and where live status comes from. */
export function claudeMd(s: State, p: Project, refs: LiveReference[] = []): string {
  const rounds = roundsOf(s, p.id);
  const current = currentDeadline(s, p.id);
  const members = p.memberIds.map((id) => s.users[id]?.displayName ?? id);
  const lines = [
    `# ${p.name}`,
    '',
    '这是 Meetless 项目的工作区。这个文件由 Meetless 生成，每次项目变化都会重写，不要手改。',
    '',
    '## 项目',
    `- 项目 ID：${p.id}（调用 meetless MCP 工具时用它）`,
    `- 目标：${p.description.trim() || '（未填写）'}`,
    `- 当前截止：${current ? `${current.title}，${current.due}` : '（没有进行中的截止）'}`,
  ];
  const others = rounds.filter((r) => r !== current);
  if (others.length) {
    lines.push('- 其他截止：');
    for (const r of others) lines.push(`  - ${r.title}，${r.span ? `${r.start} 到 ${r.due}，时间段` : r.due}，${STATUS[r.status]}`);
  }
  lines.push(`- 成员：${members.join('、') || '（无）'}`);
  lines.push(
    '',
    '## 规则',
    '- 默认用中文回答。',
    '- `repo/` 是只读的代码仓库：可以读，不要修改其中任何文件。',
    '- `context/` 是项目的上下文资料（文档原件和文字、整理版、链接、只读仓库）：用 meetless MCP 的 context 工具读写（list_context、read_context、edit_context_text 等），不要直接改这个文件夹。',
    '- 运行 shell 命令或访问网络之前先说明要做什么；这些操作需要项目负责人批准。',
    '- 不要修改 `.claude/`、`.mcp.json`、`.meetless/`。',
    '',
    '## 资料',
    '- `materials/` 里是导出的输入和产物（文本，以及有原件时的原件），可能不是最新的。',
    '- 先 Read `materials/INDEX.md` 看有哪些文件，不要直接 Read 目录（这个会话没有 Glob 工具）。',
    '- 需求、交接、待确认等实时状态，调用 meetless MCP 工具（list_needs、get_need_context、search、read_artifact 等），不要只看 materials。',
    '',
  );
  if (refs.length) {
    lines.push('## 上下文', '- 目录在 `context/INDEX.md`。提到上下文时用它的编号，例如「见 [2]」。', ...(refs.some((x) => x.ref.brief) ? ['- 先读 [0] 项目上下文简报（read_context n=0）。'] : []));
    for (const { ref } of refs) {
      const codes = needCodes(s, ref);
      const at = ref.brief ? 'read_context n=0' : ref.kind === 'repo' ? `context/${refName(ref)}/（只读仓库）` : ref.kind === 'doc' ? `context/docs/${docBase(ref)}` : whereOf(ref);
      lines.push(`- [${ref.seq}] ${ref.title}（${ref.kind === 'doc' ? '文档' : ref.kind === 'link' ? '链接' : '仓库'}）${ref.purpose ? `：${ref.purpose}` : ''}；${at}${codes.length ? `；关联 ${codes.join('、')}` : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * The middle permission setting: reads and edits inside the folder and the meetless MCP are
 * allowed; the repo and the session's own files are never edited; everything else (Bash, the
 * web, files outside the folder) asks, which `--permission-prompt-tool` turns into an approval.
 */
export function settingsJson(repoPath: string | null, refRepos: string[] = []): string {
  // Claude Code matches file paths on Read and Edit rules only; Edit covers Write and NotebookEdit.
  // Every meetless tool by name: the server-wide `mcp__meetless` rule did not stop them asking.
  const allow = ['Read(./**)', 'Edit(./**)', 'mcp__meetless', ...MCP_TOOLS.map((t) => `mcp__meetless__${t}`)];
  const deny = ['Edit(./repo/**)', 'Edit(./context/**)', 'Edit(./references/**)', 'Edit(./.claude/**)', 'Edit(./.mcp.json)', 'Edit(./.meetless/**)'];
  for (const p of refRepos) {
    // A reference repo: read through its link or its real path, never edited.
    allow.push(`Read(/${p}/**)`);
    deny.push(`Edit(/${p}/**)`);
  }
  if (repoPath) {
    // The link's target too, however the tools resolve it.
    allow.push(`Read(/${repoPath}/**)`);
    deny.push(`Edit(/${repoPath}/**)`);
  }
  // Every shell command and web access asks, even ones Claude Code would treat as read-only (ls, cat).
  const ask = ['Bash', 'WebFetch', 'WebSearch'];
  return `${JSON.stringify({ permissions: { allow, deny, ask, defaultMode: 'default' } }, null, 2)}\n`;
}

export function mcpJson(url: string, token: string): string {
  return `${JSON.stringify({ mcpServers: { meetless: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)}\n`;
}

/**
 * `repo/`: a read-only view of the project's code repo. bindfs is not on this host, so it is a
 * symlink; the settings deny every edit under it (and its target) and Bash always asks.
 */
export function linkRepo(folder: string, repoPath: string | null): 'symlink' | 'none' {
  const link = join(folder, 'repo');
  let current: string | null = null;
  try {
    current = lstatSync(link).isSymbolicLink() ? readlinkSync(link) : '';
  } catch {
    current = null;
  }
  const ok = repoPath !== null && existsSync(repoPath) && statSync(repoPath).isDirectory();
  if (current !== null && (!ok || current !== repoPath)) rmSync(link, { recursive: current === '', force: true });
  if (!ok) return 'none';
  if (current !== repoPath) symlinkSync(repoPath!, link);
  return 'symlink';
}

/** A context repo's link name under context/ (never one of the folder's own names). */
export const refName = (r: { repo?: { name: string } }) => (['docs', 'INDEX.md', 'links.md'].includes(r.repo!.name) ? `repo-${r.repo!.name}` : r.repo!.name);
const docBase = (r: { id: string; title: string; doc?: { fileName: string } }) => {
  const ext = r.doc?.fileName.match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toLowerCase() ?? 'bin';
  return `${safe(r.title)}-${short(r.id)}.${ext}`;
};

/**
 * context/ (references/ links to it, the earlier name): document originals with their text, links.md, a read-only link per repo, and INDEX.md.
 * What is no longer a reference goes. Returns the real paths of the linked repos (for the settings).
 */
export function syncReferences(folder: string, s: State, refs: LiveReference[], blobs: BlobFiles): string[] {
  const root = join(folder, 'context');
  mkdirSync(root, { recursive: true });
  // The earlier name, kept as a link for sessions that remember it.
  const old = join(folder, 'references');
  try {
    if (!lstatSync(old).isSymbolicLink()) rmSync(old, { recursive: true, force: true });
  } catch {
    // not there
  }
  if (!existsSync(old)) symlinkSync('context', old);
  const want = new Set<string>();
  const repos: string[] = [];
  const index: string[] = ['# 上下文目录', '', '这些是项目的上下文资料。读写请用 meetless MCP 的 context 工具（这个文件夹只读）。'];
  const links: string[] = [];
  for (const { ref, text } of refs) {
    const codes = needCodes(s, ref);
    const tail = `${ref.purpose ? `：${ref.purpose}` : ''}${codes.length ? `（关联 ${codes.join('、')}）` : ''}`;
    if (ref.brief) {
      index.push(`- [0] 项目上下文简报：先读它（read_context n=0）`);
    } else if (ref.kind === 'doc' && ref.doc) {
      const base = docBase(ref);
      const src = blobs.path(ref.doc.blobHash);
      try {
        const st = statSync(src);
        const dest = join(root, 'docs', base);
        if (st.size <= MAX_COPY) {
          want.add(`docs/${base}`);
          if (!existsSync(dest) || statSync(dest).size !== st.size) {
            mkdirSync(dirname(dest), { recursive: true });
            copyFileSync(src, dest);
          }
        }
      } catch {
        // not held here
      }
      if (text && !/\.(md|txt)$/i.test(base)) {
        want.add(`docs/${base}.txt`);
        writeIfChanged(join(root, 'docs', `${base}.txt`), `${text}\n`);
      }
      index.push(`- [${ref.seq}] 文档 ${ref.title}${tail}：context/docs/${base}${text && !/\.(md|txt)$/i.test(base) ? `（文字版 context/docs/${base}.txt）` : ''}`);
    } else if (ref.kind === 'link' && ref.link) {
      links.push(`- [${ref.seq}] [${ref.title}](${ref.link.url})${tail}`);
      index.push(`- [${ref.seq}] 链接 ${ref.title}${tail}：${ref.link.url}（见 context/links.md）`);
    } else if (ref.kind === 'repo' && ref.repo) {
      const name = refName(ref);
      if (ref.repo.state === 'ready' && existsSync(ref.repo.path)) {
        want.add(name);
        repos.push(ref.repo.path);
        const link = join(root, name);
        let cur: string | null = null;
        try {
          cur = lstatSync(link).isSymbolicLink() ? readlinkSync(link) : '';
        } catch {
          cur = null;
        }
        if (cur !== null && cur !== ref.repo.path) rmSync(link, { recursive: cur === '', force: true });
        if (cur !== ref.repo.path) symlinkSync(ref.repo.path, link);
        index.push(`- [${ref.seq}] 仓库 ${ref.title}${tail}：context/${name}/（只读${ref.repo.branch ? `，${ref.repo.branch}` : ''}${ref.repo.commit ? `@${ref.repo.commit.sha}` : ''}）`);
      } else index.push(`- [${ref.seq}] 仓库 ${ref.title}${tail}：${ref.repo.state === 'cloning' ? '正在克隆' : '克隆失败'}`);
    }
  }
  if (links.length) {
    want.add('links.md');
    writeIfChanged(join(root, 'links.md'), `# 上下文链接\n\n${links.join('\n')}\n`);
  }
  want.add('INDEX.md');
  writeIfChanged(join(root, 'INDEX.md'), `${index.join('\n')}${refs.length ? '' : '\n\n暂时没有上下文资料。'}\n`);
  // Stale entries: files under docs/, old links (never following a repo link into its target).
  for (const d of readdirSync(root, { withFileTypes: true })) {
    if (d.name === 'docs' && d.isDirectory()) {
      for (const f of readdirSync(join(root, 'docs'))) if (!want.has(`docs/${f}`)) rmSync(join(root, 'docs', f), { force: true });
    } else if (!want.has(d.name)) rmSync(join(root, d.name), { recursive: !d.isSymbolicLink(), force: true });
  }
  return repos;
}

const safe = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}._ -]+/gu, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || 'untitled';

const EXT: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/msword': '.doc',
  'application/zip': '.zip',
  'text/markdown': '.md',
  'text/plain': '.txt',
  'image/png': '.png',
  'image/jpeg': '.jpg',
};
const MAX_COPY = 100 * 1024 * 1024;

function inputText(i: Input): string {
  const from = i.from as unknown as { name?: string; userId?: string } | null;
  const head = [`# ${i.title}`, '', `- 日期：${i.date}`, `- 类型：${i.kind}${i.scene ? `，${i.scene}` : ''}`];
  if (from?.name || from?.userId) head.push(`- 来自：${from.name ?? from.userId}`);
  if (i.summary) head.push('', `摘要：${i.summary}`);
  return `${[...head, '', ...i.body.map((b) => b.text)].join('\n\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

function artifactReadme(s: State, a: Artifact): string {
  const needs = a.needIds.map((id) => s.needs[id]?.code).filter(Boolean);
  const lines = [`# ${a.title}`, '', `- 类型：${a.kind}`, `- 位置：${a.where}`];
  if (a.url) lines.push(`- 链接：${a.url}`);
  if (needs.length) lines.push(`- 关联需求：${needs.join('、')}`);
  lines.push('', '## 版本');
  for (const v of [...a.versions].reverse()) lines.push(`- ${v.label}，${v.date}${v.note ? `：${v.note}` : ''}${v.url ? `（${v.url}）` : ''}`);
  return `${lines.join('\n')}\n`;
}

/**
 * materials/: every input and artifact the owner can see, as text, plus original files where the
 * server holds them. Files no longer part of the set are removed. Returns how many files changed.
 */
export function syncMaterials(folder: string, s: State, projectId: Id, blobs: BlobFiles): number {
  const root = join(folder, 'materials');
  const want = new Set<string>();
  let changed = 0;
  const put = (rel: string, content: string) => {
    want.add(rel);
    if (writeIfChanged(join(root, rel), content)) changed++;
  };
  const copy = (rel: string, hash: string) => {
    const src = blobs.path(hash);
    try {
      const st = statSync(src);
      if (st.size > MAX_COPY) return;
      want.add(rel);
      const dest = join(root, rel);
      if (existsSync(dest) && statSync(dest).size === st.size) return;
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(src, dest);
      changed++;
    } catch {
      // not held here
    }
  };
  for (const i of Object.values(s.inputs)) {
    if (i.projectId !== projectId || i.removed) continue;
    const base = `${i.date}-${safe(i.title.replace(/\.(md|txt)$/i, ''))}-${short(i.id)}`;
    put(`inputs/${base}.md`, inputText(i));
    if (i.blobHash && !['md', 'txt', 'paste'].includes(i.kind)) copy(`inputs/originals/${base}.${/^[a-z0-9]{1,5}$/.test(i.kind) ? i.kind : 'bin'}`, i.blobHash);
  }
  for (const a of Object.values(s.artifacts)) {
    if (a.projectId !== projectId) continue;
    const dir = `artifacts/${safe(a.title)}-${short(a.id)}`;
    put(`${dir}/README.md`, artifactReadme(s, a));
    const v = [...a.versions].reverse().find((x) => x.blobHash);
    if (v?.blobHash) {
      const ext = (v.mediaType && EXT[v.mediaType]) || '';
      copy(`${dir}/${safe(v.label)}-${short(v.id)}${ext}`, v.blobHash);
      if (v.derived?.texts?.length) put(`${dir}/${safe(v.label)}-${short(v.id)}.txt`, `${v.derived.texts.join('\n\n')}\n`);
    }
  }
  // Always there: the list of files, since a session cannot list a folder without asking (no Glob, Bash asks).
  const files = [...want].sort();
  put(
    'INDEX.md',
    files.length
      ? `# 材料目录\n\n${files.map((f) => `- materials/${f}`).join('\n')}\n`
      : '# 材料目录\n\n暂时没有导出的材料。\n',
  );
  const walk = (dir: string): string[] => {
    try {
      return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
    } catch {
      return [];
    }
  };
  for (const f of walk(root)) {
    if (!want.has(relative(root, f))) {
      rmSync(f, { force: true });
      changed++;
    }
  }
  return changed;
}
