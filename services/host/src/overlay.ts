/**
 * Lurad's profile overlay for the DeepSeek Harness (`dsh --profile sdk-minimal --patch <file>`).
 *
 * `sdk-minimal` is dsh's smallest complete SDK runtime. The overlay changes it so the agent has
 * exactly one machine, the student's lab:
 *
 * - it turns off every shell that would run on this computer (persistent and terminal bash and
 *   PowerShell);
 * - it adds the bash tool, file search and file editing, which run on whichever machine the
 *   session is bound to, and dsh's SSH execution host for the lab;
 * - it adds `lurad-lab`, which binds every agent to the lab and refuses any call that would run
 *   elsewhere, and `lurad-bridge`, the Host's live-stream and stop channel;
 * - host switching stays off (`tool-exec-host` default), so the model cannot move off the lab.
 *
 * The file is JSON, which YAML reads as-is, so no value needs YAML quoting.
 */
import type { LabSshFiles } from './ssh-files.js';
import { LAB_HOST_ALIAS } from './ssh-files.js';

export interface OverlayOptions {
  readonly ssh: LabSshFiles;
  /** The lab's pinned host key, `SHA256:...`. */
  readonly hostKeyFingerprint: string;
  /** The student's workspace inside the attack box. */
  readonly workdir: string;
  /** `ssh` and `ssh-keygen` executables (no options). */
  readonly sshCommand: string;
  readonly sshKeygenCommand: string;
  /** Absolute paths of the built Lurad plugins. */
  readonly labPlugin: string;
  readonly bridgePlugin: string;
  /** Node inside the attack box; pinned so dsh never tries to download one into an offline lab. */
  readonly labNode?: string;
}

/** The attack-box image's Node (labs/images/attack-box). */
export const ATTACK_BOX_NODE = '/usr/local/bin/node';

/** Forward slashes: dsh and OpenSSH accept them on Windows too, and they need no escaping. */
const slash = (path: string) => path.replaceAll('\\', '/');

export type OverlayEntry =
  | { readonly id: string; readonly disabled: true }
  | { readonly id: string; readonly config: Readonly<Record<string, unknown>> }
  | {
      readonly insert: readonly {
        readonly id: string;
        readonly name: string;
        readonly config?: Readonly<Record<string, unknown>>;
      }[];
    };

export function buildOverlay(options: OverlayOptions): OverlayEntry[] {
  return [
    { id: 'persistent-bash', disabled: true },
    { id: 'persistent-pwsh', disabled: true },
    { id: 'terminal-bash', disabled: true },
    { id: 'terminal-pwsh', disabled: true },
    { id: 'tool-fs', config: { read: true, readImage: false, write: true, edit: true } },
    {
      insert: [
        { id: 'shell-env', name: '@deepseek-ai/dsh-shell-env' },
        { id: 'bash-local', name: '@deepseek-ai/dsh-bash-local' },
        { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash' },
        {
          id: 'tool-fs-search',
          name: '@deepseek-ai/dsh-tool-fs-search',
          config: { sampleOverCapGlobResults: false },
        },
        { id: 'exec-host', name: '@deepseek-ai/dsh-exec-host' },
        {
          id: 'exec-host-ssh',
          name: '@deepseek-ai/dsh-exec-host-ssh',
          config: {
            handle: LAB_HOST_ALIAS,
            displayName: 'Student lab',
            host: LAB_HOST_ALIAS,
            configFile: slash(options.ssh.configFile),
            hostKeys: [options.hostKeyFingerprint],
            knownHostsFile: slash(options.ssh.dshKnownHostsFile),
            ssh: [slash(options.sshCommand)],
            sshKeygen: [slash(options.sshKeygenCommand)],
            node: options.labNode ?? ATTACK_BOX_NODE,
          },
        },
        { id: 'tool-exec-host', name: '@deepseek-ai/dsh-tool-exec-host' },
        {
          id: 'lurad-lab',
          name: slash(options.labPlugin),
          config: { host: LAB_HOST_ALIAS, cwd: options.workdir },
        },
        {
          id: 'lurad-bridge',
          name: slash(options.bridgePlugin),
          config: { out: 3, in: 4 },
        },
      ],
    },
  ];
}
