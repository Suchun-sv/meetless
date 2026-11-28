/** A brand-new need: kind, title, acceptance (external) or expect and verify (hypothesis), DDL and the only-me switch. */
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Segmented, Sheet, Text, TextField } from '@/components/ui';
import { newId, useApp, useGo } from '@/state';
import { space } from '@/theme';
import { clip, currentDeadline, projectRounds, type Id, type NeedKind } from '@meetless/core';
import { DueSheet } from './ui/DueSheet';
import type { DuePick } from './model/due';
import { ddlStart } from '../../../../desktop/src/renderer/setup/model';
import { runCmds } from '../confirm/model/run';
import { newNeedCommand } from './model/edit';
import { Chip, Row } from './ui/kit';

export function NewNeedSheet({ open, projectId, onClose }: { open: boolean; projectId: Id; onClose: () => void }) {
  const { t, live, today, submit, notify, errorText, api } = useApp();
  const go = useGo();
  const [needId, setNeedId] = useState(() => newId('n'));
  const [kind, setKind] = useState<NeedKind>('ext');
  const [title, setTitle] = useState('');
  const [accept, setAccept] = useState('');
  const [expect, setExpect] = useState('');
  const [verify, setVerify] = useState('');
  const [roundId, setRoundId] = useState<Id | null>(null);
  const [priv, setPriv] = useState(false);
  const [busy, setBusy] = useState(false);
  /** A new date picked in 选截止: the deadline is created with the need. */
  const [newRound, setNewRound] = useState<{ due: string; title: string } | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    if (!open) return;
    setNeedId(newId('n'));
    setTitle('');
    setAccept('');
    setExpect('');
    setVerify('');
    setPriv(false);
    // The deadline is required: the current one (never a span) to start with, else the user picks one.
    setRoundId(currentDeadline(live, projectId)?.id ?? null);
    setNewRound(null);
    // Reset only when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const [roundIdNew] = useState(() => newId('rnd'));
  const cmd = newNeedCommand({ kind, title, accept, expect, verify, roundId: newRound ? roundIdNew : roundId, private: priv }, projectId, needId, today, t('nn.manual'));
  const hasDeadline = !!newRound || !!roundId;
  /** S2's need.create (every need gets a deadline); 'missing' when this server or client has no such route. */
  const createViaRoute = async (): Promise<'done' | 'refused' | 'missing'> => {
    if (!cmd) return 'refused';
    const p = cmd.payload as Record<string, unknown>;
    const body: Record<string, unknown> = {
      projectId,
      needId,
      kind: p.kind,
      title: p.title,
      ...(p.accept !== undefined ? { accept: p.accept } : {}),
      ...(p.expect !== undefined ? { expect: p.expect } : {}),
      ...(p.verify !== undefined ? { verify: p.verify } : {}),
      private: p.private,
      source: p.source,
      ...(newRound ? { due: newRound.due, roundTitle: newRound.title || title } : { roundId }),
    };
    const r = await (api as unknown as (n: string, i: Record<string, unknown>) => Promise<{ ok: boolean; code?: string }>)('need.create', body);
    if (r.ok) return 'done';
    if (/NOT_AVAILABLE|UNKNOWN|ROUTE|HTTP_404|NOT_FOUND/.test(r.code ?? '')) return 'missing';
    notify('error', errorText(r.code ?? 'NETWORK'));
    return 'refused';
  };
  const create = async () => {
    if (!cmd) return;
    setBusy(true);
    try {
      const viaRoute = await createViaRoute();
      if (viaRoute === 'done') {
        onClose();
        go({ view: 'board', projectId, needId });
        return;
      }
      if (viaRoute === 'refused') return;
      const rounds0 = projectRounds(live, projectId);
      const pre = newRound
        ? [{ type: 'round.created' as const, payload: { roundId: roundIdNew, projectId, title: clip(newRound.title || title, 40), kind: 'hard' as const, start: ddlStart(rounds0, newRound.due, today), due: newRound.due } }]
        : [];
      if (await runCmds([...pre, cmd], submit)) {
        onClose();
        go({ view: 'board', projectId, needId });
      }
    } catch {
      notify('error', errorText('NETWORK'));
    } finally {
      setBusy(false);
    }
  };
  const rounds = projectRounds(live, projectId).filter((r) => r.status !== 'delivered' && !r.span && !r.removed);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('nn.title')}
      footer={
        <>
          <Button label={t('common.cancel')} variant="ghost" onPress={onClose} disabled={busy} />
          <Button testID="nn-create" label={t('nn.create')} variant="primary" busy={busy} disabled={!cmd || !hasDeadline} onPress={create} />
        </>
      }
    >
      <Segmented value={kind} options={(['ext', 'hyp'] as const).map((k) => ({ value: k, label: t(`kind.${k}`) }))} onChange={setKind} />
      <TextField testID="nn-title" label={t('nn.titlePh')} value={title} onChangeText={setTitle} editable={!busy} />
      {kind === 'ext' ? (
        <TextField label={t('nn.accept')} value={accept} onChangeText={setAccept} editable={!busy} />
      ) : (
        <>
          <TextField label={t('nn.expect')} value={expect} onChangeText={setExpect} editable={!busy} />
          <TextField label={t('nn.verify')} value={verify} onChangeText={setVerify} editable={!busy} />
        </>
      )}
      <View style={{ gap: space[1] }}>
        <Text size="sm" weight="medium" color="textSecondary" tight>
          {t('nn.round')}
        </Text>
        <Row wrap>
          {rounds.map((r) => (
            <Chip key={r.id} label={r.title || t('round', { n: r.n })} on={!newRound && roundId === r.id} onPress={() => (setRoundId(r.id), setNewRound(null))} />
          ))}
          <Chip testID="nn-other-date" label={newRound ? t('due.newChip', { d: newRound.due.slice(5).replace('-', '/') }) : t('due.other')} on={!!newRound} onPress={() => setPicking(true)} />
        </Row>
      </View>
      {!hasDeadline ? (
        <Text size="sm" color="warning">
          {t('due.required')}
        </Text>
      ) : null}
      <DueSheet
        open={picking}
        onClose={() => setPicking(false)}
        projectId={projectId}
        items={[{ id: 'new', text: title || t('nn.title') }]}
        defaultTitle={title || t('nn.title')}
        onConfirm={(picks: Map<string, DuePick>) => {
          const pk = picks.get('new');
          setPicking(false);
          if (!pk) return;
          if (pk.kind === 'round') {
            setRoundId(pk.roundId);
            setNewRound(null);
          } else setNewRound({ due: pk.due, title: pk.title });
        }}
      />
      <Segmented value={priv ? 'only' : 'project'} options={[{ value: 'project', label: t('pv.project') }, { value: 'only', label: t('pv.only') }]} onChange={(v) => setPriv(v === 'only')} />
    </Sheet>
  );
}
