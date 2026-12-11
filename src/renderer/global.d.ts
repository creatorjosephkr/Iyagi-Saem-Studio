import type { FlowCutApi } from '../main/preload';

declare global {
  const __APP_VERSION__: string | undefined;
  interface Window {
    flowcut: FlowCutApi;
    __flowcutInitOverlay?: (
      timeline: import('../shared/types').TimelineState,
      width: number,
      height: number,
      format: import('../shared/types').VideoFormat,
    ) => boolean | Promise<boolean>;
    __flowcutRenderOverlay?: (timeSec: number) => string;
    __flowcutRenderOverlayPng?: (timeSec: number) => string;
    __flowcutRenderEmptyPng?: () => string;
  }
}

export {};
