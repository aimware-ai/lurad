/**
 * Lurad's Electron main process.
 *
 * It starts the Lurad Host before the window is shown, holds the Host's per-launch token, keeps
 * the one socket to the Host and relays messages to and from the window over a narrow IPC bridge.
 * The window itself is sandboxed, isolated and without Node.js: it holds no secrets and runs no
 * commands (blueprint, "Desktop shell and UI").
 */
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { BrowserWindow, app, ipcMain, session, shell } from 'electron';
import type { IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';

import { createLogger } from '@lurad/log';

import { CHANNELS } from '../shared/bridge.js';
import type { LinkStatus } from '../shared/bridge.js';
import { connectHost } from './host-link.js';
import type { HostLink } from './host-link.js';
import { hostEnvironment, startHostProcess } from './host-process.js';
import type { HostProcess } from './host-process.js';
import { devRendererOrigin, isOwnPage, validateClientMessage } from './security.js';
import type { RendererOrigin } from './security.js';

const log = createLogger('desktop');
const here = dirname(fileURLToPath(import.meta.url));
/** The window's background before the page paints: Lurad's ink. */
const INK = '#0b0f17';

app.enableSandbox();
/** A second launch hands focus to the first window and leaves. */
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

const devUrl = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;
/**
 * LURAD_GALLERY=1 (unpackaged builds only) shows every Lurad component instead of the
 * workspace, for the visual snapshot tests; no Host is started.
 */
const gallery = !app.isPackaged && process.env.LURAD_GALLERY === '1';
const page = gallery ? 'gallery.html' : 'index.html';
const rendererFile = join(here, '..', 'renderer', page);
const renderer: RendererOrigin =
  devUrl !== undefined && devUrl !== ''
    ? devRendererOrigin(devUrl)
    : { kind: 'file', url: pathToFileURL(rendererFile).href };

let window: BrowserWindow | undefined;
let host: HostProcess | undefined;
let link: HostLink | undefined;
let status: LinkStatus = { phase: 'starting' };
let quitting = false;

function setStatus(next: LinkStatus): void {
  status = next;
  if (next.phase === 'failed') log.error('the window has no Host', { error: next.error });
  window?.webContents.send(CHANNELS.linkStatus, next);
}

/** Every IPC message must come from the window's own top frame, showing the window's own page. */
function trusted(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
  if (window === undefined) return false;
  const contents = window.webContents;
  if (event.sender !== contents) return false;
  const main = contents.mainFrame;
  return event.senderFrame === main && isOwnPage(main.url, renderer);
}

function lockDown(contents: WebContents): void {
  contents.on('will-navigate', (event, url) => {
    if (!isOwnPage(url, renderer)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isOwnPage(url, renderer)) event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    // Links the window shows (documentation, for instance) open in the user's browser.
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
}

function createWindow(): BrowserWindow {
  const created = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Lurad',
    backgroundColor: INK,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '..', 'preload', 'index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  created.once('ready-to-show', () => {
    created.show();
  });
  created.on('closed', () => {
    window = undefined;
  });
  if (renderer.kind === 'dev') void created.loadURL(`${renderer.origin}/${page}`);
  else void created.loadFile(rendererFile);
  return created;
}

async function connect(): Promise<void> {
  const hostMain = fileURLToPath(import.meta.resolve('@lurad/host/main'));
  try {
    host = await startHostProcess({
      node:
        process.env.LURAD_NODE !== undefined && process.env.LURAD_NODE !== ''
          ? process.env.LURAD_NODE
          : 'node',
      hostMain,
      env: hostEnvironment(process.env),
      log,
    });
    void host.exited.then((why) => {
      if (!quitting) setStatus({ phase: 'failed', error: `The Host stopped (${why}).` });
    });
    link = await connectHost(host.url, host.token, {
      onMessage(message) {
        window?.webContents.send(CHANNELS.message, message);
      },
      onClose(reason) {
        link = undefined;
        if (!quitting) setStatus({ phase: 'failed', error: reason });
      },
    });
    setStatus({ phase: 'connected' });
  } catch (error) {
    setStatus({ phase: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
}

app.on('web-contents-created', (_event, contents) => {
  lockDown(contents);
});

app.on('second-instance', () => {
  if (window === undefined) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});

if (primary)
  void app.whenReady().then(() => {
    // The window asks for nothing: no camera, notifications, clipboard reads or anything else.
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => {
      callback(false);
    });
    session.defaultSession.setPermissionCheckHandler(() => false);

    ipcMain.on(CHANNELS.send, (event, value: unknown) => {
      if (!trusted(event)) return;
      const checked = validateClientMessage(value);
      if (checked === undefined) {
        log.warn('dropped a malformed message from the window');
        return;
      }
      link?.send(checked.json);
    });
    ipcMain.handle(CHANNELS.status, (event) => {
      if (!trusted(event)) throw new Error('refused');
      return status;
    });

    // The Host starts before the window is shown, so the first prompt is instant.
    if (!gallery) void connect();
    window = createWindow();
    window.webContents.on('did-finish-load', () => {
      window?.webContents.send(CHANNELS.linkStatus, status);
    });
  });

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', (event) => {
  if (quitting || host === undefined) return;
  // Stop the Host (and with it the agent and its child services) before leaving.
  event.preventDefault();
  quitting = true;
  link?.close();
  const running = host;
  void running.stop().finally(() => {
    host = undefined;
    app.quit();
  });
});
