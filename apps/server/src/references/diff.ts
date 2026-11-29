/**
 * A unified diff of two texts by line (common head and tail trimmed, then an LCS); for very large
 * changes a whole-replace hunk. Plus how many lines were added and removed.
 */
export function lineDiff(before: string, after: string): { diff: string; added: number; removed: number } {
  if (before === after) return { diff: '', added: 0, removed: 0 };
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const ops: string[] = [];
  if (x.length * y.length > 4_000_000) {
    for (const l of x) ops.push(`-${l}`);
    for (const l of y) ops.push(`+${l}`);
  } else {
    const m = x.length;
    const n = y.length;
    const L: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (x[i] === y[j]) {
        ops.push(` ${x[i]}`);
        i++;
        j++;
      } else if (L[i + 1]![j]! >= L[i]![j + 1]!) ops.push(`-${x[i++]}`);
      else ops.push(`+${y[j++]}`);
    }
    while (i < m) ops.push(`-${x[i++]}`);
    while (j < n) ops.push(`+${y[j++]}`);
  }
  // Up to three lines of context on each side.
  const ctxBefore = a.slice(Math.max(0, head - 3), head).map((l) => ` ${l}`);
  const ctxAfter = a.slice(a.length - tail, Math.min(a.length, a.length - tail + 3)).map((l) => ` ${l}`);
  const removed = ops.filter((o) => o.startsWith('-')).length;
  const added = ops.filter((o) => o.startsWith('+')).length;
  const start = head - ctxBefore.length + 1;
  const header = `@@ -${start},${x.length + ctxBefore.length + ctxAfter.length} +${start},${y.length + ctxBefore.length + ctxAfter.length} @@`;
  return { diff: [header, ...ctxBefore, ...ops, ...ctxAfter].join('\n'), added, removed };
}

/** Line ops between two texts (LCS after trimming the common head and tail; very large changes as remove-all/add-all). */
export function lineOps(before: string, after: string): { op: ' ' | '+' | '-'; text: string }[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  const mid: { op: ' ' | '+' | '-'; text: string }[] = [];
  if (x.length * y.length > 4_000_000) {
    for (const l of x) mid.push({ op: '-', text: l });
    for (const l of y) mid.push({ op: '+', text: l });
  } else {
    const L: Uint32Array[] = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
    let i = 0;
    let j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) mid.push({ op: ' ', text: x[i++]! }), j++;
      else if (L[i + 1]![j]! >= L[i]![j + 1]!) mid.push({ op: '-', text: x[i++]! });
      else mid.push({ op: '+', text: y[j++]! });
    }
    while (i < x.length) mid.push({ op: '-', text: x[i++]! });
    while (j < y.length) mid.push({ op: '+', text: y[j++]! });
  }
  return [...a.slice(0, head).map((t) => ({ op: ' ' as const, text: t })), ...mid, ...a.slice(a.length - tail).map((t) => ({ op: ' ' as const, text: t }))];
}

/** The changed characters of a removed line and the added line that replaces it: [start, end) in each. */
function marksOf(a: string, b: string): { a: [number, number][]; b: [number, number][] } {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { a: a.length - s > p ? [[p, a.length - s]] : [], b: b.length - s > p ? [[p, b.length - s]] : [] };
}

/** Changed lines with two lines of context, grouped under the nearest markdown heading; paired -/+ lines get character marks. */
export function sectionedDiff(before: string, after: string): { title: string; lines: { op: ' ' | '+' | '-'; text: string; marks?: [number, number][] }[] }[] {
  const ops: { op: ' ' | '+' | '-'; text: string; marks?: [number, number][] }[] = lineOps(before, after);
  for (let i = 0; i + 1 < ops.length; i++) {
    if (ops[i]!.op === '-' && ops[i + 1]!.op === '+') {
      const m = marksOf(ops[i]!.text, ops[i + 1]!.text);
      if (m.a.length) ops[i]!.marks = m.a;
      if (m.b.length) ops[i + 1]!.marks = m.b;
    }
  }
  const keep = new Set<number>();
  ops.forEach((o, i) => {
    if (o.op !== ' ') for (let k = Math.max(0, i - 2); k <= Math.min(ops.length - 1, i + 2); k++) keep.add(k);
  });
  const out: { title: string; lines: typeof ops }[] = [];
  let title = '';
  let cur: { title: string; lines: typeof ops } | null = null;
  let last = -2;
  ops.forEach((o, i) => {
    const h = /^#{1,6}\s+(.*)$/.exec(o.text);
    if (h && o.op !== '+') title = h[1]!.trim();
    if (!keep.has(i)) return;
    if (!cur || cur.title !== (h && o.op === ' ' ? h[1]!.trim() : title) || i !== last + 1) {
      cur = { title: h && o.op === ' ' ? h[1]!.trim() : title, lines: [] };
      out.push(cur);
    }
    cur.lines.push(o);
    last = i;
  });
  return out;
}
