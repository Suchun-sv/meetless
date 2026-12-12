/** Native (phones): no desktop views. */
export const NATIVE = false;
export type Rect = { x: number; y: number; width: number; height: number };
export type Spec = { id: string; url: string; rect: Rect | null; visible: boolean };
export function putView(_: Spec) {}
export function dropView(_: string) {}
export const viewCmd = (_id: string, _action: string, _arg?: string) => undefined;
export function setCover(_reason: string, _on: boolean, _fast?: boolean) {}
export function useShot(_id: string): string | null {
  return null;
}
