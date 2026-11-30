import { createContext, useContext } from 'react';
import { useWindowDimensions } from 'react-native';
import { layout } from './tokens';

export interface LayoutInfo {
  width: number;
  height: number;
  /** Phone layout: drawer nav, sheets, one column. */
  phone: boolean;
  /** Wide enough for a side pane next to the content. */
  wide: boolean;
  /** A region laid out as a phone inside a wide window (the workbench side panel): sheets stay in it. */
  frame?: { left: number; top: number; width: number; bottom: number };
}

/** A region that lays out as if the window were this (the workbench side panel renders the phone UI). */
export const LayoutOverride = createContext<Partial<LayoutInfo> | null>(null);

/** Window-based breakpoints. Screens that need their own width use onLayout (container width). */
export function useLayout(): LayoutInfo {
  const { width, height } = useWindowDimensions();
  const o = useContext(LayoutOverride);
  return { width, height, phone: width < layout.phoneMax, wide: width >= 1100, ...o };
}
