import { useEffect, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { Id } from '@meetless/core';
import { Text } from '@/components/ui';
import { useApp } from '@/state';
import { colors, scheme } from '@/theme';
import { dueOf, useOverview } from './model';

/*
 * ⌥Tab, horizontal (cycle-v1 H1): a strip of cards (a tile with the project's initials, its name in
 * at most two lines, a due only when overdue or today, one corner badge) and one info bar for the
 * selected project (group, sessions waiting and running, due). 120-wide cards; 96 and one-line names
 * in a narrow window, scrolling with the selection kept in view.
 */

/** Initials: two Latin words (or camelCase parts) → their first letters; one word → its first two; CJK first → that character. */
export function initials(name: string): string {
  const n = name.trim();
  if (/^[㐀-鿿]/.test(n)) return n[0]!;
  const latin = n.match(/[A-Za-z][A-Za-z0-9]*/g) ?? [];
  if (latin.length >= 2) return (latin[0]![0]! + latin[1]![0]!).toUpperCase();
  const w = latin[0] ?? n;
  const parts = w.match(/[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z0-9]+|[A-Z]+/g) ?? [w];
  if (parts.length >= 2) return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
  return two(w);
}
/** A word's first two letters, keeping an all-capitals word (ICML, TODS) in capitals. */
function two(w: string): string {
  return w.slice(0, 1).toUpperCase() + (/^[A-Z]{2}/.test(w) ? w.slice(1, 2) : w.slice(1, 2).toLowerCase());
}

/** A stable hue per project (8 hues). */
const HUES = [25, 60, 95, 150, 195, 245, 285, 335];
function hueOf(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length]!;
}
const DARK = scheme === 'dark';
const tileBg = (h: number) => (DARK ? `hsl(${h} 32% 27%)` : `hsl(${h} 75% 94%)`);
const tileFg = (h: number) => (DARK ? `hsl(${h} 60% 82%)` : `hsl(${h} 50% 36%)`);
const WAIT = '#E5A812';
/** The info bar's width with the selected project and the four key hints (Alt+Tab / Alt+Q the longest). */
const MIN_W = 780;

