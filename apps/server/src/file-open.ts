import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 「在工作区打开」 (2026-12-12): a signed link to one file (a PDF, an image) for a workspace tab, which
 * cannot send the user's token. The link names the user and the blob and lasts 30 days; serving it
 * checks again that the user may still read the blob. The secret is kept in the data dir, so links
 * survive a restart.
 */
const TTL_MS = 30 * 24 * 3600_000;
export interface OpenTicket {
  u: string;
  h: string;
  exp: number;
}
export class FileOpenTickets {
  private readonly secret: Buffer;
  constructor(dataDir: string) {
    const f = join(dataDir, 'file-open.key');
    if (existsSync(f)) this.secret = readFileSync(f);
    else {
      mkdirSync(dataDir, { recursive: true });
      this.secret = randomBytes(32);
      writeFileSync(f, this.secret, { mode: 0o600 });
    }
  }
  issue(userId: string, hash: string): string {
    const p = Buffer.from(JSON.stringify({ u: userId, h: hash, exp: Date.now() + TTL_MS } satisfies OpenTicket)).toString('base64url');
    return `${p}.${createHmac('sha256', this.secret).update(p).digest('base64url')}`;
  }
  verify(t: string): OpenTicket | null {
    const [p, sig, extra] = t.split('.');
    if (!p || !sig || extra !== undefined) return null;
    const want = Buffer.from(createHmac('sha256', this.secret).update(p).digest('base64url'));
    const got = Buffer.from(sig);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    try {
      const v = JSON.parse(Buffer.from(p, 'base64url').toString('utf8')) as OpenTicket;
      return typeof v.u === 'string' && typeof v.h === 'string' && typeof v.exp === 'number' && v.exp > Date.now() ? v : null;
    } catch {
      return null;
    }
  }
}
/** Types shown in the page itself; anything else downloads. */
export const INLINE_TYPES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const byDir = new Map<string, FileOpenTickets>();
/** One issuer per data dir (the route and the API handler share it). */
export function fileOpenTickets(dataDir: string): FileOpenTickets {
  let t = byDir.get(dataDir);
  if (!t) byDir.set(dataDir, (t = new FileOpenTickets(dataDir)));
  return t;
}
