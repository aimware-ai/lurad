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
 * This base is shared by both agent profiles, so the transport the Host and the eval runner drive
 * is identical for each. The profile then decides what sits on top:
 *
 * - `dsh-baseline` (the Phase 3 eval baseline, decision 0008) adds only dsh's stock
 *   `agent-instructions`, so plain dsh loads `AGENTS.md`/`CLAUDE.md` from the lab the way it
 *   normally would. It gets none of Lurad's own prompts, tools or context handling.
 * - `lurad` is the Host as shipped; Lurad's Phase 3 features layer onto the base here.
 *
 * sdk-minimal carries no web tools, so neither profile can reach the internet from the lab.
 *
 * The file is JSON, which YAML reads as-is, so no value needs YAML quoting.
 */
import type { AgentProfile } from './config.js';
import type { LabSshFiles } from './ssh-files.js';
import { LAB_HOST_ALIAS } from './ssh-files.js';

export interface OverlayOptions {
  /** Which agent to build the overlay for. */
  readonly profile: AgentProfile;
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

/** dsh's stock instruction-file loader (AGENTS.md/CLAUDE.md), added only for the baseline. */
const AGENT_INSTRUCTIONS = '@deepseek-ai/dsh-agent-instructions';
/** dsh-base's own per-chain byte cap for instruction files; the plugin requires it. */
const AGENT_INSTRUCTIONS_MAX_BYTES = 65_536;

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
  const inserts: {
    readonly id: string;
    readonly name: string;
    readonly config?: Readonly<Record<string, unknown>>;
  }[] = [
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
  ];

  // The baseline runs plain dsh, so it gets dsh's own instruction-file loading. `lurad-lab` pins
  // the session to the lab, so this reads AGENTS.md/CLAUDE.md from the lab workspace. The Lurad
  // profile adds its own instruction loader (LURAD.md and AGENTS.md) instead, so it is not here.
  if (options.profile === 'dsh-baseline') {
    inserts.push({
      id: 'agent-instructions',
      name: AGENT_INSTRUCTIONS,
      config: { maxBytes: AGENT_INSTRUCTIONS_MAX_BYTES },
    });
  }

  inserts.push(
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
  );

  return [
    { id: 'persistent-bash', disabled: true },
    { id: 'persistent-pwsh', disabled: true },
    { id: 'terminal-bash', disabled: true },
    { id: 'terminal-pwsh', disabled: true },
    { id: 'tool-fs', config: { read: true, readImage: false, write: true, edit: true } },
    { insert: inserts },
  ];
}
