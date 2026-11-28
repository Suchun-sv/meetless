import { Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useApp } from '@/state';
import { Platform } from 'react-native';
import type { MeetlessBridge } from '@meetless/client/bridge';
import { FileReadError, saveBytes } from '../../inputs/ui/files';
import { ReferenceError, type Reference } from '../model/types';
import { DOC_NAME, MAX_DOC_MB, mediaTypeFor } from '../model/view';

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

type Tp = (k: never, p?: Record<string, string | number>) => string;

/**
 * The text for a failed add or upload, each cause its own message: a bad field, an unsupported or
 * empty file, too large, the file could not be read, the network is down, or the upload was refused
 * (with the code or message in brackets). Never the generic 「无法连接」 for a non-network failure.
 */
export function refErrorText(t: Tp, errorText: (c: string) => string, code: string, field?: string, detail?: string): string {
  if (field === 'url') return t('ref.err.url' as never);
  if (field === 'path') return t('ref.err.path' as never);
  if (code === 'EMPTY_FILE') return t('ref.err.empty' as never);
  if (field === 'file' || code === 'BAD_TYPE') return t('ref.err.type' as never);
  if (code === 'TOO_LARGE') return t('ref.err.tooLarge' as never, { n: MAX_DOC_MB });
  if (code === 'FILE_READ') return t('ref.err.read' as never, { m: detail || code });
  if (code === 'REFERENCES_UNAVAILABLE') return t('ref.notLive' as never);
  if (code === 'NETWORK') {
    const offline = Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false;
    return offline ? t('ref.err.offline' as never) : t('ref.err.upload' as never, { m: detail || code });
  }
  if (code === 'UNEXPECTED') return t('ref.err.unexpected' as never, { m: detail || code });
  if (/^HTTP_\d+$/.test(code)) return t('ref.err.upload' as never, { m: code });
  return errorText(code);
}

/** Any thrown value as a ReferenceError, keeping its message (a TypeError is not a network error). */
export function asRefError(e: unknown): ReferenceError {
  if (e instanceof ReferenceError) return e;
  if (e instanceof FileReadError) return new ReferenceError('FILE_READ', undefined, e.message);
  return new ReferenceError('UNEXPECTED', undefined, e instanceof Error ? e.message : String(e));
}

/** Checks, reads and uploads one doc file; throws a ReferenceError naming what went wrong. */
export async function uploadDocFile(bridge: Pick<MeetlessBridge, 'uploadBlob'>, file: { name: string; size: number | null; arrayBuffer(): Promise<ArrayBuffer> }): Promise<{ blobHash: string; fileName: string; mediaType: string }> {
  if (!DOC_NAME.test(file.name)) throw new ReferenceError('BAD_TYPE', 'file');
  if (file.size != null && file.size > MAX_DOC_MB * 1024 * 1024) throw new ReferenceError('TOO_LARGE');
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (e) {
    throw new ReferenceError('FILE_READ', undefined, e instanceof Error ? e.message : String(e));
  }
  if (bytes.length === 0) throw new ReferenceError('EMPTY_FILE', 'file');
  const mediaType = mediaTypeFor(file.name);
  const up = await bridge.uploadBlob(bytes, mediaType);
  if (!up.ok) throw new ReferenceError(up.code, undefined, typeof up.details === 'string' ? up.details : undefined);
  return { blobHash: up.hash, fileName: file.name, mediaType };
}
