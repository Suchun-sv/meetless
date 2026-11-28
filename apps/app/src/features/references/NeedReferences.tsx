import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { noDots, type Id } from '@meetless/core';
import { Button, Sheet, Text } from '@/components/ui';
import { useApp, useGo } from '@/state';
import { colors, radius, space } from '@/theme';
import { Icon } from '../inputs/ui/icons';
import { referencesChanged, useReferences, useReferencesClient } from './model/client';
import { ReferenceError, type Reference } from './model/types';
import { bySeq } from './model/view';
import { refErrorText } from './ui/actions';
import { KIND_ICON, ReadOnlyBadge, SeqLabel } from './ui/bits';

/**
 * 参考 N 份 in the need sheet (references-v1 R7; A2 mounts it): folded to one row, expanding in place
 * into [n] rows that open the reference, plus 「＋ 关联参考」 to link more of the project's references.
 * Renders nothing when the project has no references at all.
 */
export function NeedReferences({ projectId, needId }: { projectId: Id; needId: Id }) {
  const { t } = useApp();
  const go = useGo();
  const { data } = useReferences(projectId);
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const all = bySeq(data?.references ?? []);
  const items = all.filter((r) => r.needIds.includes(needId));
  if (all.length === 0) return null;
  return (
    <View testID="need-references">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => (items.length ? setOpen((x) => !x) : setPicking(true))} style={[st.head, !open && st.line]}>
        <Text size="md" color="textSecondary" style={st.label}>
          {t('ref.label')}
        </Text>
        <Text size="md" color={items.length ? 'text' : 'textTertiary'} style={{ flex: 1 }}>
          {items.length ? t('ref.needN', { n: items.length }) : t('ref.none')}
        </Text>
        <View style={{ transform: [{ rotate: open ? '-90deg' : items.length ? '90deg' : '0deg' }] }}>
          <Icon name="chevron-right" size={17} />
        </View>
      </Pressable>
      {open ? (
        <View style={st.box}>
          {items.map((r, i) => (
            <Pressable key={r.id} testID="need-reference" accessibilityRole="button" onPress={() => go({ view: 'references', projectId, focusId: r.id })} style={({ pressed }) => [st.row, i > 0 && st.sep, pressed && { backgroundColor: colors.hover }]}>
              <SeqLabel seq={r.seq} />
              <Icon name={KIND_ICON[r.kind]} size={17} color={colors.textSecondary} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text size="base" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
                    {noDots(r.title)}
                  </Text>
                  {r.kind === 'repo' ? <ReadOnlyBadge /> : null}
                </View>
                {r.purpose ? (
                  <Text size="sm" color="textSecondary" numberOfLines={1}>
                    {noDots(r.purpose)}
                  </Text>
                ) : null}
              </View>
              <Icon name="chevron-right" size={16} />
            </Pressable>
          ))}
          <Pressable testID="need-reference-link" accessibilityRole="button" onPress={() => setPicking(true)} style={[st.row, st.sep]}>
            <Icon name="plus" size={16} color={colors.info} />
            <Text size="base" color="info">
              {t('ref.linkRefs')}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {picking ? <LinkReferencesSheet projectId={projectId} needId={needId} all={all} onClose={() => setPicking(false)} /> : null}
    </View>
  );
}

/** 关联参考: tick which of the project's references support this need; each changed one is updated. */
function LinkReferencesSheet({ projectId, needId, all, onClose }: { projectId: Id; needId: Id; all: Reference[]; onClose: () => void }) {
  const { live, t, errorText } = useApp();
  const client = useReferencesClient();
  const [sel, setSel] = useState<string[]>(all.filter((r) => r.needIds.includes(needId)).map((r) => r.id));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const code = live.needs[needId]?.code ?? '';
  const save = async () => {
    setBusy(true);
    try {
      for (const r of all) {
        const want = sel.includes(r.id);
        const has = r.needIds.includes(needId);
        if (want !== has) await client.update(projectId, r.id, { needIds: want ? [...r.needIds, needId] : r.needIds.filter((x) => x !== needId) });
      }
      referencesChanged();
      onClose();
    } catch (e) {
      const re = e instanceof ReferenceError ? e : new ReferenceError('NETWORK');
      setErr(refErrorText(t as never, errorText, re.code, re.field));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={t('ref.linkRefs')}
      footer={
        <>
          <Button label={t('common.cancel')} onPress={onClose} />
          <Button testID="need-reference-save" label={t('common.save')} variant="primary" busy={busy} onPress={() => void save()} />
        </>
      }
    >
      <Text size="sm" color="textSecondary">
        {t('ref.pickRef', { code })}
      </Text>
      {all.map((r) => {
        const on = sel.includes(r.id);
        return (
          <Pressable key={r.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={() => setSel((xs) => (on ? xs.filter((x) => x !== r.id) : [...xs, r.id]))} style={[st.pick, on && st.pickOn]}>
            <SeqLabel seq={r.seq} />
            <Text size="base" numberOfLines={1} style={{ flex: 1 }}>
              {noDots(r.title)}
            </Text>
            <Text size="sm" weight="semibold" color={on ? 'text' : 'textTertiary'}>
              {on ? '✓' : ''}
            </Text>
          </Pressable>
        );
      })}
      {err ? <Text color="danger">{err}</Text> : null}
    </Sheet>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 48 },
  line: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
  label: { width: 100 },
  box: { backgroundColor: colors.surface, borderRadius: 12, paddingVertical: 4, marginBottom: space[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 12 },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  pick: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 40, paddingHorizontal: space[2], borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  pickOn: { backgroundColor: colors.selected, borderColor: colors.borderStrong },
});
