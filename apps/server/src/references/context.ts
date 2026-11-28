import type { Reference } from '@meetless/api';
import { snippet, tokens, type State } from '@meetless/core';

export interface LiveReference {
  ref: Reference;
  text: string | null;
}

const KIND_ZH: Record<Reference['kind'], string> = { doc: '文档', link: '链接', repo: '仓库' };
const KIND_EN: Record<Reference['kind'], string> = { doc: 'document', link: 'link', repo: 'repo' };

/** Codes of the linked needs the view still holds. */
export function needCodes(s: State, r: Reference): string[] {
  return r.needIds.flatMap((id) => (s.needs[id] ? [s.needs[id]!.code] : []));
}

/** Where it is: the URL, the server path of a repo, or the file name. */
export function whereOf(r: Reference): string {
  if (r.repo) return `${r.repo.url ?? r.repo.path}${r.repo.branch ? ` ${r.repo.branch}` : ''}${r.repo.commit ? `@${r.repo.commit.sha}` : ''}${r.repo.state !== 'ready' ? ` (${r.repo.state})` : ''}`;
  return r.link?.url ?? r.doc?.fileName ?? '';
}

/** The references linked to a need, as a markdown section of its context (handoffs, get_need_context). */
export function needReferencesMarkdown(refs: LiveReference[], needId: string, zh: boolean): string {
  const mine = refs.filter((x) => x.ref.needIds.includes(needId));
  if (!mine.length) return '';
  const out = ['', `## ${zh ? `参考（${mine.length} 份）` : `References (${mine.length})`}`];
  for (const { ref, text } of mine) {
    const kind = (zh ? KIND_ZH : KIND_EN)[ref.kind];
    out.push(`- [${ref.seq}] **${ref.title}**（${kind}）${ref.purpose ? `：${ref.purpose}` : ''}`);
    const where = whereOf(ref);
    if (where) out.push(`  - ${zh ? '位置' : 'Where'}：${where}${ref.kind === 'repo' ? (zh ? '（只读）' : ' (read-only)') : ''}`);
    if (text) out.push(`  - ${zh ? '摘录' : 'Excerpt'}：${text.replace(/\s+/g, ' ').trim().slice(0, 400)}`);
  }
  return out.join('\n');
}

/**
 * For the project agent's model: a one-line list of every reference, and the passages of those that
 * share words with the question (at most `max`), each with its best-matching snippet.
 */
export function referenceBlocks(s: State, refs: LiveReference[], question: string, max = 4): { list: string[]; passages: { ref: Reference; body: string }[] } {
  const asked = new Set(tokens(question));
  const list = refs.slice(0, 15).map(({ ref }) => {
    const codes = needCodes(s, ref);
    return `reference [${ref.seq}] "${ref.title}" (${KIND_EN[ref.kind]}${ref.purpose ? `; purpose: ${ref.purpose}` : ''}${codes.length ? `; for ${codes.join(', ')}` : ''}; ${whereOf(ref)})`;
  });
  const scored = refs
    .map((x) => {
      const hay = `${x.ref.title} ${x.ref.purpose ?? ''} ${(x.text ?? '').slice(0, 50_000)}`;
      return { x, score: tokens(hay).filter((t) => asked.has(t)).length };
    })
    .filter((y) => y.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, max);
  const passages = scored.map(({ x }) => ({
    ref: x.ref,
    body: `reference [${x.ref.seq}] "${x.ref.title}"${x.ref.purpose ? ` (${x.ref.purpose})` : ''}: ${x.text ? snippet(x.text, asked, 600) : whereOf(x.ref)}`,
  }));
  return { list, passages };
}
