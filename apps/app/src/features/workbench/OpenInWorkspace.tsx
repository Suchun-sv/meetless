import { useState } from 'react';
import { Linking, Platform } from 'react-native';
import type { WorkLayout } from '@meetless/api';
import type { Id } from '@meetless/core';
import { Button, MenuSheet } from '@/components/ui';
import { useApp } from '@/state';
import { layer, openWs, PANE_NAMES, wsOpen } from './model';

type RawApi = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; code: string }>;

/**
 * 「在工作区打开」 for a file (a PDF): asks which pane (AI区 / 草稿区 / 产出区, the project's own names),
 * gets a signed link (POST /v1/file-open) and opens it there as a tab named after the file; on a
 * phone, or where there is no workspace, the link opens in the browser.
 */
export function OpenInWorkspaceButton({ projectId, hash, name, size = 'sm', variant }: { projectId: Id; hash: string; name: string; size?: 'sm' | 'md'; variant?: 'ghost' }) {
  const { t, notify, errorText, api } = useApp();
  const [picking, setPicking] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const desk = Platform.OS === 'web' && typeof window !== 'undefined' && window.innerWidth >= 900;
  const link = async (): Promise<string | null> => {
    const res = await (api as unknown as RawApi)('files.open', { hash, name });
    if (res.ok) {
      const u = (res.data as { url: string }).url;
      return u.startsWith('/') && typeof window !== 'undefined' && /^https?:/.test(window.location.origin) ? window.location.origin + u : u;
    }
    notify('error', errorText(res.code));
    return null;
  };
  const start = async () => {
    if (!desk) {
      setBusy(true);
      const url = await link();
      setBusy(false);
      if (url) void Linking.openURL(url);
      return;
    }
    const r = await (api as unknown as RawApi)('workbench.get', { projectId });
    const layout = r.ok ? ((r.data as { layout: WorkLayout | null }).layout ?? null) : null;
    setPicking(PANE_NAMES.map((n, i) => layout?.panes[i]?.name || n));
  };
  const open = async (pane: number) => {
    setPicking(null);
    setBusy(true);
    const url = await link();
    setBusy(false);
    if (!url) return;
    openWs.open(projectId);
    if (layer.get().mode === 'full') layer.set('side');
    // The workspace mounts (or shows) first, then takes the tab.
    setTimeout(() => wsOpen.emit({ projectId, url, pane, label: name }), wsOpen.has() ? 150 : 900);
  };
  return (
    <>
      <Button testID="open-in-ws" size={size} variant={variant} label={t('wb.openIn')} busy={busy} onPress={() => void start()} />
      {picking ? <MenuSheet open onClose={() => setPicking(null)} title={t('wb.openInTitle')} items={picking.map((n, i) => ({ label: n, onPress: () => void open(i), testID: `open-in-ws-${i}` }))} /> : null}
    </>
  );
}

export const isPdf = (name: string | null | undefined, mediaType?: string | null) => mediaType === 'application/pdf' || /\.pdf$/i.test(name ?? '');
