/**
 * The preload script: exposes `window.lurad` ({@link LuradBridge}) and nothing else.
 *
 * It runs sandboxed with context isolation, so it is bundled into one CommonJS file and may use
 * only `electron`'s `contextBridge` and `ipcRenderer`. It forwards plain data; it never exposes
 * `ipcRenderer` itself.
 */
import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';

import type { ClientMessage, HostMessage } from '@lurad/protocol';

import { CHANNELS } from '../shared/bridge.js';
import type { LinkStatus, LuradBridge } from '../shared/bridge.js';

// T names what main sends on the channel; IPC itself carries untyped structured clones.
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function listen<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, value: T) => {
    listener(value);
  };
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const bridge: LuradBridge = {
  send(message: ClientMessage) {
    ipcRenderer.send(CHANNELS.send, message);
  },
  status() {
    return ipcRenderer.invoke(CHANNELS.status) as Promise<LinkStatus>;
  },
  onMessage(listener) {
    return listen<HostMessage>(CHANNELS.message, listener);
  },
  onStatus(listener) {
    return listen<LinkStatus>(CHANNELS.linkStatus, listener);
  },
};

contextBridge.exposeInMainWorld('lurad', bridge);
