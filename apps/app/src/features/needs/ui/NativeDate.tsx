/** 选截止's native date picker: only on iOS (NativeDate.native.tsx); the web never loads the package. */
import type { IsoDate } from '@meetless/core';

export function NativeDate(_: { value: IsoDate | null; onChange: (due: IsoDate) => void; minimum?: IsoDate; locale?: string; testID?: string }) {
  return null;
}
