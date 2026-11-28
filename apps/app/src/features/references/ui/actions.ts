import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useApp } from '@/state';
import { saveBytes } from '../../inputs/ui/files';
import type { Reference } from '../model/types';

/** 打开: a doc downloads (web) or goes to the share sheet (iOS); a link or GitHub repo opens; a local repo copies its path. */
export function useOpenReference(): (r: Reference) => void {
  const { bridge, notify, errorText, t } = useApp();
  return (r) => {
    if (r.doc) {
      void bridge.readBlob(r.doc.blobHash).then((x) => (x.ok ? saveBytes(x.bytes, r.doc!.fileName, r.doc!.mediaType) : notify('error', errorText(x.code))));
      return;
    }
    const url = r.link?.url ?? (r.repo?.source === 'github' ? r.repo.url : null);
    if (url) {
      void Linking.openURL(url);
      return;
    }
    if (r.repo) void Clipboard.setStringAsync(r.repo.path).then(() => notify('info', t('ref.copied')));
  };
}

/** The refusal text for a write: a named field's own copy, else errorText. */
export function refErrorText(t: (k: never) => string, errorText: (c: string) => string, code: string, field?: string): string {
  if (field === 'url') return t('ref.err.url' as never);
  if (field === 'path') return t('ref.err.path' as never);
  if (field === 'file') return t('ref.err.file' as never);
  if (code === 'REFERENCES_UNAVAILABLE') return t('ref.notLive' as never);
  return errorText(code);
}
