/** The 选截止 sheet's shortcuts and picks (every need gets a date when it comes in, 2026-11-29). */
import type { Id, IsoDate } from '@meetless/core';

/** Attach to an existing deadline, or make a new one on `due` (title editable). */
export type DuePick = { kind: 'round'; roundId: Id; due: IsoDate } | { kind: 'new'; due: IsoDate; title: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);

export type ShortcutKey = 'today' | 'tomorrow' | 'friday' | 'nextFriday' | 'monday' | 'monthEnd' | 'nextMonthEnd';

const MS_DAY = 86_400_000;

/**
 * 今天 / 明天 / 本周五 (下周五 once this week's Friday has passed: Saturday, Sunday) / 下周一 / 月底
 * (下月底 when this month's end repeats another shortcut or is within 3 days), from `today`.
 */
export function dueShortcuts(today: IsoDate): { key: ShortcutKey; due: IsoDate }[] {
  const t = new Date(`${today}T12:00:00Z`);
  const add = (n: number) => {
    const d = new Date(t);
    d.setUTCDate(d.getUTCDate() + n);
    return iso(d);
  };
  const dow = t.getUTCDay();
  const pastFriday = dow === 6 || dow === 0;
  const out: { key: ShortcutKey; due: IsoDate }[] = [
    { key: 'today', due: today },
    { key: 'tomorrow', due: add(1) },
    { key: pastFriday ? 'nextFriday' : 'friday', due: add((5 - dow + 7) % 7) },
    { key: 'monday', due: add((1 - dow + 7) % 7 || 7) },
  ];
  const end = iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0, 12)));
  const near = (Date.parse(`${end}T12:00:00Z`) - t.getTime()) / MS_DAY <= 3;
  if (near || out.some((o) => o.due === end)) out.push({ key: 'nextMonthEnd', due: iso(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 2, 0, 12))) });
  else out.push({ key: 'monthEnd', due: end });
  // Earliest first; one chip per date, keeping the more meaningful label.
  const rank: Record<ShortcutKey, number> = { today: 0, tomorrow: 1, friday: 2, nextFriday: 2, monday: 3, monthEnd: 4, nextMonthEnd: 4 };
  const byDay = new Map<IsoDate, { key: ShortcutKey; due: IsoDate }>();
  for (const o of out) {
    const had = byDay.get(o.due);
    if (!had || rank[o.key] < rank[had.key]) byDay.set(o.due, o);
  }
  return [...byDay.values()].sort((x, y) => (x.due < y.due ? -1 : x.due > y.due ? 1 : 0));
}
