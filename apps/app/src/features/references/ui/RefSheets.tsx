import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { clip, isOpen, noDots, projectNeeds, type Id } from '@meetless/core';
import { Button, Sheet, Text, TextField } from '@/components/ui';
import { useApp } from '@/state';
import { colors, radius, space } from '@/theme';
import { NeedTicks } from '../../artifacts/ui/Sheets';
import { Icon } from '../../inputs/ui/icons';
import { pickFile, type PickedFile } from '../../inputs/ui/files';
import { referencesChanged, useReferencesClient } from '../model/client';
import { ReferenceError, type LocalRepo, type Reference, type ReferenceKind } from '../model/types';
import { ago, DOC_NAME, DOC_TYPES, mediaTypeFor, repoTarget } from '../model/view';
import { refErrorText } from './actions';
import { KIND_ICON } from './bits';

function useNeedOptions(projectId: Id) {
  const { live } = useApp();
  return projectNeeds(live, projectId)
    .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || a.code.localeCompare(b.code, undefined, { numeric: true }))
    .map((n) => ({ id: n.id, code: n.code, title: n.title }));
}

const SEG: readonly ReferenceKind[] = ['doc', 'link', 'repo'];

/** R4's three-way switch with icons: 文件 / 链接 / 仓库. */
function KindSwitch({ value, onChange }: { value: ReferenceKind; onChange: (k: ReferenceKind) => void }) {
  const { t } = useApp();
  return (
    <View style={st.seg} accessibilityRole="tablist">
      {SEG.map((k) => {
        const on = k === value;
        return (
          <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={t(`ref.tab.${k}` as never)} onPress={() => onChange(k)} style={[st.segItem, on && st.segOn]}>
            <Icon name={KIND_ICON[k]} size={15} color={on ? colors.text : colors.textSecondary} />
            <Text size="base" weight="medium" color={on ? 'text' : 'textSecondary'} tight>
              {t(`ref.tab.${k}` as never)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function FieldLabel({ children, ai }: { children: string; ai?: boolean }) {
  const { t } = useApp();
  return (
    <View style={st.fl}>
      <Text size="xs" weight="semibold" color="textTertiary">
        {children}
      </Text>
      {ai ? (
        <View style={st.aif}>
          <Text size="xs" color="ai" tight>
            {t('ref.f.aiPrefill')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** R4 添加参考: a file (uploaded first), a link, or a repo picked from ~/github or a pasted GitHub URL. */
export function AddReferenceSheet({ open, projectId, onClose }: { open: boolean; projectId: Id; onClose: () => void }) {
  const { t, bridge, errorText, notify, today } = useApp();
  const client = useReferencesClient();
  const needs = useNeedOptions(projectId);
  const [kind, setKind] = useState<ReferenceKind>('doc');
  const [file, setFile] = useState<PickedFile | null>(null);
  const [url, setUrl] = useState('');
  const [repos, setRepos] = useState<LocalRepo[] | null>(null);
  const [repoPath, setRepoPath] = useState<string | null>(null);
  const [allRepos, setAllRepos] = useState(false);
  const [ghUrl, setGhUrl] = useState('');
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [needIds, setNeedIds] = useState<Id[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ field?: string; text: string } | null>(null);

  useEffect(() => {
    if (!open || kind !== 'repo' || repos !== null) return;
    void client.repos().then(setRepos, () => setRepos([]));
  }, [open, kind, repos, client]);

  const reset = () => {
    setFile(null);
    setUrl('');
    setRepoPath(null);
    setGhUrl('');
    setTitle('');
    setPurpose('');
    setNeedIds([]);
    setErr(null);
  };
  const ready = kind === 'doc' ? !!file : kind === 'link' ? url.trim().length > 0 : !!repoPath || ghUrl.trim().length > 0;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const common = { title: title.trim() || undefined, purpose: purpose.trim() || undefined, needIds };
      if (kind === 'doc') {
        if (!file || !DOC_NAME.test(file.name)) throw new ReferenceError('BAD_REQUEST', 'file');
        const mediaType = mediaTypeFor(file.name);
        const up = await bridge.uploadBlob(new Uint8Array(await file.arrayBuffer()), mediaType);
        if (!up.ok) throw new ReferenceError(up.code);
        await client.add(projectId, { kind, ...common, blobHash: up.hash, fileName: file.name, mediaType });
      } else if (kind === 'link') {
        await client.add(projectId, { kind, ...common, url: url.trim() });
      } else {
        await client.add(projectId, { kind, ...common, ...(ghUrl.trim() ? repoTarget(ghUrl) : { path: repoPath! }) });
      }
      referencesChanged();
      notify('info', t('ref.added'));
      reset();
      onClose();
    } catch (e) {
      const re = e instanceof ReferenceError ? e : new ReferenceError('NETWORK');
      setErr({ field: re.field, text: refErrorText(t as never, errorText, re.code, re.field) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('ref.add')}
      height="auto"
      footer={<Button testID="ref-add-go" label={t('ref.add')} variant="primary" busy={busy} disabled={!ready} onPress={() => void submit()} style={{ flex: 1, minHeight: 44 }} />}
    >
      <KindSwitch
        value={kind}
        onChange={(k) => {
          setKind(k);
          setErr(null);
        }}
      />

      {kind === 'doc' ? (
        <View style={{ gap: space[1] }}>
          <Pressable testID="ref-pick-file" accessibilityRole="button" onPress={() => void pickFile([...DOC_TYPES]).then((f) => f && setFile(f))} style={st.drop}>
            <Icon name="file-text" size={16} />
            <Text size="base" color={file ? 'text' : 'textTertiary'} numberOfLines={1} style={{ flex: 1 }}>
              {file ? noDots(file.name) : t('ref.f.file')}
            </Text>
          </Pressable>
          <Text size="xs" color={err?.field === 'file' ? 'danger' : 'textTertiary'}>
            {err?.field === 'file' ? err.text : t('ref.f.fileTypes')}
          </Text>
        </View>
      ) : null}

      {kind === 'link' ? <TextField testID="ref-url" label={t('ref.f.url')} value={url} onChangeText={setUrl} placeholder="https://" autoCapitalize="none" keyboardType="url" error={err?.field === 'url' ? err.text : null} /> : null}

      {kind === 'repo' ? (
        <View style={{ gap: space[2] }}>
          {repos && repos.length > 0 ? (
            <>
              <FieldLabel>{t('ref.f.repos')}</FieldLabel>
              <View style={st.repos}>
                {(allRepos ? repos : repos.slice(0, 5)).map((r, i) => {
                  const on = repoPath === r.path && !ghUrl.trim();
                  return (
                    <Pressable
                      key={r.path}
                      testID="ref-repo-pick"
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      onPress={() => {
                        setRepoPath(r.path);
                        setGhUrl('');
                      }}
                      style={[st.rp, i > 0 && st.rpSep, on && st.rpOn]}
                    >
                      <View style={[st.rad, on && st.radOn]} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text size="md" mono weight="semibold" numberOfLines={1}>
                          {r.name}
                        </Text>
                        <Text size="xs" color="textTertiary">
                          {[r.branch ? t('ref.branch', { b: r.branch }) : null, r.lastCommitAt ? t('ref.lastCommit', { t: ago(t as never, r.lastCommitAt, today) }) : null].filter(Boolean).join('　')}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
              {repos.length > 5 ? (
                <Button testID="ref-repos-all" label={allRepos ? t('ref.f.reposLess') : t('ref.f.reposAll', { n: repos.length })} variant="link" size="sm" onPress={() => setAllRepos((x) => !x)} style={{ alignSelf: 'flex-start' }} />
              ) : null}
            </>
          ) : null}
          <TextField
            testID="ref-repo"
            value={ghUrl}
            onChangeText={(v) => {
              setGhUrl(v);
              if (v.trim()) setRepoPath(null);
            }}
            placeholder={repos && repos.length > 0 ? t('ref.f.gh') : t('ref.f.repo')}
            autoCapitalize="none"
            style={st.dashed}
            hint={repos && repos.length > 0 ? undefined : t('ref.f.repoHint')}
            error={err?.field === 'url' || err?.field === 'path' ? err.text : null}
          />
          <View style={st.ronote}>
            <Icon name="lock" size={15} color={colors.info} />
            <Text size="sm" color="info" style={{ flex: 1 }}>
              <Text size="sm" weight="semibold" color="info">
                {t('ref.roTitle')}
              </Text>
              {`　${t('ref.roBody')}`}
            </Text>
          </View>
        </View>
      ) : null}

      {kind !== 'repo' ? <TextField testID="ref-title" label={t('ref.f.title')} value={title} onChangeText={setTitle} /> : null}
      <View style={{ gap: space[1] }}>
        <FieldLabel ai>{t('ref.purposeL')}</FieldLabel>
        <TextField testID="ref-purpose" value={purpose} onChangeText={setPurpose} placeholder={t('ref.f.purposePh')} style={st.fi} />
      </View>
      {needs.length > 0 ? (
        <View style={{ gap: space[1] }}>
          <FieldLabel>{t('ref.link')}</FieldLabel>
          <View style={st.nsel}>
            {needs.map((n) => {
              const on = needIds.includes(n.id);
              return (
                <Pressable key={n.id} testID="ref-need-chip" accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={`${n.code} ${n.title}`} onPress={() => setNeedIds((xs) => (on ? xs.filter((x) => x !== n.id) : [...xs, n.id]))} style={[st.ns, on && st.nsOn]}>
                  <Text size="sm" mono color={on ? 'textInverse' : 'textSecondary'} tight>
                    {n.code}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      {err && !err.field ? <Text color="danger">{err.text}</Text> : null}
    </Sheet>
  );
}

/** 编辑用途: one line; saving clears the AI mark. */
export function PurposeSheet({ reference, onClose }: { reference: Reference; onClose: () => void }) {
  const { t, errorText } = useApp();
  const client = useReferencesClient();
  const [purpose, setPurpose] = useState(reference.purpose ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      await client.update(reference.projectId, reference.id, { purpose: purpose.trim() });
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
      title={t('ref.editPurpose')}
      height="auto"
      footer={
        <>
          <Button label={t('common.cancel')} onPress={onClose} />
          <Button testID="ref-purpose-save" label={t('common.save')} variant="primary" busy={busy} onPress={() => void save()} />
        </>
      }
    >
      <Text size="sm" color="textSecondary">
        {`${reference.seq != null ? `[${reference.seq}] ` : ''}${clip(noDots(reference.title), 60)}`}
      </Text>
      <TextField testID="ref-purpose-edit" value={purpose} onChangeText={setPurpose} placeholder={t('ref.noPurpose')} autoFocus error={err} />
    </Sheet>
  );
}

/** 关联需求: tick the needs this reference supports. */
export function LinkNeedsRefSheet({ reference, onClose }: { reference: Reference; onClose: () => void }) {
  const { t, errorText } = useApp();
  const client = useReferencesClient();
  const needs = useNeedOptions(reference.projectId);
  const [selected, setSelected] = useState<Id[]>(reference.needIds);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      await client.update(reference.projectId, reference.id, { needIds: selected });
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
      title={t('ref.link')}
      footer={
        <>
          <Button label={t('common.cancel')} onPress={onClose} />
          <Button testID="ref-link-save" label={t('common.save')} variant="primary" busy={busy} onPress={() => void save()} />
        </>
      }
    >
      {needs.length === 0 ? <Text color="textSecondary">{t('af.needsNone')}</Text> : <NeedTicks needs={needs} selected={selected} onToggle={(id) => setSelected((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]))} />}
      {err ? <Text color="danger">{err}</Text> : null}
    </Sheet>
  );
}

const st = StyleSheet.create({
  seg: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 10, padding: 2, height: 38 },
  segItem: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, borderRadius: 8 },
  segOn: { backgroundColor: colors.sheet, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  fl: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space[1] },
  aif: { backgroundColor: colors.aiBg, borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1 },
  drop: { flexDirection: 'row', alignItems: 'center', gap: space[2], minHeight: 44, paddingHorizontal: space[3], borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.borderStrong },
  repos: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, overflow: 'hidden' },
  rp: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9, paddingHorizontal: 12 },
  rpSep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
  rpOn: { backgroundColor: colors.infoBg },
  rad: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.borderStrong },
  radOn: { borderWidth: 6, borderColor: colors.text },
  dashed: { borderStyle: 'dashed', borderRadius: 10 },
  ronote: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: space[3], borderRadius: 10, backgroundColor: colors.infoBg },
  fi: { backgroundColor: colors.surface, borderColor: colors.surface, borderRadius: 10 },
  nsel: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  ns: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: radius.full, borderWidth: 1, borderColor: colors.borderStrong },
  nsOn: { backgroundColor: colors.text, borderColor: colors.text },
});
