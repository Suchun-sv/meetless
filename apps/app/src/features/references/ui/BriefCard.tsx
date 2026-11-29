import { Pressable, StyleSheet, View } from 'react-native';
import type { Id } from '@meetless/core';
import type { MessageKey } from '@meetless/i18n';
import { Text } from '@/components/ui';
import { useApp, useGo } from '@/state';
import { colors, space } from '@/theme';
import { Icon } from '../../inputs/ui/icons';
import type { Brief } from '../model/context';
import type { Reference } from '../model/types';
import { ActorTag, whenText } from './ctxBits';

/** Splits brief text at `[n]` citations so they show in blue and open that reference. */
export function CitedText({ text, refsBySeq, projectId, size = 'md', numberOfLines }: { text: string; refsBySeq: Map<number, Reference>; projectId: Id; size?: 'base' | 'md'; numberOfLines?: number }) {
  const go = useGo();
  const parts = text.split(/(\[\d+\])/);
  return (
    <Text size={size} numberOfLines={numberOfLines} style={{ lineHeight: size === 'md' ? 26 : 22 }}>
      {parts.map((p, i) => {
        const m = /^\[(\d+)\]$/.exec(p);
        const r = m ? refsBySeq.get(Number(m[1])) : undefined;
        if (!m) return p;
        return (
          <Text key={i} size={size} mono weight="semibold" color="info" onPress={r ? () => go({ view: 'references', projectId, focusId: r.id }) : undefined}>
            {` ${p} `}
          </Text>
        );
      })}
    </Text>
  );
}

/** C1's [0] card: the project brief, one line per section, then 「读完整简报 ›」. */
export function BriefCard({ projectId, brief, refs }: { projectId: Id; brief: Brief; refs: Reference[] }) {
  const { t, fmtDay, today } = useApp();
  const go = useGo();
  const bySeq = new Map(refs.filter((r) => r.seq != null).map((r) => [r.seq!, r]));
  const cite = (s: { text: string; refs: number[] }) => (s.refs.length && !/\[\d+\]/.test(s.text) ? `${s.text} ${s.refs.map((n) => `[${n}]`).join(' ')}` : s.text);
  return (
    <Pressable testID="ctx-brief-card" accessibilityRole="button" onPress={() => go({ view: 'references', projectId, focusId: 'brief' })} style={st.card}>
      <View style={st.head}>
        <Text mono weight="semibold" color="textSecondary" tight>
          [0]
        </Text>
        <Text size="lg" weight="semibold" tight style={{ flex: 1 }} numberOfLines={1}>
          {t('ctx.brief' as MessageKey)}
        </Text>
        {brief.by ? <ActorTag by={brief.by} size="xs" /> : null}
        {brief.at ? (
          <Text size="xs" color="textTertiary">
            {whenText(t, fmtDay, brief.at, today)}
          </Text>
        ) : null}
      </View>
      {brief.sections.every((s) => !s.text.trim()) ? (
        <Text size="base" color="textTertiary">
          {t('ctx.briefEmpty' as MessageKey)}
        </Text>
      ) : null}
      {brief.sections.filter((s) => s.text.trim()).map((s) => (
        <View key={s.key} style={st.row}>
          <Text size="base" weight="semibold" color="textSecondary" style={st.label}>
            {s.title || t(`ctx.sec.${s.key}` as MessageKey)}
          </Text>
          <View style={{ flex: 1 }}>
            <CitedText text={cite(s)} refsBySeq={bySeq} projectId={projectId} size="base" numberOfLines={3} />
          </View>
        </View>
      ))}
      <View style={st.more}>
        <Text size="base" weight="medium" color="info">
          {t('ctx.readBrief' as MessageKey)}
        </Text>
        <Icon name="chevron-right" size={15} color={colors.info} />
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  card: { marginHorizontal: space[4], marginTop: space[3], padding: space[4], borderRadius: 14, backgroundColor: colors.sheet, borderWidth: 1, borderColor: colors.border, gap: space[2] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[2], marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3] },
  label: { width: 64 },
  more: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2, marginTop: 2 },
});
