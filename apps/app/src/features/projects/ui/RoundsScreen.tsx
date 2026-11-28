import { useState } from 'react';
import { Pressable } from 'react-native';
import { StyleSheet, View } from 'react-native';
import { daysBetween, projectRounds, SEP, type EventPayloads, type Id, type Round } from '@meetless/core';
import type { MessageKey } from '@meetless/i18n';
import { canSubmitRound, ddlStart, nextRoundDraft, roundCreateCommand, roundDraftError, roundUpdateCommand, type RoundDraft } from '@renderer/setup/model';
import { Button, Screen, Sheet, Text, TextField } from '@/components/ui';
import { newId, useApp, useProjectId } from '@/state';
import { colors, radius, space, useLayout } from '@/theme';
import { leftText } from '../../dashboard/model/rows';
import { spanRange } from '../../home/model/mine';
import { ProjectTimeline } from '../../timeline/ui/ProjectTimeline';
import { DateField, H2 } from './fields';

const STATUS_COLOR = { current: 'info', planned: 'textSecondary', delivered: 'success' } as const;

/** 「这是一个时间段（不是截止）」: a span (a trip, a block of days) is drawn striped and never counts as due. */
function SpanSwitch({ on, onChange, testID }: { on: boolean; onChange: (v: boolean) => void; testID: string }) {
  const { t } = useApp();
  return (
    <Pressable accessibilityRole="switch" accessibilityState={{ checked: on }} onPress={() => onChange(!on)} hitSlop={6} style={styles.sw} testID={testID}>
      <View style={[styles.track, on && styles.trackOn]}>
        <View style={[styles.knob, on && styles.knobOn]} />
      </View>
      <Text size="sm" color="textSecondary" tight>
        {t('pj.span')}
      </Text>
    </Pressable>
  );
}

/** A round may be deleted only while every need under it is dropped or parked (core refuses otherwise). */
const deletable = (needs: { roundId: Id | null; status: string }[], r: Round) => !needs.some((n) => n.roundId === r.id && n.status !== 'dropped' && n.status !== 'parked');

function RoundFields({ prefix, draft, onChange }: { prefix: string; draft: RoundDraft; onChange: (d: RoundDraft) => void }) {
  const { t } = useApp();
  return (
    <View style={styles.fields}>
      <View style={{ flex: 1, minWidth: 180 }}>
        <TextField value={draft.title} onChangeText={(v) => onChange({ ...draft, title: v })} placeholder={t('pj.roundTitle')} accessibilityLabel={t('pj.roundTitle')} testID={`${prefix}-title`} />
      </View>
      <DateField value={draft.start} onChange={(v) => onChange({ ...draft, start: v })} label={t('pj.roundStart')} testID={`${prefix}-start`} />
      <DateField value={draft.due} onChange={(v) => onChange({ ...draft, due: v })} label={t('pj.roundDue')} testID={`${prefix}-due`} />
    </View>
  );
}

/**
 * The project's DDLs: the timeline, one row per DDL (title, due date, days left, status as
 * coloured text) with 「设为当前」 on planned ones and inline edit on those not delivered, then
 * the add form. Delivered DDLs are frozen.
 */
