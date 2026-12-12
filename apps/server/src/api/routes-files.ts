import type { ApiName } from '@meetless/api';
import { fileOpenTickets } from '../file-open';
import { ApiError, type Handler } from './frame';
import { reqString } from './fields';

/** 「在工作区打开」: a signed link to a file the caller can read, for a workspace tab (no token there). */
export const FILE_HANDLERS: Partial<{ [K in ApiName]: Handler<K> }> = {
  'files.open': async ({ p, req, deps }) => {
    const hash = reqString(req.hash, 'hash');
    if (!/^[A-Za-z0-9:_-]{16,160}$/.test(hash) || !(await deps.service.canReadBlob(p.userId, hash))) throw new ApiError('NOT_AUTHORISED');
    const name = (typeof req.name === 'string' ? req.name : 'file').replace(/[\\/?#]+/g, ' ').trim().slice(0, 120) || 'file';
    const base = (deps.cfg.agentUrl ?? '').replace(/\/+$/, '');
    return { url: `${base}/v1/open/${fileOpenTickets(deps.cfg.dataDir).issue(p.userId, hash)}/${encodeURIComponent(name)}` };
  },
};
