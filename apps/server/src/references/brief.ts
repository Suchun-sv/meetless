/** The project's 上下文简报 [0]: four fixed sections, each with its own text and who wrote it last. */
export const BRIEF_SECTIONS = [
  { key: 'background', title: '背景', words: /背景|background/i },
  { key: 'constraints', title: '约束', words: /约束|限制|constraint/i },
  { key: 'decisions', title: '关键决定', words: /决定|决策|decision/i },
  { key: 'status', title: '当前状态', words: /状态|进展|现状|status|progress/i },
] as const;

export type BriefKey = (typeof BRIEF_SECTIONS)[number]['key'];

export interface BriefSection {
  key: BriefKey;
  text: string;
  userId: string;
  agent: string | null;
  at: string;
}

export function renderBrief(sections: BriefSection[]): string {
  const lines = ['# 项目上下文简报', ''];
  for (const s of BRIEF_SECTIONS) {
    const x = sections.find((y) => y.key === s.key);
    lines.push(`## ${s.title}`, '', (x?.text ?? '').trim() || '（未填写）', '');
  }
  return `${lines.join('\n').trim()}\n`;
}

/**
 * Markdown split into the four sections by its headings (a heading naming 背景 / 约束 / 决定 / 状态 starts
 * that section; other headings stay inside). `clean` is false when nothing matched or text sat before the
 * first section heading (then that text goes to 背景).
 */
export function parseBrief(text: string): { sections: Record<BriefKey, string>; clean: boolean } {
  const out: Record<BriefKey, string[]> = { background: [], constraints: [], decisions: [], status: [] };
  let cur: BriefKey | null = null;
  let stray = false;
  let matched = 0;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      const hit = BRIEF_SECTIONS.find((s) => s.words.test(h[1]!));
      if (hit) {
        cur = hit.key;
        matched++;
        continue;
      }
      // The document's own title line is not content.
      if (cur === null && /简报|brief/i.test(h[1]!)) continue;
    }
    if (cur === null) {
      if (line.trim()) stray = true;
      out.background.push(line);
    } else out[cur].push(line);
  }
  const sections = Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').trim().replace(/^（未填写）$/, '')])) as Record<BriefKey, string>;
  return { sections, clean: matched > 0 && !stray };
}

/** [n] numbers (not [0]) and need codes (N3, H2) a section mentions. */
export function citations(text: string): { refs: number[]; codes: string[] } {
  const refs = [...new Set([...text.matchAll(/\[(\d{1,4})\]/g)].map((m) => Number(m[1])).filter((n) => n > 0))];
  const codes = [...new Set([...text.matchAll(/\b([NH]p?\d{1,4})\b/g)].map((m) => m[1]!))];
  return { refs, codes };
}
