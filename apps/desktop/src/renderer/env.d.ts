import type { LuradBridge } from '../shared/bridge.js';

declare global {
  interface Window {
    /** The preload bridge; the window's only way to reach the Host. */
    readonly lurad: LuradBridge;
  }
}
