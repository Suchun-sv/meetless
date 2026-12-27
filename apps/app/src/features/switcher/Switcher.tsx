import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import type { NavPrefs, PaseoView } from '@meetless/api';
import { currentDeadline, type Id, type Need, type Project } from '@meetless/core';
import { newProjectCommands } from '@renderer/setup/model';
import { Icon, Text } from '@/components/ui';
import { newId, useApp, useGo } from '@/state';
import { colors, scheme, useLayout } from '@/theme';
import { useCurrent } from '@/shell/useCurrent';
import { runCmds } from '@/features/confirm/model/run';
import { newNeedCommand } from '@/features/needs/model/edit';
import { needState, usePaseo, wsUrl } from '@/features/paseo/model';
import { layer, openWs, useOpenWs, wsOpen } from '@/features/workbench/model';
import { CycleStrip } from './CycleStrip';
import { setCover } from '@/features/workbench/ws/views';
import { dueOf, isIdle, match, nav, newProjectPrefs, onStep, slug, switcher, useNav, useOverview, useSwitcher, useSwitcherApi, type Due, type Hit, type SwitcherMode } from './model';

/*
 * ⌘L 切换器 (switcher-v1, S1–S5): one panel to jump to a project or need, drill from a project into
 * its needs (Tab), make a project from a template, or a need with its Paseo workspace (⌘N).
 * Wide: 720 wide at the top; phones: a bottom sheet with the same rows.
 */

type Row =
  | { k: 'project'; id: Id; num?: number; hit?: Hit; group?: string }
  | { k: 'group'; id: string; name: string; count: number; waiting: number; folded: boolean; names?: string[] }
  | { k: 'need'; need: Need; hit?: Hit; showProject: boolean }
  | { k: 'doneFold'; count: number; folded: boolean; codes: string }
  | { k: 'newProject'; name: string }
  | { k: 'newNeed'; title: string }
  | { k: 'template'; t: Template; num: number };

type Template = { id: 'research' | 'review' | 'course' | 'misc'; group: string | null; paseo: boolean; agent: boolean; due: boolean };
const TEMPLATES: Template[] = [
  { id: 'research', group: '论文', paseo: true, agent: true, due: false },
  { id: 'review', group: '审稿', paseo: false, agent: false, due: true },
  { id: 'course', group: '课程', paseo: true, agent: false, due: false },
  { id: 'misc', group: null, paseo: false, agent: false, due: false },
];
const DONE = new Set(['met', 'dropped', 'refuted', 'held']);
const MAC_KEYS = typeof navigator !== 'undefined' && /Mac|iP(hone|ad)/.test(navigator.platform ?? '');
const LINUX_KEYS = typeof navigator !== 'undefined' && /Linux/.test(navigator.platform ?? '') && !/Android/.test(navigator.userAgent ?? '');

/** Mounts once in the shell: records project visits and shows the panel when open. */
export function SwitcherHost() {
  const cur = useCurrent();
  useNav();
  const open = useSwitcher() !== null;
  // The workspace's native pages sit above the renderer: they go away the moment the panel opens.
  useEffect(() => {
    setCover('switcher', open, true);
  }, [open]);
  useEffect(() => {
    if (cur.projectId) nav.visit(cur.projectId);
  }, [cur.projectId]);
  const m = useSwitcher();
  if (!m) return null;
  return <Switcher mode={m} current={cur.projectId} />;
}

