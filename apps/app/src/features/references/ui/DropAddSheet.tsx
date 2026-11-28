import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { isOpen, noDots, projectNeeds, type Id } from '@meetless/core';
import { Button, Sheet, Text, TextField } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import { Icon } from '../../inputs/ui/icons';
import { referencesChanged, useReferencesClient } from '../model/client';
import { ReferenceError } from '../model/types';
import { mediaTypeFor, sizeText } from '../model/view';
import { refErrorText } from './actions';

type Row = { file: File; purpose: string; state: 'idle' | 'busy' | 'done' | 'error'; error?: string };

/**
 * The add sheet for files dropped on the 参考 page: one row per file with its own purpose (left
 * empty, the server prefills it), one shared set of linked needs, and one button that uploads and
 * adds them in order. A file that fails keeps its row with the reason; the rest go through.
 */
export function DropAddSheet({ projectId, files, onClose }: { projectId: Id; files: File[]; onClose: () => void }) {
  const { live, t, bridge, errorText, notify } = useApp();
  const client = useReferencesClient();
  const [rows, setRows] = useState<Row[]>(() => files.map((file) => ({ file, purpose: '', state: 'idle' })));
  const [needIds, setNeedIds] = useState<Id[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRows(files.map((file) => ({ file, purpose: '', state: 'idle' }))), [files]);
  const needs = projectNeeds(live, projectId).sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || a.code.localeCompare(b.code, undefined, { numeric: true }));
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    setBusy(true);
    let ok = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      if (r.state === 'done') continue;
      set(i, { state: 'busy', error: undefined });
      try {
        const mediaType = mediaTypeFor(r.file.name);
        const up = await bridge.uploadBlob(new Uint8Array(await r.file.arrayBuffer()), mediaType);
        if (!up.ok) throw new ReferenceError(up.code);
        await client.add(projectId, { kind: 'doc', blobHash: up.hash, fileName: r.file.name, mediaType, purpose: r.purpose.trim() || undefined, needIds });
        set(i, { state: 'done' });
        ok++;
      } catch (e) {
        const re = e instanceof ReferenceError ? e : new ReferenceError('NETWORK');
        set(i, { state: 'error', error: refErrorText(t as never, errorText, re.code, re.field) });
      }
    }
    setBusy(false);
    if (ok > 0) {
      referencesChanged();
      notify('info', t('ref.drop.added', { n: ok }));
    }
    setRows((rs) => {
      if (rs.every((x) => x.state === 'done')) onClose();
      return rs;
    });
  };

  const left = rows.filter((r) => r.state !== 'done').length;
  return (
    <Sheet
      open
      onClose={onClose}
      title={rows.length > 1 ? t('ref.drop.title', { n: rows.length }) : t('ref.add')}
      height="auto"
      footer={<Button testID="ref-drop-go" label={rows.length > 1 ? t('ref.drop.go', { n: left }) : t('ref.add')} variant="primary" busy={busy} disabled={left === 0} onPress={() => void submit()} style={{ flex: 1, minHeight: 44 }} />}
    >
      {rows.map((r, i) => (
        <View key={`${r.file.name}-${i}`} style={st.file} testID="ref-drop-row">
          <View style={st.fh}>
            <Icon name="file-text" size={16} />
            <Text size="base" weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
              {noDots(r.file.name)}
            </Text>
            <Text size="xs" color="textTertiary">
              {sizeText(t as never, r.file.size) ?? ''}
            </Text>
            {r.state === 'done' ? (
              <Text size="xs" color="success">
                {t('ref.drop.done')}
              </Text>
            ) : null}
          </View>
          <View style={st.fl}>
            <Text size="xs" weight="semibold" color="textTertiary">
              {t('ref.purposeL')}
            </Text>
            <View style={st.aif}>
              <Text size="xs" color="ai" tight>
                {t('ref.f.aiPrefill')}
              </Text>
            </View>
          </View>
          <TextField testID="ref-drop-purpose" value={r.purpose} onChangeText={(v) => set(i, { purpose: v })} placeholder={t('ref.f.purposePh')} editable={r.state !== 'done' && !busy} style={st.fi} error={r.error ?? null} />
        </View>
      ))}
      {needs.length > 0 ? (
        <View style={{ gap: space[1] }}>
          <Text size="xs" weight="semibold" color="textTertiary">
            {rows.length > 1 ? t('ref.drop.needs') : t('ref.link')}
          </Text>
          <View style={st.nsel}>
            {needs.map((n) => {
              const on = needIds.includes(n.id);
              return (
                <Pressable key={n.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${n.code} ${n.title}`} onPress={() => setNeedIds((xs) => (on ? xs.filter((x) => x !== n.id) : [...xs, n.id]))} style={[st.ns, on && st.nsOn]}>
                  <Text size="sm" mono color={on ? 'textInverse' : 'textSecondary'} tight>
                    {n.code}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
    </Sheet>
  );
}

const st = StyleSheet.create({
  file: { gap: space[1], paddingBottom: space[2], borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.hairline },
  fh: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  fl: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 },
  aif: { backgroundColor: colors.aiBg, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1 },
  fi: { backgroundColor: colors.surface, borderColor: colors.surface, borderRadius: 10 },
  nsel: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  ns: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: radius.full, borderWidth: 1, borderColor: colors.borderStrong },
  nsOn: { backgroundColor: colors.text, borderColor: colors.text },
});
