import { forwardRef } from 'react';
import { WorkFrame } from '../WorkFrame';
import type { FrameHandle, FrameState } from './WsFrame.web';

/** Phones never show the workspace (they use /p/:pid/work); a plain WebView keeps the import whole. */
export const ELECTRON = false;
export type { FrameHandle, FrameState };
export const WsFrame = forwardRef<FrameHandle, { url: string; title: string; paneId: string; frameId: string; visible: boolean; onState: (s: FrameState) => void; onFocus: () => void; passThrough: boolean }>(function WsFrame({ url, title }) {
  return <WorkFrame url={url} title={title} />;
});