function Switcher({ mode, current }: { mode: SwitcherMode; current: Id | null }) {
  const { t, live, me, today } = useApp();
  const { phone } = useLayout();
  const prefs = useNav() ?? ({ groups: [], collapsed: [], recent: [], lastTemplate: null, needDefaults: {} } as NavPrefs);
  const ov = useOverview();
  const [q, setQ] = useState(mode.kind === 'newNeed' ? mode.title : '');
  const [sel, setSel] = useState(0);
  const [doneOpen, setDoneOpen] = useState(false);
  const back = useRef<{ q: string; sel: number } | null>(null);
  const input = useRef<TextInput>(null);
  const go = useGo();
  const call = useSwitcherApi();
  useEffect(() => {
    setSel(mode.kind === 'cycle' && current ? 1 : 0);
    setTimeout(() => input.current?.focus(), 30);
  }, [mode]);
  useEffect(() => void nav.refreshOverview(), []);

  const projects = useMemo(
    () => Object.values(live.projects).filter((p) => !p.archived && !p.sample && p.memberIds.includes(me)),
    [live.projects, me],
  );
  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const groupOf = useMemo(() => {
    const m = new Map<Id, string>();
    for (const g of prefs.groups) for (const id of g.projectIds) if (!m.has(id)) m.set(id, g.name);
    return m;
  }, [prefs.groups]);
  const mru = (id: Id) => {
    const i = prefs.recent.findIndex((r) => r.projectId === id);
    return i < 0 ? 999 : i;
  };
  const drillId = mode.kind === 'needs' || mode.kind === 'newNeed' ? mode.projectId : null;
  const px = usePaseo(drillId ?? current ?? '').data;

  // ---- rows -------------------------------------------------------------------------------------
  const { rows, cols } = useMemo((): { rows: Row[]; cols: Row[][] | null } => {
    if (mode.kind === 'cycle') {
      // As macOS ⌘Tab: the current project first, the previous one selected; letting go on the current stays.
      // Every project, as macOS ⌘Tab shows every app: most recently used first, then the rest by name;
      // the strip scrolls to keep the selection in view.
      const seen = new Set<Id>();
      const order = [current, ...prefs.recent.map((r) => r.projectId), ...[...projects].sort((a, b) => a.name.localeCompare(b.name, 'zh')).map((p) => p.id)];
      const ids = order.filter((id): id is Id => !!id && byId.has(id) && !seen.has(id) && !!seen.add(id)).slice(0, 40);
      return { rows: ids.map((id, i): Row => ({ k: 'project', id, num: i + 1, group: groupOf.get(id) })), cols: null };
    }
    if (mode.kind === 'newProject') return { rows: TEMPLATES.map((tp, i) => ({ k: 'template', t: tp, num: i + 1 })), cols: null };
    if (mode.kind === 'newNeed') return { rows: [], cols: null };
    if (mode.kind === 'needs') {
      const all = Object.values(live.needs).filter((n) => n.projectId === mode.projectId);
      const hits = all.map((n) => ({ n, h: q ? (match(q, n.title) ?? match(q, n.code)) : ({ score: 0, range: null, via: null } as Hit) })).filter((x) => x.h);
      const rank = (n: Need) => ({ attention: 0, running: 1, idle: 2, gone: 3 })[needState(px, n.id)?.state ?? 'gone'];
      const open = hits.filter((x) => !DONE.has(x.n.status)).sort((a, b) => b.h!.score - a.h!.score || rank(a.n) - rank(b.n) || code(b.n) - code(a.n));
      const done = hits.filter((x) => DONE.has(x.n.status)).sort((a, b) => code(b.n) - code(a.n));
      const out: Row[] = open.map((x) => ({ k: 'need', need: x.n, hit: x.h!, showProject: false }));
      if (done.length) {
        out.push({ k: 'doneFold', count: done.length, folded: !doneOpen && !q, codes: done.slice(0, 3).map((x) => `${x.n.code} ${x.n.title}`).join('  ') });
        if (doneOpen || q) out.push(...done.map((x): Row => ({ k: 'need', need: x.n, hit: x.h!, showProject: false })));
      }
      out.push({ k: 'newNeed', title: q.trim() });
      return { rows: out, cols: null };
    }
    if (q.trim()) {
      const ph = projects
        .map((p) => ({ p, h: match(q, p.name) }))
        .filter((x): x is { p: Project; h: Hit } => !!x.h)
        .sort((a, b) => b.h.score - a.h.score || mru(a.p.id) - mru(b.p.id))
        .slice(0, 8);
      const codeQ = /^[nh]\d+$/i.test(q.trim());
      const nh = Object.values(live.needs)
        .filter((n) => byId.has(n.projectId))
        .map((n) => ({ n, h: codeQ ? (n.code.toLowerCase() === q.trim().toLowerCase() ? ({ score: 90, range: [0, n.code.length - 1], via: null } as Hit) : null) : match(q, n.title) }))
        .filter((x): x is { n: Need; h: Hit } => !!x.h && x.h.score >= 60)
        .sort((a, b) => Number(b.n.projectId === current) - Number(a.n.projectId === current) || Number(DONE.has(a.n.status)) - Number(DONE.has(b.n.status)) || b.h.score - a.h.score || mru(a.n.projectId) - mru(b.n.projectId))
        .slice(0, codeQ ? 12 : 8);
      const exact = projects.some((p) => p.name.trim() === q.trim());
      const out: Row[] = [...ph.map((x): Row => ({ k: 'project', id: x.p.id, hit: x.h, group: groupOf.get(x.p.id) })), ...nh.map((x): Row => ({ k: 'need', need: x.n, hit: codeQ ? undefined : x.h, showProject: true }))];
      if (!exact && !codeQ) {
        const row: Row = { k: 'newProject', name: q.trim() };
        if (ph.length) out.push(row);
        else out.unshift(row);
      }
      return { rows: out, cols: null };
    }
    // Empty: 最近 (5, not the current one), then groups in two columns, then 7 天未活动.
    const recent = prefs.recent.map((r) => r.projectId).filter((id) => id !== current && byId.has(id)).slice(0, 5);
    const out: Row[] = recent.map((id, i) => ({ k: 'project', id, num: i + 1, group: groupOf.get(id) }));
    const now = Date.now();
    const idle = projects.filter((p) => p.id !== current && isIdle(live, prefs, p.id, now) && mru(p.id) > 0);
    const idleSet = new Set(idle.map((p) => p.id));
    const placed = new Set<Id>();
    const groups = prefs.groups.map((g) => {
      const ids = g.projectIds.filter((id) => byId.has(id) && !idleSet.has(id) && !placed.has(id));
      ids.forEach((id) => placed.add(id));
      return { id: g.id, name: g.name, ids };
    });
    const loose = projects.filter((p) => !placed.has(p.id) && !idleSet.has(p.id)).map((p) => p.id);
    if (loose.length) groups.push({ id: 'none', name: t('sw.ungrouped'), ids: loose });
    const blocks = groups
      .filter((g) => g.ids.length)
      .map((g) => {
        const folded = prefs.collapsed.includes(g.id);
        const waiting = g.ids.reduce((n, id) => n + (ov[id]?.waiting ?? 0), 0);
        const head: Row = { k: 'group', id: g.id, name: g.name, count: g.ids.length, waiting, folded };
        return [head, ...(folded ? [] : g.ids.map((id): Row => ({ k: 'project', id, group: undefined })))];
      });
    // Balance the two columns by rows; phones get one column.
    const left: Row[] = [];
    const right: Row[] = [];
    for (const b of blocks) (phone || left.length <= right.length ? left : right).push(...b);
    const idleRows: Row[] = idle.length
      ? [
          { k: 'group', id: 'idle', name: t('sw.idle'), count: idle.length, waiting: 0, folded: !prefs.collapsed.includes('idle-open'), names: idle.map((p) => p.name) },
          ...(prefs.collapsed.includes('idle-open') ? idle.map((p): Row => ({ k: 'project', id: p.id })) : []),
        ]
      : [];
    return { rows: [...out, ...left, ...right, ...idleRows], cols: phone ? null : [left, right] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, q, live, prefs, projects, ov, px, doneOpen, current, phone]);

  const n = rows.length;
  const selRow = rows[Math.min(sel, n - 1)];

  // ---- actions ----------------------------------------------------------------------------------
  const openProject = (id: Id) => {
    switcher.close();
    // The current project (⌥Tab let go on it): stay where you are.
    if (id === current) return;
    go({ view: 'board', projectId: id });
  };
  const openNeed = async (need: Need, toWorkspace: boolean) => {
    switcher.close();
    go({ view: 'board', projectId: need.projectId, needId: need.id });
    if (!toWorkspace || Platform.OS !== 'web') return;
    const r = await call('paseo.get', { projectId: need.projectId });
    const v = r.ok ? (r.data as PaseoView) : null;
    const wks = v?.binds[need.id]?.[0];
    const url = v && wks ? wsUrl(v, wks) : null;
    if (url && wsOpen.has()) setTimeout(() => wsOpen.emit({ projectId: need.projectId, url }), 300);
  };
  const activate = (r: Row | undefined, alt = false) => {
    // ⌥Tab with no other project: letting go just closes.
    if (!r) return void (mode.kind === 'cycle' && switcher.close());
    if (r.k === 'project') return openProject(r.id);
    if (r.k === 'need') return void openNeed(r.need, !alt);
    if (r.k === 'group') {
      if (r.id === 'idle') nav.toggleGroup('idle-open');
      else nav.toggleGroup(r.id);
      return;
    }
    if (r.k === 'doneFold') return setDoneOpen((x) => !x);
    if (r.k === 'newProject') return switcher.open({ kind: 'newProject', name: r.name });
    if (r.k === 'newNeed' && mode.kind === 'needs') return switcher.open({ kind: 'newNeed', projectId: mode.projectId, title: r.title });
    if (r.k === 'template') return void createProject(r.t);
  };
  const drill = (r: Row | undefined) => {
    if (r?.k !== 'project') return false;
    back.current = { q, sel };
    setQ('');
    switcher.open({ kind: 'needs', projectId: r.id });
    return true;
  };
  const goBack = () => {
    const b = back.current;
    back.current = null;
    switcher.open({ kind: 'search' });
    setTimeout(() => {
      setQ(b?.q ?? '');
      setSel(b?.sel ?? 0);
    }, 0);
  };

  // New project (S4b)
  const [tpl, setTpl] = useState(() => Math.max(0, TEMPLATES.findIndex((x) => x.id === prefs.lastTemplate)));
  const [agentOn, setAgentOn] = useState<boolean | null>(null);
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  const { submit, notify, errorText } = useApp();
  useEffect(() => {
    if (mode.kind === 'newProject') setSel(Math.max(0, TEMPLATES.findIndex((x) => x.id === prefs.lastTemplate)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode.kind]);
  const curTpl = mode.kind === 'newProject' ? TEMPLATES[Math.min(sel, 3)]! : TEMPLATES[tpl]!;
  // Every template creates a Paseo project unless 设置 › 新建项目 says no; each switch can be flipped here.
  const npd = newProjectPrefs(prefs);
  const [paseoOn, setPaseoOn] = useState<boolean | null>(null);
  const paseo = paseoOn ?? npd.paseo;
  const agent = paseo && (agentOn ?? npd.agent);
  const dir = `${npd.root}/${mode.kind === 'newProject' ? slug(mode.name) : ''}`;
  const createProject = async (tp: Template) => {
    if (mode.kind !== 'newProject' || busy) return;
    const name = mode.name.trim();
    if (!name) return;
    const dueIso = tp.due ? parseDue(due, today) : null;
    const projectId = newId('p');
    const cmds = newProjectCommands({ projectId, name, description: '', ddls: dueIso ? [{ title: t('sw.reviewDue'), due: dueIso }] : [], today, roundId: () => newId('rnd') });
    setBusy(true);
    try {
      if (!(await runCmds(cmds as never, submit))) return;
      if (tp.group) nav.place(projectId, tp.group);
      nav.set({ lastTemplate: tp.id });
      if (paseo) {
        const r = await call('paseo.createProject', { projectId, title: name, cwd: `${npd.root}/${slug(name)}`, startAgent: agent });
        if (!r.ok) notify('error', errorText(r.code));
      }
      setTpl(TEMPLATES.indexOf(tp));
      openProject(projectId);
    } catch {
      notify('error', errorText('NETWORK'));
    } finally {
      setBusy(false);
    }
  };

  // New need (S5a)
  const needPid = mode.kind === 'newNeed' ? mode.projectId : null;
  const defs = needPid ? (prefs.needDefaults[needPid] ?? { workspace: true, worktree: true, agent: true, deadline: false }) : null;
  const [opts, setOpts] = useState(defs);
  useEffect(() => setOpts(defs), [needPid]); // eslint-disable-line react-hooks/exhaustive-deps
  const deadline = needPid ? currentDeadline(live, needPid) : null;
  const createNeed = async (stay: boolean, follow: boolean) => {
    if (!needPid || !opts || busy) return;
    const title = q.trim();
    if (!title) return;
    const proj = live.projects[needPid];
    const code = proj ? `N${proj.nextCode.ext}` : '';
    const needId = newId('n');
    setBusy(true);
    try {
      let ok = false;
      if (opts.deadline && deadline) {
        const r = await call('need.create', { projectId: needPid, needId, kind: 'ext', title, roundId: deadline.id });
        ok = r.ok;
        if (!r.ok) notify('error', errorText(r.code));
      } else {
        const cmd = newNeedCommand({ kind: 'ext', title, accept: '', expect: '', verify: '', roundId: null, private: false }, needPid, needId, today, t('nn.manual'));
        ok = !!cmd && (await runCmds([cmd], submit));
      }
      if (!ok) return;
      nav.set({ needDefaults: { ...prefs.needDefaults, [needPid]: opts } });
      if (opts.workspace) {
        const r = await call('paseo.create', { projectId: needPid, needId, title: '', worktree: opts.worktree, startAgent: opts.agent });
        if (!r.ok) notify('error', errorText(r.code));
      }
      notify('info', opts.workspace ? t('sw.needMadeWs', { code }) : t('sw.needMade', { code }));
      if (stay) {
        setQ('');
        return;
      }
      switcher.close();
      if (follow) go({ view: 'board', projectId: needPid, needId });
    } catch {
      notify('error', errorText('NETWORK'));
    } finally {
      setBusy(false);
    }
  };

  // ---- keys (web) -------------------------------------------------------------------------------
  const st = useRef({ rows, sel, q, mode, cols, cycling: false });
  st.current = { ...st.current, rows, sel, q, mode, cols };
  // The key handler is bound once: it reaches this render's actions through a ref.
  const F = useRef({ createNeed, createProject, activate, drill, goBack, openProject });
  F.current = { createNeed, createProject, activate, drill, goBack, openProject };
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const mac = /Mac|iP(hone|ad)/.test(navigator.platform ?? '');
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const s = st.current;
      const prim = mac ? e.metaKey : e.ctrlKey;
      const k = e.key;
      const stop = () => (e.preventDefault(), e.stopPropagation());
      const len = s.rows.length;
      if (k === 'Escape') return stop(), switcher.close();
      if (s.mode.kind === 'cycle') {
        stop();
        // A held Tab repeats (fast on Windows): one press, one step.
        if (e.repeat) return;
        if (k === 'ArrowRight') return setSel((x) => (len ? (x + 1) % len : 0));
        if (k === 'ArrowLeft') return setSel((x) => (len ? (x - 1 + len) % len : 0));
        // The step key: Tab (⌥Tab on macOS, Alt+Tab on Linux), or Q (Alt+Q on Linux and Windows).
        const step = k === 'Tab' || e.code === 'KeyQ';
        if (step || k === 'ArrowDown') return setSel((x) => (len ? (x + (e.shiftKey && step ? len - 1 : 1)) % len : 0));
        if (k === 'ArrowUp') return setSel((x) => (len ? (x - 1 + len) % len : 0));
        if (k === 'Enter') return F.current.activate(s.rows[s.sel]);
        return;
      }
      // The Tab held to open the panel keeps repeating: not a drill.
      if (k === 'Tab' && e.repeat) return stop();
      if (prim && e.code === 'KeyL') {
        stop();
        st.current.cycling = true;
        return setSel((x) => (len ? (x + 1) % len : 0));
      }
      if (s.mode.kind === 'newNeed') {
        if (e.altKey && /^Key[WAD]$/.test(e.code)) {
          stop();
          const key = e.code === 'KeyW' ? 'workspace' : e.code === 'KeyA' ? 'agent' : 'deadline';
          return setOpts((o) => (o ? { ...o, [key]: !o[key] } : o));
        }
        if (k === 'Enter') return stop(), void F.current.createNeed(e.shiftKey, prim);
        if (k === 'Backspace' && !s.q) return stop(), switcher.open({ kind: 'needs', projectId: s.mode.projectId });
        return;
      }
      if (s.mode.kind === 'newProject') {
        const inDue = TEMPLATES[s.sel]?.due && document.activeElement?.getAttribute('data-sw') === 'due';
        if (!inDue && /^[1-4]$/.test(k) && !prim) return stop(), setSel(Number(k) - 1);
        if (!inDue && (k === 'a' || k === 'A') && !prim) return stop(), setAgentOn((x) => !(x ?? newProjectPrefs(nav.get()).agent));
        if (!inDue && (k === 'p' || k === 'P') && !prim) return stop(), setPaseoOn((x) => !(x ?? newProjectPrefs(nav.get()).paseo));
        if (k === 'ArrowDown') return stop(), setSel((x) => Math.min(x + 1, 3));
        if (k === 'ArrowUp') return stop(), setSel((x) => Math.max(x - 1, 0));
        if (k === 'Enter') return stop(), void F.current.createProject(TEMPLATES[s.sel]!);
        if (k === 'Backspace' && !inDue) return stop(), switcher.open({ kind: 'search' }), setTimeout(() => setQ(s.mode.kind === 'newProject' ? s.mode.name : ''), 0);
        return;
      }
      if (k === 'ArrowDown') return stop(), setSel((x) => (len ? (x + 1) % len : 0));
      if (k === 'ArrowUp') return stop(), setSel((x) => (len ? (x - 1 + len) % len : 0));
      if (e.altKey && (k === 'ArrowDown' || k === 'ArrowUp')) return;
      if ((k === 'ArrowLeft' || k === 'ArrowRight') && !s.q && s.cols && s.mode.kind === 'search') {
        const r = s.rows[s.sel];
        if (k === 'ArrowRight' && r?.k === 'group') return stop(), F.current.activate(r);
        const l = s.cols[0] ?? [];
        const rr = s.cols[1] ?? [];
        const li = l.indexOf(r as Row);
        const ri = rr.indexOf(r as Row);
        if (k === 'ArrowRight' && li >= 0 && rr.length) return stop(), setSel(s.rows.indexOf(rr[Math.min(li, rr.length - 1)]!));
        if (k === 'ArrowLeft' && ri >= 0 && l.length) return stop(), setSel(s.rows.indexOf(l[Math.min(ri, l.length - 1)]!));
      }
      if ((k === 'Tab' || (k === 'ArrowRight' && s.q === '')) && s.mode.kind === 'search') {
        if (F.current.drill(s.rows[s.sel])) return stop();
        if (k === 'Tab') return stop();
      }
      if (prim && k === 'Backspace' && s.mode.kind === 'search') {
        const r = s.rows[s.sel];
        if (r?.k === 'project' && openWs.isOpen(r.id)) return stop(), closeWs(r.id, current);
      }
      if (s.mode.kind === 'needs' && !s.q && (k === 'Backspace' || k === 'ArrowLeft')) return stop(), F.current.goBack();
      if (k === 'Enter') {
        stop();
        if (prim && s.mode.kind === 'search' && s.q.trim()) return switcher.open({ kind: 'newProject', name: s.q.trim() });
        if (prim && s.mode.kind === 'needs') return F.current.openProject(s.mode.projectId);
        return F.current.activate(s.rows[s.sel]);
      }
      if (prim && e.code === 'KeyN') {
        stop();
        const pid = s.mode.kind === 'needs' ? s.mode.projectId : current;
        if (pid) switcher.open({ kind: 'newNeed', projectId: pid, title: s.mode.kind === 'needs' ? s.q : '' });
        return;
      }
      const digit = /^Digit([1-5])$/.exec(e.code)?.[1];
      if (digit && s.mode.kind === 'search' && ((!s.q && !prim && !e.altKey) || (s.q && prim))) {
        const r = s.rows.find((x) => x.k === 'project' && x.num === Number(digit));
        if (r) return stop(), F.current.activate(r);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      // Alt+Tab: letting go of the modifier switches to the selected project.
      if (st.current.mode.kind === 'cycle' && e.key === 'Alt') {
        e.preventDefault();
        F.current.activate(st.current.rows[st.current.sel]);
        return;
      }
      if ((e.key === 'Meta' || e.key === 'Control') && st.current.cycling) {
        st.current.cycling = false;
        F.current.activate(st.current.rows[st.current.sel]);
      }
    };
    const offStep = onStep((d) => setSel((x) => {
      const len = st.current.rows.length;
      return len ? (x + (d === 1 ? 1 : len - 1)) % len : 0;
    }));
    // Fallback for a missed modifier release: only a real move (30 px), not a touchpad's jitter, and
    // not in the first half second.
    const opened = Date.now();
    let start: { x: number; y: number } | null = null;
    const onMove = (e: MouseEvent) => {
      if (st.current.mode.kind !== 'cycle' || e.altKey || Date.now() - opened < 500) return;
      start ??= { x: e.screenX, y: e.screenY };
      if (Math.hypot(e.screenX - start.x, e.screenY - start.y) < 30) return;
      F.current.activate(st.current.rows[st.current.sel]);
    };
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onUp, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousemove', onMove, true);
      offStep();
      window.removeEventListener('keyup', onUp, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  // ---- render -----------------------------------------------------------------------------------
  const scroll = useRef<ScrollView>(null);
  const crumb =
    mode.kind === 'needs'
      ? live.projects[mode.projectId]?.name
      : mode.kind === 'newProject'
        ? `${t('sw.newProject')}  ${mode.name}`
        : mode.kind === 'newNeed'
          ? `${live.projects[mode.projectId]?.name ?? ''}  ${t('sw.newNeedCode', { code: `N${live.projects[mode.projectId]?.nextCode.ext ?? ''}` })}`
          : null;
  const ph =
    mode.kind === 'needs' ? t('sw.searchNeeds') : mode.kind === 'newProject' ? t('sw.pickTemplate') : mode.kind === 'newNeed' ? t('sw.needTitle') : phone ? t('sw.phPhone') : t('sw.ph');
  const rowEl = (r: Row, i: number) => (
    <RowView key={key(r, i)} r={r} on={i === sel} onPress={() => (setSel(i), activate(r))} onHover={() => setSel(i)} phone={phone} q={q} current={current} cycle={mode.kind === 'cycle'} />
  );
  const body =
    mode.kind === 'newNeed' && opts ? (
      <View style={{ padding: 8, gap: 2 }}>
        <Toggle on={opts.workspace} k="⌥W" label={t('sw.optWs')} sub={opts.worktree ? t('sw.optWsSubWt') : t('sw.optWsSub')} onPress={() => setOpts({ ...opts, workspace: !opts.workspace })}>
          {opts.workspace ? (
            <View style={s.seg}>
              {[false, true].map((wt) => (
                <Pressable key={String(wt)} onPress={() => setOpts({ ...opts, worktree: wt })} style={[s.segItem, opts.worktree === wt && s.segOn]}>
                  <Text size="xs" color={opts.worktree === wt ? 'text' : 'textSecondary'} tight>
                    {wt ? t('sw.worktree') : t('sw.mainDir')}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </Toggle>
        <Toggle on={opts.agent} k="⌥A" label={t('sw.optAgent')} sub={t('sw.optAgentSub')} onPress={() => setOpts({ ...opts, agent: !opts.agent })} />
        <Toggle on={opts.deadline && !!deadline} k="⌥D" label={t('sw.optDue')} sub={t('sw.optDueSub')} onPress={() => setOpts({ ...opts, deadline: !opts.deadline })} disabled={!deadline}>
          {deadline ? (
            <Text size="xs" color="textSecondary" tight>{`${deadline.title} ${deadline.due.slice(5)}`}</Text>
          ) : null}
        </Toggle>
      </View>
    ) : mode.kind === 'newProject' ? (
      <View style={{ paddingVertical: 6 }}>
        <Text size="xs" color="textTertiary" style={s.secH}>
          {t('sw.templates')}
        </Text>
        {rows.map(rowEl)}
        <View style={s.plan}>
          <Text size="xs" color="textTertiary">
            {t('sw.planHead')}
          </Text>
          {curTpl.group ? <PlanLine icon="folder" text={t('sw.planGroup', { g: curTpl.group })} /> : <PlanLine icon="folder" text={t('sw.planNoGroup')} />}
          <PlanLine icon="columns" text={t('sw.planPaseo', { dir })} right={<MiniSwitch on={paseo} />} onPress={() => setPaseoOn(!paseo)} />
          {paseo ? <PlanLine icon="sparkle" text={t('sw.planAgent')} right={<MiniSwitch on={agent} />} onPress={() => setAgentOn(!agent)} /> : null}
          {curTpl.due ? (
            <View style={s.planLine}>
              <Icon name="calendar" size={15} color="textSecondary" />
              <Text size="sm">{t('sw.planDue')}</Text>
              <TextInput
                // @ts-expect-error web-only attribute for the key handler
                dataSet={{ sw: 'due' }}
                value={due}
                onChangeText={setDue}
                placeholder="12-20 / +10"
                placeholderTextColor={colors.textTertiary}
                style={s.dueInput}
              />
            </View>
          ) : null}
        </View>
      </View>
    ) : cols ? (
      <View>
        {rows.filter((r) => r.k === 'project' && r.num).length ? (
          <View style={s.secRow}>
            <Text size="xs" color="textTertiary">
              {t('sw.recent')}
            </Text>
            <Text size="xs" color="textTertiary">
              {t('sw.numHint')}
            </Text>
          </View>
        ) : null}
        {rows.map((r, i) => (r.k === 'project' && r.num ? rowEl(r, i) : null))}
        <Text size="xs" color="textTertiary" style={s.secH}>
          {t('sw.groups')}
        </Text>
        <View style={{ flexDirection: 'row', gap: 12, paddingHorizontal: 8 }}>
          {cols.map((c, ci) => (
            <View key={ci} style={{ flex: 1, minWidth: 0 }}>
              {c.map((r) => rowEl(r, rows.indexOf(r)))}
            </View>
          ))}
        </View>
        {rows.map((r, i) => ((r.k === 'group' && r.id === 'idle') || (r.k === 'project' && !r.num && !cols.some((c) => c.includes(r))) ? rowEl(r, i) : null))}
      </View>
    ) : (
      <View style={{ paddingVertical: 6 }}>{rows.map(rowEl)}</View>
    );
  const footer = phone ? null : (
    <View style={s.foot}>
      {(mode.kind === 'newNeed'
        ? [['⏎', t('sw.k.create')], ['⌘⏎', t('sw.k.createGo')], ['⌥W ⌥A ⌥D', t('sw.k.toggle')], ['⇧⏎', t('sw.k.again')]]
        : mode.kind === 'newProject'
          ? [['1–4', t('sw.k.template')], ['P', t('sw.k.paseo')], ['A', t('sw.k.agent')], ['⏎', t('sw.k.createOpen')], ['⌫', t('sw.k.rename')]]
          : mode.kind === 'needs'
            ? [['⏎', t('sw.k.openNeed')], ['⌘⏎', t('sw.k.openProject')], ['⌫', t('sw.k.back')]]
            : [['↑↓', t('sw.k.select')], ['⏎', t('sw.k.open')], ['Tab', t('sw.k.needs')], [q ? '⌘1–5' : '1–5', t('sw.k.quick')], ['⌘N', t('sw.k.newNeed')], ['⌘⌫', t('sw.closeWs')]]
      ).map(([kk, label]) => (
        <View key={kk} style={s.footItem}>
          <Text size="xs" color="textTertiary" style={s.kbd} tight>
            {kk}
          </Text>
          <Text size="xs" color="textTertiary" tight>
            {label}
          </Text>
        </View>
      ))}
      <View style={{ flex: 1 }} />
      {mode.kind === 'search' && q ? (
        <Text size="xs" color="textTertiary" tight>
          {t('sw.count', { n: rows.filter((r) => r.k === 'project' || r.k === 'need').length })}
        </Text>
      ) : null}
    </View>
  );
  if (mode.kind === 'cycle') {
    const ids = rows.filter((r): r is Extract<Row, { k: 'project' }> => r.k === 'project').map((r) => r.id);
    return (
      <Modal visible transparent animationType="fade" onRequestClose={() => switcher.close()}>
        <View style={[StyleSheet.absoluteFill, s.frost]} />
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, s.cycleWrap]}>
          <CycleStrip
            ids={ids}
            sel={Math.min(sel, Math.max(0, ids.length - 1))}
            onPick={(i) => activate(rows[i])}
            groupOf={groupOf}
            current={current}
            hints={[[MAC_KEYS ? '⌥Tab' : LINUX_KEYS ? 'Alt+Tab / Alt+Q' : 'Alt+Q', t('sw.k.next')], ['⇧', t('sw.k.prev')], [MAC_KEYS ? t('sw.releaseOpt') : t('sw.releaseAlt'), t('sw.k.open')], ['esc', t('common.cancel')]]}
          />
        </View>
      </Modal>
    );
  }
  return (
    <Modal visible transparent animationType={phone ? 'slide' : 'fade'} onRequestClose={() => switcher.close()}>
      <Pressable style={[StyleSheet.absoluteFill, phone ? s.scrim : s.frost]} onPress={() => switcher.close()} accessibilityLabel={t('close')} />
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, phone ? s.wrapPhone : s.wrap]}>
        <View style={[s.panel, phone ? s.panelPhone : s.panelWide]} testID="switcher">
          <View style={[s.head, phone && { height: 56 }]}>
            <Icon name="search" size={18} color="textTertiary" />
            {crumb ? (
              <Pressable onPress={() => (mode.kind === 'needs' ? goBack() : switcher.open({ kind: 'search' }))} style={s.crumb}>
                <Text size="sm" weight="medium" numberOfLines={1} tight>
                  {crumb}
                </Text>
                <Icon name="chevron" size={12} color="textTertiary" />
              </Pressable>
            ) : null}
            <TextInput
              ref={input}
              testID="switcher-input"
              value={mode.kind === 'newProject' ? '' : q}
              editable={mode.kind !== 'newProject'}
              onChangeText={(v) => (setQ(v), setSel(0))}
              placeholder={ph}
              placeholderTextColor={colors.textTertiary}
              style={s.input}
              autoCapitalize="none"
              autoCorrect={false}
              onSubmitEditing={() => (Platform.OS === 'web' ? undefined : mode.kind === 'newNeed' ? void createNeed(false, false) : activate(selRow))}
            />
            {!phone && mode.kind === 'search' && current && live.projects[current] ? (
              <Text size="xs" color="textTertiary" numberOfLines={1} style={{ maxWidth: 200 }} tight>
                {t('sw.current', { name: live.projects[current]!.name })}
              </Text>
            ) : null}
            {phone ? (
              <Pressable onPress={() => switcher.close()} hitSlop={8}>
                <Text size="sm" color="textSecondary">
                  {t('common.cancel')}
                </Text>
              </Pressable>
            ) : (
              <Text size="xs" color="textTertiary" style={s.kbd} tight>
                esc
              </Text>
            )}
          </View>
          <ScrollView ref={scroll} style={phone ? { flex: 1 } : { maxHeight: 620 }} keyboardShouldPersistTaps="handled">
            {body}
          </ScrollView>
          {phone && mode.kind === 'newNeed' ? (
            <Pressable onPress={() => void createNeed(false, true)} style={s.phoneBtn}>
              <Text size="md" weight="semibold" style={{ color: colors.bg }}>
                {t('sw.create')}
              </Text>
            </Pressable>
          ) : null}
          {phone && mode.kind === 'newProject' ? (
            <Pressable onPress={() => void createProject(curTpl)} style={s.phoneBtn}>
              <Text size="md" weight="semibold" style={{ color: colors.bg }}>
                {t('sw.create')}
              </Text>
            </Pressable>
          ) : null}
          {footer}
        </View>
      </View>
    </Modal>
  );
}

function key(r: Row, i: number) {
  return r.k === 'project' ? `p${r.id}${r.num ?? ''}` : r.k === 'group' ? `g${r.id}` : r.k === 'need' ? `n${r.need.id}` : r.k === 'template' ? `t${r.t.id}` : `${r.k}${i}`;
}
const code = (n: Need) => Number(/\d+/.exec(n.code)?.[0] ?? 0);

/** Unloads a project's workspace; the current one first returns to Meetless (else it would reopen). */
function closeWs(id: Id, current: Id | null) {
  if (id === current) layer.set('full');
  openWs.close(id);
}

function RowView({ r, on, onPress, onHover, phone, q, current, cycle }: { r: Row; on: boolean; onPress: () => void; onHover: () => void; phone: boolean; q: string; current: Id | null; cycle?: boolean }) {
  const { t, live, today } = useApp();
  const ov = useOverview();
  const open = useOpenWs();
  const base = [s.row, phone && s.rowPhone, on && !phone && s.rowOn];
  const hover = Platform.OS === 'web' ? ({ onHoverIn: onHover } as object) : {};
  if (r.k === 'group') {
    return (
      <Pressable onPress={onPress} {...hover} style={[...base, s.rowGroup]}>
        <View style={{ transform: [{ rotate: r.folded ? '0deg' : '90deg' }] }}>
          <Icon name="chevron" size={12} color="textTertiary" />
        </View>
        <Text size="xs" weight="semibold" tight>
          {r.name}
        </Text>
        <Text size="xs" color="textTertiary" tight>
          {String(r.count)}
        </Text>
        {r.folded && r.names ? (
          <Text size="xs" color="textTertiary" numberOfLines={1} style={{ flex: 1 }} tight>
            {r.names.join('  ')}
          </Text>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        {r.waiting ? <Wait n={r.waiting} label={t('sw.waiting', { n: r.waiting })} /> : null}
      </Pressable>
    );
  }
  if (r.k === 'project') {
    const p = live.projects[r.id];
    if (!p) return null;
    const o = ov[r.id];
    const due = dueOf(live, r.id, today, t as never);
    const big = !!r.num || !!q || phone;
    return (
      <Pressable onPress={onPress} {...hover} style={[...base, !big && s.rowSmall]} testID="switcher-project">
        {r.num && !phone ? (
          <Text size="xs" mono color={on ? 'bg' : 'textTertiary'} style={[s.num, on && s.numOn]} tight>
            {String(r.num)}
          </Text>
        ) : null}
        <View style={[s.sq, !big && s.sqSmall]}>
          <Text size="xs" weight="semibold" color="textSecondary" tight>
            {[...p.name][0]?.toUpperCase()}
          </Text>
        </View>
        <Hl text={p.name} hit={r.hit} size={big ? 'md' : 'sm'} />
        {r.id === current ? (
          <Text size="xs" color="textTertiary" tight>
            {t('sw.currentShort')}
          </Text>
        ) : null}
        {r.group ? (
          <Text size="xs" color="textTertiary" tight>
            {r.group}
          </Text>
        ) : null}
        {r.hit?.via ? (
          <Text size="xs" mono color="textTertiary" tight>
            {r.hit.via}
          </Text>
        ) : null}
        <View style={{ flex: 1 }} />
        {open.includes(r.id) && !phone ? (
          <Pressable onPress={() => closeWs(r.id, current)} accessibilityLabel={t('sw.closeWs')} hitSlop={6} style={s.openTag}>
            <Text size="xs" color="textTertiary" tight>
              {on ? t('sw.closeWs') : t('sw.wsOpen')}
            </Text>
            {on ? <Icon name="close" size={11} color="textTertiary" /> : null}
          </Pressable>
        ) : null}
        {o?.waiting ? <Dot c={colors.warning} n={o.waiting} /> : null}
        {o?.running ? <Dot c={colors.success} n={o.running} /> : null}
        <DueText due={due} />
        {on && big && !phone && !cycle ? (
          <Text size="xs" color="textTertiary" style={s.kbd} tight>
            Tab
          </Text>
        ) : null}
      </Pressable>
    );
  }
  if (r.k === 'need') {
    return <NeedRowView r={r} base={base} hover={hover} onPress={onPress} />;
  }
  if (r.k === 'doneFold') {
    return (
      <Pressable onPress={onPress} {...hover} style={base}>
        <View style={{ transform: [{ rotate: r.folded ? '0deg' : '90deg' }] }}>
          <Icon name="chevron" size={12} color="textTertiary" />
        </View>
        <Text size="sm" color="textSecondary" tight>
          {t('sw.done', { n: r.count })}
        </Text>
        {r.folded ? (
          <Text size="xs" color="textTertiary" numberOfLines={1} style={{ flex: 1 }} tight>
            {r.codes}
          </Text>
        ) : null}
      </Pressable>
    );
  }
  if (r.k === 'newProject' || r.k === 'newNeed') {
    return (
      <Pressable onPress={onPress} {...hover} style={base} testID={r.k === 'newProject' ? 'switcher-new-project' : 'switcher-new-need'}>
        <Icon name="plus" size={15} color="textSecondary" />
        <Text size="md" tight>
          {r.k === 'newProject' ? t('sw.newProjectNamed', { name: r.name }) : r.title ? t('sw.newNeedNamed', { title: r.title }) : t('sw.newNeed')}
        </Text>
        <View style={{ flex: 1 }} />
        {!phone ? (
          <Text size="xs" color="textTertiary" style={s.kbd} tight>
            {r.k === 'newProject' ? '⌘⏎' : '⌘N'}
          </Text>
        ) : null}
      </Pressable>
    );
  }
  // template
  const tp = r.t;
  return (
    <Pressable onPress={onPress} {...hover} style={[...base, { minHeight: 52 }]} testID={`switcher-template-${tp.id}`}>
      {!phone ? (
        <Text size="xs" mono color="textTertiary" style={s.num} tight>
          {String(r.num)}
        </Text>
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text size="md" weight="medium" tight>
          {t(`sw.tpl.${tp.id}`)}
        </Text>
        <Text size="xs" color="textTertiary" tight>
          {t(`sw.tpl.${tp.id}Sub`)}
        </Text>
      </View>
    </Pressable>
  );
}

function NeedRowView({ r, base, hover, onPress }: { r: Extract<Row, { k: 'need' }>; base: unknown[]; hover: object; onPress: () => void }) {
  const { t, live } = useApp();
  const v = needState(usePaseo(r.need.projectId).data, r.need.id);
  const done = DONE.has(r.need.status);
  return (
    <Pressable onPress={onPress} {...hover} style={base as never} testID="switcher-need">
      <View style={[s.circle, done && s.circleDone]} />
      <Text size="xs" mono color="textTertiary" style={{ minWidth: 30 }} tight>
        {r.need.code}
      </Text>
      <Hl text={r.need.title} hit={r.hit} size="md" muted={done} />
      {r.showProject ? (
        <Text size="xs" color="textTertiary" numberOfLines={1} style={{ flexShrink: 1 }} tight>
          {live.projects[r.need.projectId]?.name}
        </Text>
      ) : null}
      <View style={{ flex: 1 }} />
      {done ? (
        <Text size="xs" color="textTertiary" tight>
          {t(`st.${r.need.status}`)}
        </Text>
      ) : v ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={[s.dot, { backgroundColor: v.state === 'attention' ? colors.warning : v.state === 'running' ? colors.success : colors.borderStrong }]} />
          <Text size="xs" color={v.state === 'attention' ? 'warning' : 'textSecondary'} numberOfLines={1} style={{ flexShrink: 0 }} tight>
            {`${t(`sw.st.${v.state}`)}  ${t('sw.sessions', { n: v.sessions })}`}
          </Text>
        </View>
      ) : (
        <Text size="xs" color="textTertiary" numberOfLines={1} style={{ flexShrink: 0 }} tight>
          {t('sw.noWs')}
        </Text>
      )}
    </Pressable>
  );
}

function Hl({ text, hit, size, muted }: { text: string; hit?: Hit; size: 'sm' | 'md'; muted?: boolean }) {
  const r = hit?.range;
  if (!r) {
    return (
      <Text size={size} color={muted ? 'textTertiary' : 'text'} numberOfLines={1} style={{ flexShrink: 1 }} tight>
        {text}
      </Text>
    );
  }
  return (
    <Text size={size} color={muted ? 'textTertiary' : 'text'} numberOfLines={1} style={{ flexShrink: 1 }} tight>
      {text.slice(0, r[0])}
      <Text size={size} weight="semibold" style={s.hl} tight>
        {text.slice(r[0], r[1] + 1)}
      </Text>
      {text.slice(r[1] + 1)}
    </Text>
  );
}

function Dot({ c, n }: { c: string; n: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View style={[s.dot, { backgroundColor: c }]} />
      <Text size="xs" color="textSecondary" tight>
        {String(n)}
      </Text>
    </View>
  );
}
function Wait({ n, label }: { n: number; label: string }) {
  return n ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <View style={[s.dot, { backgroundColor: colors.warning }]} />
      <Text size="xs" color="warning" tight>
        {label}
      </Text>
    </View>
  ) : null;
}
function DueText({ due }: { due: Due }) {
  if (!due) return null;
  return (
    <Text size="xs" color={due.tone === 'danger' ? 'danger' : due.tone === 'urgent' ? 'warning' : 'textTertiary'} style={{ minWidth: 44, textAlign: 'right' }} tight>
      {due.text}
    </Text>
  );
}
function PlanLine({ icon, text, right, onPress }: { icon: 'folder' | 'columns' | 'sparkle'; text: string; right?: React.ReactNode; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={s.planLine}>
      <Icon name={icon} size={15} color="textSecondary" />
      <Text size="sm" style={{ flex: 1 }} tight>
        {text}
      </Text>
      {right}
    </Pressable>
  );
}
function MiniSwitch({ on }: { on: boolean }) {
  return (
    <View style={[s.track, on && s.trackOn]}>
      <View style={[s.knob, on && s.knobOn]} />
    </View>
  );
}
function Toggle({ on, k, label, sub, onPress, children, disabled }: { on: boolean; k: string; label: string; sub: string; onPress: () => void; children?: React.ReactNode; disabled?: boolean }) {
  const { phone } = useLayout();
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[s.toggle, disabled && { opacity: 0.5 }]}>
      <MiniSwitch on={on} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text size="sm" weight="medium" tight>
          {label}
        </Text>
        <Text size="xs" color="textTertiary" tight>
          {sub}
        </Text>
      </View>
      {children}
      {!phone ? (
        <Text size="xs" color="textTertiary" style={s.kbd} tight>
          {k}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** 12-20, 2026-12-20, +10 (days from today). Anything else: no deadline. */
function parseDue(v: string, today: string): string | null {
  const x = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(x)) return x;
  const md = /^(\d{1,2})[-/.](\d{1,2})$/.exec(x);
  if (md) {
    const y = Number(today.slice(0, 4));
    const cand = `${y}-${md[1]!.padStart(2, '0')}-${md[2]!.padStart(2, '0')}`;
    return cand < today ? `${y + 1}${cand.slice(4)}` : cand;
  }
  const plus = /^\+(\d{1,3})$/.exec(x);
  if (plus) return new Date(Date.parse(today) + Number(plus[1]) * 86_400_000).toISOString().slice(0, 10);
  return null;
}

const s = StyleSheet.create({
  scrim: { backgroundColor: 'rgba(0,0,0,0.22)' },
  wrap: { alignItems: 'center', paddingTop: 96 },
  wrapPhone: { justifyContent: 'flex-end' },
  panel: { backgroundColor: colors.bg, overflow: 'hidden', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: 8 } },
  panelWide: { width: 720, maxWidth: '94%', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  panelPhone: { height: '88%', borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  head: { height: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  input: { flex: 1, fontSize: 16, color: colors.text, paddingVertical: 8, outlineStyle: 'none' } as object,
  crumb: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.surface, borderRadius: 6, paddingHorizontal: 8, height: 26, maxWidth: 300 },
  kbd: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, fontSize: 11 },
  secH: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  secRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36, paddingHorizontal: 10, marginHorizontal: 8, borderRadius: 8, outlineStyle: 'none' } as object,
  rowPhone: { minHeight: 48, marginHorizontal: 4 },
  rowSmall: { minHeight: 28, gap: 8, marginHorizontal: 0 },
  rowGroup: { minHeight: 28, gap: 6, marginHorizontal: 0 },
  rowOn: { backgroundColor: colors.selected },
  num: { width: 18, height: 18, lineHeight: 18, textAlign: 'center', borderRadius: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, fontSize: 11 },
  numOn: { backgroundColor: colors.text, borderColor: colors.text },
  sq: { width: 22, height: 22, borderRadius: 5, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  sqSmall: { width: 18, height: 18, borderRadius: 4 },
  hl: { backgroundColor: 'rgba(31,108,159,0.16)' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  circle: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.2, borderColor: colors.borderStrong },
  circleDone: { backgroundColor: colors.borderStrong },
  foot: { height: 36, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  footItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  plan: { margin: 8, marginTop: 6, padding: 12, gap: 8, borderRadius: 10, backgroundColor: colors.surface },
  planLine: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 24 },
  dueInput: { flex: 1, fontSize: 14, color: colors.text, borderBottomWidth: 1, borderBottomColor: colors.borderStrong, paddingVertical: 2, outlineStyle: 'none' } as object,
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 10, borderRadius: 8 },
  seg: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 7, padding: 2 },
  segItem: { paddingHorizontal: 8, height: 24, justifyContent: 'center', borderRadius: 5 },
  segOn: { backgroundColor: colors.bg },
  track: { width: 30, height: 18, borderRadius: 9, backgroundColor: colors.borderStrong, padding: 2 },
  trackOn: { backgroundColor: colors.text },
  knob: { width: 14, height: 14, borderRadius: 7, backgroundColor: colors.bg },
  knobOn: { transform: [{ translateX: 12 }] },
  openTag: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, height: 20, borderRadius: 5, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  // Frosted glass over the window (the workspace pages' stand-ins and Meetless) instead of a flat wash.
  frost: (scheme === 'dark'
    ? { backgroundColor: 'rgba(20,20,20,0.38)', backdropFilter: 'blur(22px) saturate(140%)', WebkitBackdropFilter: 'blur(22px) saturate(140%)' }
    : { backgroundColor: 'rgba(243,243,242,0.42)', backdropFilter: 'blur(22px) saturate(160%)', WebkitBackdropFilter: 'blur(22px) saturate(160%)' }) as object,
  cycleWrap: { alignItems: 'center', justifyContent: 'center' },
  cyclePanel: { width: 520, maxWidth: '92%', borderRadius: 14, paddingTop: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  phoneBtn: { margin: 12, height: 46, borderRadius: 12, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
});
