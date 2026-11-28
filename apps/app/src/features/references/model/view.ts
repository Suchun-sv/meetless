import type { Id, State } from '@meetless/core';
import type { MessageKey } from '@meetless/i18n';
import type { Reference, ReferenceKind } from './types';

export const KIND_ORDER: readonly ReferenceKind[] = ['doc', 'link', 'repo'];
export const KIND_KEY: Record<ReferenceKind, MessageKey> = { doc: 'ref.kind.doc' as MessageKey, link: 'ref.kind.link' as MessageKey, repo: 'ref.kind.repo' as MessageKey };

/** Live references grouped by kind (文档 / 链接 / 仓库), each newest first; empty groups dropped. */
export function groupByKind(refs: readonly Reference[]): { kind: ReferenceKind; items: Reference[] }[] {
  return KIND_ORDER.map((kind) => ({ kind, items: refs.filter((r) => r.kind === kind).sort((a, b) => (a.addedAt < b.addedAt ? 1 : -1)) })).filter((g) => g.items.length > 0);
}

const FILE_WORD: [RegExp, string][] = [
  [/\.pdf$/i, 'PDF'],
  [/\.docx$/i, 'Word'],
  [/\.(md|markdown)$/i, 'Markdown'],
  [/\.txt$/i, 'TXT'],
];

/** The source words after the title: file type and pages, the link's site and host, or the repo and where it lives. */
export function sourceParts(r: Reference, t: (k: MessageKey, p?: Record<string, string | number>) => string): string[] {
  if (r.doc) {
    const word = FILE_WORD.find(([re]) => re.test(r.doc!.fileName))?.[1] ?? r.doc.mediaType;
    return [word, r.doc.pages ? t('ref.pages' as MessageKey, { n: r.doc.pages }) : null].filter((x): x is string => !!x);
  }
  if (r.link) {
    const site = r.link.site === 'web' ? t('ref.site.web' as MessageKey) : r.link.site === 'notion' ? 'Notion' : r.link.site === 'overleaf' ? 'Overleaf' : 'GitHub';
    let host = '';
    try {
      host = new URL(r.link.url).host.replace(/^www\./, '');
    } catch {
      host = r.link.url;
    }
    return r.link.site === 'web' ? [host] : [site];
  }
  if (r.repo) return [r.repo.source === 'github' ? 'GitHub' : t('ref.localPath' as MessageKey), r.repo.source === 'github' ? (r.repo.url ?? '').replace(/^https:\/\/github\.com\//, '') : r.repo.path];
  return [];
}

/** Linked need codes this viewer can see, in code order. */
export function needCodes(s: State, projectId: Id, r: Reference): { id: Id; code: string }[] {
  return r.needIds
    .map((id) => s.needs[id])
    .filter((n): n is NonNullable<typeof n> => !!n && n.projectId === projectId)
    .map((n) => ({ id: n.id, code: n.code }))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/** What the add sheet sends for a repo: a GitHub URL as `url`, anything else as a `path`. */
export function repoTarget(input: string): { url: string } | { path: string } {
  const v = input.trim();
  return /^https?:\/\//i.test(v) ? { url: v } : { path: v };
}

export const DOC_TYPES = ['.md', '.markdown', '.txt', '.pdf', '.docx', 'text/markdown', 'text/plain', 'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'] as const;
/** The server's blob cap (apps/server http.ts maxBlobBytes). */
export const MAX_DOC_MB = 200;
export const DOC_NAME = /\.(md|markdown|txt|pdf|docx)$/i;

export function mediaTypeFor(fileName: string): string {
  if (/\.pdf$/i.test(fileName)) return 'application/pdf';
  if (/\.docx$/i.test(fileName)) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (/\.(md|markdown)$/i.test(fileName)) return 'text/markdown';
  return 'text/plain';
}

type T = (k: MessageKey, p?: Record<string, string | number>) => string;

/** Newest-numbered last: the list reads like a bibliography, [1] first; unnumbered ones go last. */
export function bySeq(refs: readonly Reference[]): Reference[] {
  return [...refs].sort((a, b) => (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER) || (a.addedAt < b.addedAt ? -1 : 1));
}

export function sizeText(t: T, bytes: number): string | null {
  if (!bytes) return null;
  if (bytes < 1024 * 1024) return t('ref.kb' as MessageKey, { n: Math.max(1, Math.round(bytes / 1024)) });
  return t('ref.mb' as MessageKey, { n: Math.round((bytes / 1024 / 1024) * 10) / 10 });
}

/** 「2 天前」「昨天」「3 周前」 from an ISO time, by calendar days before `today`. */
export function ago(t: T, iso: string, today: string): string {
  const days = Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${iso.slice(0, 10)}T00:00:00Z`)) / 86_400_000));
  if (days === 0) return t('ref.ago.today' as MessageKey);
  if (days === 1) return t('ref.ago.yesterday' as MessageKey);
  if (days < 14) return t('ref.ago.days' as MessageKey, { n: days });
  if (days < 60) return t('ref.ago.weeks' as MessageKey, { n: Math.round(days / 7) });
  return t('ref.ago.months' as MessageKey, { n: Math.round(days / 30) });
}

/** R2's second line: kind, then for a doc its type, size, pages, where it came from and the day; a link its site and address; a repo its path, branch and short commit. */
export function metaParts(r: Reference, t: T, fmtDay: (d: string) => string, opts: { repoBranch?: boolean } = {}): string[] {
  const kind = t(`ref.one.${r.kind}` as MessageKey);
  if (r.doc) {
    const word = FILE_WORD.find(([re]) => re.test(r.doc!.fileName))?.[1] ?? null;
    return [kind, word, sizeText(t, r.doc.size), r.doc.pages ? t('ref.pages' as MessageKey, { n: r.doc.pages }) : null, r.via ? t(`ref.via.${r.via}` as MessageKey) : null, fmtDay(r.addedAt.slice(0, 10))].filter((x): x is string => !!x);
  }
  if (r.link) {
    const site = r.link.site === 'web' ? null : r.link.site === 'notion' ? 'Notion' : r.link.site === 'overleaf' ? 'Overleaf' : 'GitHub';
    return [kind, site, r.link.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')].filter((x): x is string => !!x);
  }
  if (r.repo) {
    const where = r.repo.source === 'github' ? (r.repo.url ?? '').replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/, '') : r.repo.path;
    if (opts.repoBranch === false) return [kind, where];
    return [kind, where, r.repo.branch ? t('ref.branch' as MessageKey, { b: r.repo.branch }) : null, r.repo.commit?.sha.slice(0, 7) ?? null].filter((x): x is string => !!x);
  }
  return [kind];
}