export function CycleStrip({ ids, sel, onPick, groupOf, hints, current }: { ids: Id[]; sel: number; onPick: (i: number) => void; groupOf: Map<Id, string>; hints: [string, string][]; current?: Id | null }) {
  const { t, live, today } = useApp();
  const ov = useOverview();
  const { width } = useWindowDimensions();
  const compact = width < 1180;
  const cardW = compact ? 96 : 120;
  const scroll = useRef<ScrollView>(null);
  const stripW = ids.length * (cardW + 4) + 20;
  // With the hints shown (wide windows) the panel is at least as wide as the info bar needs; a few
  // cards sit centred in it.
  const panelW = Math.min(width - 48, width >= 900 ? Math.max(stripW, MIN_W) : stripW);
  // Keep the selected card in view.
  useEffect(() => {
    if (stripW <= panelW) return;
    scroll.current?.scrollTo({ x: Math.max(0, sel * (cardW + 4) - (panelW - cardW) / 2), animated: false });
  }, [sel, cardW, panelW, stripW]);
  // Initials shared by two shown projects: the later one takes its first two letters.
  const marks = new Map<Id, string>();
  const used = new Set<string>();
  for (const id of ids) {
    const name = live.projects[id]?.name ?? '';
    let m = initials(name);
    if (used.has(m)) {
      const latin = name.replace(/[^A-Za-z]/g, '');
      if (latin.length >= 2) m = two(name.match(/[A-Za-z]+/)?.[0] ?? latin);
    }
    used.add(m);
    marks.set(id, m);
  }
  const selId = ids[sel];
  const so = selId ? ov[selId] : undefined;
  const sdue = selId ? dueOf(live, selId, today, t as never) : null;
  return (
    <View style={[st.panel, st.noRing, { width: panelW }]} testID="switcher-cycle">
      {ids.length ? (
        <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} style={st.noRing} contentContainerStyle={[st.row, st.rowFill]}>
          {ids.map((id, i) => {
            const p = live.projects[id];
            if (!p) return null;
            const o = ov[id];
            const due = dueOf(live, id, today, t as never);
            const h = hueOf(id);
            const on = i === sel;
            const m = marks.get(id) ?? '';
            return (
              <Pressable key={id} onPress={() => onPick(i)} style={[st.card, { width: cardW }, compact && st.cardCmp, on && st.cardOn]}>
                <Text size="xs" mono color={on ? 'textSecondary' : 'textTertiary'} style={st.num} tight>
                  {id === current ? t('sw.currentShort') : i < 9 ? String(i + 1) : ''}
                </Text>
                <View style={[st.tile, compact && st.tileCmp, { backgroundColor: tileBg(h) }]}>
                  <Text weight="semibold" style={{ color: tileFg(h), fontSize: /[㐀-鿿]/.test(m) ? (compact ? 20 : 24) : compact ? 17 : 20, lineHeight: compact ? 22 : 26 }} tight>
                    {m}
                  </Text>
                  {o?.waiting ? (
                    <View style={st.badge}>
                      <Text weight="semibold" style={st.badgeText} tight>
                        {String(o.waiting)}
                      </Text>
                    </View>
                  ) : o?.running ? (
                    <View style={st.run} />
                  ) : null}
                </View>
                <Text size={compact ? 'xs' : 'sm'} color={on ? 'text' : 'textSecondary'} numberOfLines={compact ? 1 : 2} style={[st.name, { height: compact ? 18 : 36 }]} tight>
                  {p.name}
                </Text>
                <Text size="xs" color={due?.tone === 'danger' ? 'danger' : 'warning'} style={st.due} tight>
                  {due && due.tone !== 'muted' ? due.text : ' '}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        <Text size="sm" color="textTertiary" style={{ padding: 20 }}>
          {t('sw.cycleEmpty')}
        </Text>
      )}
      <View style={st.info}>
        {selId && live.projects[selId] ? (
          <>
            <Text size="md" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }} tight>
              {live.projects[selId]!.name}
            </Text>
            {selId === current ? (
              <Text size="xs" color="textTertiary" tight>
                {t('sw.stayHere')}
              </Text>
            ) : null}
            {groupOf.get(selId) ? (
              <Text size="xs" color="textTertiary" numberOfLines={1} tight>
                {groupOf.get(selId)}
              </Text>
            ) : null}
            {so?.waiting || so?.running || sdue ? <View style={st.sep} /> : null}
            {so?.waiting ? <Item dot={WAIT} text={t('sw.waiting', { n: so.waiting })} color="warning" /> : null}
            {so?.running ? <Item dot={colors.success} text={t('sw.running', { n: so.running })} color="textSecondary" /> : null}
            {sdue ? (
              <Text size="xs" color={sdue.tone === 'danger' ? 'danger' : sdue.tone === 'urgent' ? 'warning' : 'textSecondary'} numberOfLines={1} tight>
                {sdue.tone === 'muted' ? t('sw.dueOn', { d: sdue.text }) : sdue.text}
              </Text>
            ) : null}
          </>
        ) : null}
        <View style={{ flex: 1 }} />
        {width >= 900
          ? hints.map(([k, label]) => (
              <View key={k} style={st.hint}>
                <Text size="xs" color="textTertiary" style={st.kbd} tight>
                  {k}
                </Text>
                <Text size="xs" color="textTertiary" tight>
                  {label}
                </Text>
              </View>
            ))
          : null}
      </View>
    </View>
  );
}

function Item({ dot, text, color }: { dot: string; text: string; color: 'warning' | 'textSecondary' }) {
  return (
    <View style={st.hint}>
      <View style={[st.dot, { backgroundColor: dot }]} />
      <Text size="xs" color={color} tight>
        {text}
      </Text>
    </View>
  );
}

const st = StyleSheet.create({
  noRing: { outlineStyle: 'none' } as object,
  panel: { backgroundColor: colors.bg, borderRadius: 16, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 28, shadowOffset: { width: 0, height: 10 } },
  row: { flexDirection: 'row', gap: 4, padding: 12 },
  rowFill: { flexGrow: 1, justifyContent: 'center' },
  card: { alignItems: 'center', gap: 10, paddingTop: 16, paddingBottom: 12, paddingHorizontal: 8, borderRadius: 12, borderWidth: 1.5, borderColor: 'transparent', outlineStyle: 'none' } as object,
  cardCmp: { paddingTop: 14, paddingBottom: 10, paddingHorizontal: 6, gap: 8 },
  cardOn: { backgroundColor: colors.selected, borderColor: colors.borderStrong },
  num: { position: 'absolute', left: 8, top: 6, fontSize: 10 },
  tile: { width: 56, height: 56, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  tileCmp: { width: 48, height: 48, borderRadius: 12 },
  badge: { position: 'absolute', top: -6, right: -8, minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: WAIT, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.bg },
  badgeText: { color: '#3B2A00', fontSize: 11, lineHeight: 14 },
  run: { position: 'absolute', top: -3, right: -3, width: 12, height: 12, borderRadius: 6, backgroundColor: colors.success, borderWidth: 2, borderColor: colors.bg },
  name: { width: '100%', textAlign: 'center', lineHeight: 18, overflow: 'hidden' },
  due: { fontSize: 11, lineHeight: 14, height: 14, marginTop: -6 },
  info: { height: 48, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  sep: { width: 1, height: 12, backgroundColor: colors.borderStrong },
  hint: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  kbd: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, fontSize: 11 },
});