export function RoundsScreen() {
  const { live, today, t, locale, fmtDay, submit, bridge, notify, errorText } = useApp();
  // Phones: the shell's large title already names the page.
  const { phone } = useLayout();
  const [deleting, setDeleting] = useState<Round | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  // 「删除截止」: round.updated { removed: true }, no undo. A 422 means needs still sit under it.
  const remove = async (r: Round) => {
    setDelBusy(true);
    const res = await bridge.submit({ id: newId('cmd'), type: 'round.updated', payload: { roundId: r.id, removed: true } });
    setDelBusy(false);
    setDeleting(null);
    if (res.kind === 'rejected') notify('error', res.code === 'INVALID_STATE_TRANSITION' ? t('pj.deleteHasNeeds') : errorText(res.code));
  };
  const projectId = useProjectId();
  const rounds = projectRounds(live, projectId);
  const [draft, setDraft] = useState<RoundDraft>(() => nextRoundDraft(rounds, today));
  const [addBusy, setAddBusy] = useState(false);
  const [addTried, setAddTried] = useState(false);
  const [editing, setEditing] = useState<Id | null>(null);
  const [editDraft, setEditDraft] = useState<RoundDraft | null>(null);
  const [editTried, setEditTried] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [addSpan, setAddSpan] = useState(false);
  const [editSpan, setEditSpan] = useState(false);

  if (!live.projects[projectId])
    return (
      <Screen>
        <Text color="textSecondary">{t('home.empty')}</Text>
      </Screen>
    );
  const addError = addTried ? roundDraftError(t, draft) : null;
  const addRound = async () => {
    setAddTried(true);
    if (!canSubmitRound(t, draft, addBusy)) return;
    const cmd = roundCreateCommand(projectId, draft, newId('rnd'), ddlStart(rounds, draft.due, today));
    setAddBusy(true);
    const r = await submit('round.created', { ...(cmd.payload as EventPayloads['round.created']), ...(addSpan ? { span: true } : {}) });
    setAddBusy(false);
    if (r.kind !== 'rejected') {
      setAddTried(false);
      setAddSpan(false);
      setDraft(nextRoundDraft([...rounds, { due: draft.due } as Round], today));
    }
  };
  const startEdit = (r: Round) => {
    setEditing(r.id);
    setEditDraft({ title: r.title, kind: r.kind, start: r.start, due: r.due });
    setEditSpan(r.span === true);
    setEditTried(false);
  };
  const saveEdit = async (r: Round) => {
    if (!editDraft) return;
    setEditTried(true);
    if (!canSubmitRound(t, editDraft, editBusy)) return;
    const cmd = roundUpdateCommand(r, editDraft);
    const spanChanged = editSpan !== (r.span === true);
    if (!cmd && !spanChanged) return setEditing(null);
    setEditBusy(true);
    const res = await submit('round.updated', { ...((cmd?.payload ?? { roundId: r.id }) as EventPayloads['round.updated']), ...(spanChanged ? { span: editSpan || null } : {}) });
    setEditBusy(false);
    if (res.kind !== 'rejected') setEditing(null);
  };

  return (
    <Screen title={phone ? undefined : t('pj.rounds')}>
      <View testID="page-rounds">
        <ProjectTimeline projectId={projectId} />
      </View>
      {rounds.length === 0 ? (
        <Text size="sm" color="textSecondary">
          {t('pj.noRounds')}
        </Text>
      ) : (
        <View style={{ gap: space[2] }}>
          {rounds.map((r) => {
            const isEditing = editing === r.id && editDraft;
            return (
              <View key={r.id} style={styles.round} testID="round">
                {isEditing ? (
                  <View style={{ gap: space[2] }}>
                    <RoundFields prefix="round-edit" draft={editDraft} onChange={setEditDraft} />
                    <SpanSwitch on={editSpan} onChange={setEditSpan} testID="round-edit-span" />
                    {editTried && roundDraftError(t, editDraft) ? (
                      <Text size="sm" color="danger" testID="round-edit-error">
                        {roundDraftError(t, editDraft)!}
                      </Text>
                    ) : null}
                    <View style={styles.line}>
                      <Button size="sm" variant="primary" label={t('common.save')} busy={editBusy} testID="round-edit-save" onPress={() => void saveEdit(r)} />
                      <Button size="sm" variant="ghost" label={t('common.cancel')} onPress={() => setEditing(null)} />
                    </View>
                  </View>
                ) : (
                  <View style={styles.line}>
                    <Text style={{ flex: 1, minWidth: 160 }}>
                      {r.title || t('round', { n: r.n })}
                      <Text size="sm" color="textSecondary">
                        {r.span ? `${SEP}${spanRange(r.start, r.due, locale)}` : `${SEP}${fmtDay(r.due)}${r.status !== 'delivered' ? `${SEP}${leftText(t, daysBetween(today, r.due))}` : ''}`}
                      </Text>
                    </Text>
                    <Text size="xs" weight="medium" color={STATUS_COLOR[r.status]} tight>
                      {t(`round.${r.status}` as MessageKey)}
                    </Text>
                    {r.status === 'planned' ? <Button size="sm" label={t('round.makeCurrent')} testID="round-start-now" onPress={() => void submit('round.started', { roundId: r.id })} /> : null}
                    {r.status !== 'delivered' ? <Button size="sm" label={t('pj.edit')} testID="round-edit" onPress={() => startEdit(r)} /> : null}
                    {deletable(Object.values(live.needs), r) ? (
                      <Pressable accessibilityRole="button" hitSlop={6} onPress={() => setDeleting(r)} testID="round-delete">
                        <Text size="sm" tight style={{ color: colors.destructive }}>
                          {t(r.span ? 'pj.deleteSpan' : 'pj.delete')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      <H2>{t('pj.addRound')}</H2>
      <View style={{ gap: space[2] }}>
        <RoundFields prefix="round" draft={draft} onChange={setDraft} />
        <SpanSwitch on={addSpan} onChange={setAddSpan} testID="round-span" />
        {addError ? (
          <Text size="sm" color="danger" testID="round-error">
            {addError}
          </Text>
        ) : null}
        <Button variant="primary" label={t('pj.addRound')} busy={addBusy} testID="round-add" onPress={() => void addRound()} style={{ alignSelf: 'flex-start' }} />
      </View>
      <Sheet
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={deleting ? deleting.title || t('round', { n: deleting.n }) : undefined}
        footer={
          <View style={{ flexDirection: 'row', gap: space[2], justifyContent: 'flex-end' }}>
            <Button label={t('common.cancel')} onPress={() => setDeleting(null)} />
            <Pressable accessibilityRole="button" disabled={delBusy} onPress={() => deleting && void remove(deleting)} style={styles.delBtn} testID="round-delete-confirm">
              <Text weight="medium" color="textInverse" tight>
                {t(deleting?.span ? 'pj.deleteSpan' : 'pj.delete')}
              </Text>
            </Pressable>
          </View>
        }
      >
        <Text color="textSecondary">{t('pj.deleteNote')}</Text>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  delBtn: { backgroundColor: colors.destructive, borderRadius: radius.md, minHeight: 36, paddingHorizontal: space[4], alignItems: 'center', justifyContent: 'center' },
  sw: { flexDirection: 'row', alignItems: 'center', gap: space[2], alignSelf: 'flex-start' },
  track: { width: 30, height: 18, borderRadius: 9, backgroundColor: colors.borderStrong, padding: 2 },
  trackOn: { backgroundColor: colors.text },
  knob: { width: 14, height: 14, borderRadius: 7, backgroundColor: colors.bg },
  knobOn: { transform: [{ translateX: 12 }] },
  fields: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], alignItems: 'center' },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space[2] },
  round: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: space[3], backgroundColor: colors.bg },
});
