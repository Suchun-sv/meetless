import { Platform, Share } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';

export interface PickedFile {
  name: string;
  size: number | null;
  /** The bytes, read the moment the file was picked; null when that read failed (see readError). */
  bytes: Uint8Array | null;
  readError: string | null;
  /** The in-memory copy: never goes back to the file, which a sync folder may change or evict meanwhile. */
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** A picked or dropped file with its bytes already in memory (or the reason they could not be read). */
export function heldFile(name: string, size: number | null, bytes: Uint8Array | null, readError: string | null): PickedFile {
  return {
    name,
    size,
    bytes,
    readError,
    arrayBuffer: async () => {
      if (!bytes) throw new FileReadError(readError ?? 'FILE_READ');
      return bytes.slice().buffer as ArrayBuffer;
    },
  };
}

/** Reads a browser File right now, keeping the bytes; a failure is kept as readError, not thrown. */
export async function holdWebFile(f: Blob, name: string): Promise<PickedFile> {
  try {
    return heldFile(name, f.size, new Uint8Array(await f.arrayBuffer()), null);
  } catch (e) {
    return heldFile(name, f.size, null, e instanceof Error ? e.message : String(e));
  }
}

/** Reading a picked file failed (not the network): carries the platform's message. */
export class FileReadError extends Error {
  readonly code = 'FILE_READ';
}

/**
 * The bytes of a local file URI (iOS document picker, camera). expo-file-system reads it directly:
 * RN's fetch() on a file:// URI with CJK or spaces in the name throws "Network request failed",
 * which used to surface as 「无法连接团队同步服务」. fetch stays as the last resort.
 */
export async function readUriBytes(uri: string): Promise<ArrayBuffer> {
  const tries: (() => Promise<ArrayBuffer>)[] = [
    () => new File(uri).arrayBuffer(),
    () => new File(encodeURI(decodeURI(uri))).arrayBuffer(),
    () => fetch(uri).then((r) => r.arrayBuffer()),
  ];
  let last: unknown = null;
  for (const t of tries) {
    try {
      return await t();
    } catch (e) {
      last = e;
    }
  }
  throw new FileReadError(last instanceof Error ? last.message : String(last));
}

/**
 * Opens the system file picker; null when cancelled. `types` are MIME types plus, on the web,
 * extensions (`.md`): a browser's accept list may not map .md to text/markdown, and the iOS picker
 * wants only MIME types/UTIs, so extensions are dropped there.
 */
export async function pickFile(types: readonly string[] | null): Promise<PickedFile | null> {
  const list = types ? (Platform.OS === 'web' ? [...types] : types.filter((x) => !x.startsWith('.'))) : null;
  const r = await DocumentPicker.getDocumentAsync({ type: list && list.length > 0 ? list : '*/*', copyToCacheDirectory: true, multiple: false });
  if (r.canceled) return null;
  const a = r.assets[0];
  if (!a) return null;
  // Read now: a File from iCloud, a sync folder or a download folder can go stale (NotReadableError)
  // between picking and submitting, so the bytes are held in memory from here on.
  const webFile = (a as { file?: Blob }).file;
  if (webFile) return holdWebFile(webFile, a.name);
  try {
    return heldFile(a.name, a.size ?? null, new Uint8Array(await readUriBytes(a.uri)), null);
  } catch (e) {
    return heldFile(a.name, a.size ?? null, null, e instanceof Error ? e.message : String(e));
  }
}

/** Saves bytes as a file: a download on the web, the share sheet on iOS. */
export async function saveBytes(bytes: Uint8Array, filename: string, mediaType: string): Promise<void> {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mediaType }));
    try {
      const el = document.createElement('a');
      el.href = url;
      el.download = filename;
      el.rel = 'noopener';
      document.body.appendChild(el);
      el.click();
      el.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return;
  }
  const f = new File(Paths.cache, filename.replace(/[/\\]/g, '_'));
  if (f.exists) f.delete();
  f.create();
  f.write(bytes);
  await Share.share({ url: f.uri, title: filename });
}
