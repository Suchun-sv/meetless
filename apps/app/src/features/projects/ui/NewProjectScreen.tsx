import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { newProjectCommands } from '@renderer/setup/model';
import { Button, Screen, Text, TextField } from '@/components/ui';
import { newId, useApp, useGo } from '@/state';
import { colors, space } from '@/theme';
import { DateField } from './fields';
import { nav, newProjectPrefs, slug, useNav } from '@/features/switcher/model';

/**
 * A name, an optional description, optional DDLs (a name and a date each, 「再加一个」), and
 * create: `project.created` then a `round.created` per DDL, then the new project's 看板.
 */
export function NewProjectScreen() {
  const { t, submit, today, api, notify, errorText } = useApp();
  const go = useGo();
  // 设置 › 新建项目: a Paseo project too, by default (flippable here).
  const npd = newProjectPrefs(useNav());
  const [paseoOn, setPaseoOn] = useState<boolean | null>(null);
  const paseo = paseoOn ?? npd.paseo;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [ddls, setDdls] = useState<{ title: string; due: string }[]>([{ title: '', due: '' }]);
  const [busy, setBusy] = useState(false);
  const setDdl = (i: number, patch: Partial<{ title: string; due: string }>) => setDdls((cur) => cur.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const create = async () => {
    if (busy) return;
    const projectId = newId('p');
    const cmds = newProjectCommands({ projectId, name, description, ddls, today, roundId: () => newId('rnd') });
    if (!cmds.length) return;
    setBusy(true);
    let ok = true;
    for (const cmd of cmds) {
      const r = await submit(cmd.type, cmd.payload);
      if (r.kind === 'rejected') {
        ok = cmd.type !== 'project.created';
        break;
      }
    }
    if (ok && paseo) {
      const r = await (api as unknown as (n: string, i: Record<string, unknown>) => Promise<{ ok: boolean; code?: string }>)('paseo.createProject', {
        projectId,
        title: name.trim(),
        cwd: `${npd.root}/${slug(name)}`,
        startAgent: npd.agent,
      });
      if (!r.ok) notify('error', errorText(r.code ?? 'NETWORK'));
    }
    setBusy(false);
    if (ok) {
      nav.visit(projectId);
      go({ view: 'dash', projectId }, { replace: true });
    }
  };
  return (
    <Screen title={t('pj.title')}>
      <View style={{ gap: space[3] }} testID="page-newProject">
        <TextField value={name} onChangeText={setName} placeholder={t('pj.namePh')} accessibilityLabel={t('pj.name')} testID="project-name" onSubmitEditing={() => void create()} />
        <TextField value={description} onChangeText={setDescription} placeholder={t('pj.descr')} accessibilityLabel={t('pj.descr')} testID="project-descr" />
        <Text size="sm" color="textTertiary" tight>
          {t('pj.ddls')}
        </Text>
        {ddls.map((d, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: space[2], flexWrap: 'wrap', alignItems: 'center' }}>
            <View style={{ flex: 1, minWidth: 180 }}>
              <TextField value={d.title} onChangeText={(v) => setDdl(i, { title: v })} placeholder={t('pj.ddlTitle')} accessibilityLabel={t('pj.ddlTitle')} testID="np-ddl-title" />
            </View>
            <DateField value={d.due} onChange={(v) => setDdl(i, { due: v })} label={t('pj.ddlDue')} testID="np-ddl-due" />
          </View>
        ))}
        <Pressable accessibilityRole="button" testID="np-ddl-add" onPress={() => setDdls((cur) => [...cur, { title: '', due: '' }])} style={{ alignSelf: 'flex-start' }} hitSlop={8}>
          <Text size="sm" color="textSecondary">
            {t('pj.addDdl')}
          </Text>
        </Pressable>
        <Pressable accessibilityRole="switch" accessibilityState={{ checked: paseo }} testID="np-paseo" onPress={() => setPaseoOn(!paseo)} style={{ flexDirection: 'row', alignItems: 'center', gap: space[3], minHeight: 40 }}>
          <View style={{ width: 34, height: 20, borderRadius: 10, padding: 2, backgroundColor: paseo ? colors.text : colors.borderStrong }}>
            <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: colors.bg, transform: [{ translateX: paseo ? 14 : 0 }] }} />
          </View>
          <Text size="sm" style={{ flex: 1 }}>
            {t('sw.planPaseo', { dir: `${npd.root}/${slug(name || '…')}` })}
          </Text>
        </Pressable>
        <Button variant="primary" label={t('pj.create')} disabled={!name.trim() || busy} busy={busy} testID="project-create" onPress={() => void create()} style={{ alignSelf: 'flex-start' }} />
      </View>
    </Screen>
  );
}
