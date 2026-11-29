/** The reading aids kept per context item: blocks (paragraphs), a TOC, AI key points and passage → need anchors. */
export interface DigestBlock {
  id: string;
  kind: 'h' | 'p' | 'quote';
  level?: number;
  text: string;
  offset: number;
  needIds?: string[];
}

const MAX_BLOCKS = 400;

/** Paragraphs split on blank lines; `#` lines are headings, `>` lines quotes; offsets into the text. */
export function blocksOf(text: string): DigestBlock[] {
  const out: DigestBlock[] = [];
  const re = /[^\n](?:[^\n]|\n(?!\s*\n))*/g;
  for (const m of text.matchAll(re)) {
    if (out.length >= MAX_BLOCKS) break;
    const raw = m[0]!;
    const t = raw.trim();
    if (!t) continue;
    const offset = (m.index ?? 0) + raw.indexOf(t[0]!);
    const h = /^(#{1,6})\s+(.*)$/.exec(t);
    if (h && !t.includes('\n')) out.push({ id: `b${out.length + 1}`, kind: 'h', level: h[1]!.length, text: h[2]!.trim(), offset });
    else if (t.startsWith('>')) out.push({ id: `b${out.length + 1}`, kind: 'quote', text: t.replace(/^>\s?/gm, '').slice(0, 4000), offset });
    else out.push({ id: `b${out.length + 1}`, kind: 'p', text: t.slice(0, 4000), offset });
  }
  return out;
}

export const DIGEST_PROMPT = `You read one context document of a project and return JSON:
{"points":[{"text":"<one key point, Simplified Chinese, at most 40 characters>","block":"<id of the block it comes from>","needs":["<need code>"]}],
 "anchors":[{"block":"<block id>","needs":["<need code>"]}]}
points: the 3 to 5 most important points of the document. anchors: only blocks that clearly bear on a listed need (at most 20).
Use only the given block ids and need codes. No dot symbols. Plain text.`;
