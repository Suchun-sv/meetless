import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { API_ROUTES } from '@meetless/api';
import type { Id } from '@meetless/core';
import { useApp, type AppApi } from '@/state';
import { mockReferences } from './mock';
import { ReferenceError, type AddReference, type DeletedReference, type LocalRepo, type Reference, type ReferenceDetail, type ReferenceList, type UpdateReference } from './types';

/*
 * The project reference library through the app's `api()` (S2's references.* routes), so it works on
 * web, iOS and desktop. Until the routes are in @meetless/api a local mock stands in, but only in dev
 * builds, with EXPO_PUBLIC_REF_MOCK=1, or `?refmock=1` on web where the mock is allowed at all.
 */

const MOCK_ALLOWED = __DEV__ || process.env.EXPO_PUBLIC_REF_MOCK === '1';
const EXPLICIT_MOCK = MOCK_ALLOWED && Platform.OS === 'web' && typeof location !== 'undefined' && /[?&]refmock=/.test(location.search);
const HAS_ROUTES = 'references.list' in API_ROUTES;

/** live: the server; mock: the dev stand-in; off: neither (a production build before the routes ship). */
export const REFERENCES_MODE: 'live' | 'mock' | 'off' = EXPLICIT_MOCK ? 'mock' : HAS_ROUTES ? 'live' : MOCK_ALLOWED ? 'mock' : 'off';

type RawApi = (name: string, input: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; code: string; details?: unknown }>;

async function call<T>(api: AppApi['api'], name: string, input: Record<string, unknown>): Promise<T> {
  const r = await (api as unknown as RawApi)(name, input);
  if (r.ok) return r.data as T;
  const field = (r.details as { field?: string } | undefined)?.field;
  throw new ReferenceError(r.code, field);
}

export interface ReferencesClient {
  list(projectId: Id, needId?: Id | null): Promise<ReferenceList>;
  get(projectId: Id, id: string): Promise<ReferenceDetail>;
  /** Repos under ~/github for the add sheet; empty until the server offers the list. */
  repos(): Promise<LocalRepo[]>;
  add(projectId: Id, a: AddReference): Promise<Reference>;
  update(projectId: Id, id: string, u: UpdateReference): Promise<Reference>;
  remove(projectId: Id, id: string): Promise<void>;
  deleted(projectId: Id): Promise<DeletedReference[]>;
  restore(projectId: Id, id: string): Promise<Reference>;
  purge(projectId: Id, id: string): Promise<void>;
}

function apiClient(api: AppApi['api']): ReferencesClient {
  return {
    list: (projectId, needId) => call(api, 'references.list', needId ? { projectId, needId } : { projectId }),
    get: (projectId, id) => call(api, 'references.get', { projectId, referenceId: id }),
    repos: async () => ('references.repos' in API_ROUTES ? (await call<{ repos: LocalRepo[] }>(api, 'references.repos', {})).repos : []),
    add: (projectId, a) => call(api, 'references.add', { projectId, ...a }),
    update: (projectId, id, u) => call(api, 'references.update', { projectId, referenceId: id, ...u }),
    remove: async (projectId, id) => void (await call(api, 'references.remove', { projectId, referenceId: id })),
    deleted: async (projectId) => (await call<{ references: DeletedReference[] }>(api, 'references.deleted', { projectId })).references,
    restore: (projectId, id) => call(api, 'references.restore', { projectId, referenceId: id }),
    purge: async (projectId, id) => void (await call(api, 'references.purge', { projectId, referenceId: id })),
  };
}

const offClient: ReferencesClient = {
  list: async () => ({ references: [], byNeed: {} }),
  get: async () => Promise.reject(new ReferenceError('REFERENCES_UNAVAILABLE')),
  repos: async () => [],
  add: async () => Promise.reject(new ReferenceError('REFERENCES_UNAVAILABLE')),
  update: async () => Promise.reject(new ReferenceError('REFERENCES_UNAVAILABLE')),
  remove: async () => Promise.reject(new ReferenceError('REFERENCES_UNAVAILABLE')),
  deleted: async () => [],
  restore: async () => Promise.reject(new ReferenceError('REFERENCES_UNAVAILABLE')),
  purge: async () => Promise.reject(new ReferenceError('REFERENCES_UNAVAILABLE')),
};

export function useReferencesClient(): ReferencesClient {
  const { api, live } = useApp();
  if (REFERENCES_MODE === 'mock') mockReferences.bindNeeds((pid, code) => Object.values(live.needs).find((n) => n.projectId === pid && n.code === code)?.id ?? null);
  const ref = useRef<ReferencesClient | null>(null);
  if (!ref.current) ref.current = REFERENCES_MODE === 'live' ? apiClient(api) : REFERENCES_MODE === 'mock' ? mockReferences : offClient;
  return ref.current;
}

/* A tiny change bus so the page and every 「参考 N 份」 row refresh after a write. */
const listeners = new Set<() => void>();
export function referencesChanged(): void {
  for (const l of listeners) l();
}

/** One reference with its detail (doc text, README, tree), refetched on writes and while it clones. */
export function useReference(projectId: Id, id: string): { data: ReferenceDetail | null; error: string | null } {
  const client = useReferencesClient();
  const [data, setData] = useState<ReferenceDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  useEffect(() => {
    listeners.add(reload);
    return () => void listeners.delete(reload);
  }, [reload]);
  useEffect(() => {
    let alive = true;
    client
      .get(projectId, id)
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e: unknown) => alive && setError(e instanceof ReferenceError ? e.code : 'NETWORK'));
    return () => {
      alive = false;
    };
  }, [client, projectId, id, tick]);
  const waiting = data?.repo?.state === 'cloning' || (!!data && data.purpose === null && Date.now() - Date.parse(data.addedAt) < 60_000);
  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(reload, 3000);
    return () => clearInterval(t);
  }, [waiting, reload]);
  return { data, error };
}

/** The project's references (optionally only those linked to `needId`), refetched on writes and while a repo clones. */
export function useReferences(projectId: Id, needId?: Id | null): { data: ReferenceList | null; error: string | null; reload: () => void } {
  const client = useReferencesClient();
  const [data, setData] = useState<ReferenceList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  useEffect(() => {
    listeners.add(reload);
    return () => void listeners.delete(reload);
  }, [reload]);
  useEffect(() => {
    let alive = true;
    client
      .list(projectId, needId)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => alive && setError(e instanceof ReferenceError ? e.code : 'NETWORK'));
    return () => {
      alive = false;
    };
  }, [client, projectId, needId, tick]);
  // Poll while a repo clones, or for a minute after an add with no purpose (the server prefills it).
  const fresh = (r: Reference) => r.purpose === null && Date.now() - Date.parse(r.addedAt) < 60_000;
  const cloning = data?.references.some((r) => r.repo?.state === 'cloning' || fresh(r)) ?? false;
  useEffect(() => {
    if (!cloning) return undefined;
    const id = setInterval(reload, 3000);
    return () => clearInterval(id);
  }, [cloning, reload]);
  return { data, error, reload };
}
