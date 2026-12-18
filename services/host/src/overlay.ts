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
 * is identical for each. The profile decides how instruction files are loaded and what else sits
 * on top:
 *
 * - `dsh-baseline` (the Phase 3 eval baseline, decision 0008) keeps dsh's own host-aware
 *   `agent-instructions` (`AGENTS.md`/`CLAUDE.md`) and gets none of Lurad's prompts, tools or
 *   context handling.
 * - `lurad` is the Host as shipped: it replaces dsh's default persona with Lurad's own named
 *   system-prompt sections (`lurad-prompt`, text from `@lurad/prompts`); dsh's loader reads the
 *   agent's local working directory, which in Lurad is not the lab (decision 0005), so instead the
 *   Host reads `AGENTS.md` then `LURAD.md` from the lab itself and injects the merged text through
 *   `lurad-instructions` (LURAD.md wins). Lurad's other Phase 3 features layer onto the base here.
 *
 * sdk-minimal carries no web tools, so neither profile can reach the internet from the lab.
 *
 * The file is JSON, which YAML reads as-is, so no value needs YAML quoting.
 */
import { LURAD_TOOL_NAMES } from '@lurad/plugins/tools';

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
  readonly instructionsPlugin: string;
  readonly promptPlugin: string;
  readonly scopePlugin: string;
  readonly toolsPlugin: string;
  /**
   * The merged `AGENTS.md`/`LURAD.md` text the Host read from the lab, for the `lurad` profile.
   * Omitted when no instruction file is present; the baseline ignores it.
   */
  readonly instructions?: string;
  /**
   * The exercise's authorised scope, rendered as course-policy text, for the `lurad` profile.
   * Omitted when the exercise sets no scope; the baseline ignores it.
   */
  readonly scope?: string;
  /**
   * Lurad's own system-prompt sections (from `@lurad/prompts`), for the `lurad` profile. When set,
   * the overlay blanks dsh's default persona and registers these through `lurad-prompt`. The
   * baseline ignores it and keeps dsh's persona.
   */
  readonly promptSections?: readonly {
    readonly name: string;
    readonly order: number;
    readonly text: string;
  }[];
  /** Node inside the attack box; pinned so dsh never tries to download one into an offline lab. */
  readonly labNode?: string;
}

/**
 * The baseline's instruction loader: dsh's own host-aware `agent-instructions` with its default
 * candidates (`AGENTS.md`/`CLAUDE.md`) and a 64 KiB cap. This is plain dsh's behaviour; the
 * `lurad` profile replaces it with `lurad-instructions` fed by the Host's own lab read.
 */
const AGENT_INSTRUCTIONS = '@deepseek-ai/dsh-agent-instructions';

function baselineInstructions(): {
  readonly id: string;
  readonly name: string;
  readonly config: Readonly<Record<string, unknown>>;
} {
  return { id: 'agent-instructions', name: AGENT_INSTRUCTIONS, config: { maxBytes: 65_536 } };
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

  // Lurad replaces dsh's persona with its own named sections (lurad-prompt); the baseline keeps
  // dsh's persona. The persona blanking itself is a top-level config patch, applied below.
  if (options.profile === 'lurad' && options.promptSections !== undefined) {
    inserts.push({
      id: 'lurad-prompt',
      name: slash(options.promptPlugin),
      config: { sections: options.promptSections },
    });
  }

  // Lurad injects the exercise's authorised scope as course policy, right after the persona and
  // before the instruction files (the blueprint's request order). The baseline is told no scope.
  if (options.profile === 'lurad' && options.scope !== undefined) {
    inserts.push({
      id: 'lurad-scope',
      name: slash(options.scopePlugin),
      config: { text: options.scope },
    });
  }

  // The baseline keeps dsh's own loader. Lurad injects the text the Host read from the lab through
  // lurad-instructions; when no instruction file is present the Host omits it and nothing is added.
  if (options.profile === 'dsh-baseline') {
    inserts.push(baselineInstructions());
  } else if (options.instructions !== undefined) {
    inserts.push({
      id: 'lurad-instructions',
      name: slash(options.instructionsPlugin),
      config: { text: options.instructions },
    });
  }

  // Lurad's lab tools (run_scan, submit_flag) are `independent`, which lurad-lab's guard denies
  // unless the names are listed. Only the lurad profile registers them, so only it allows them; the
  // baseline keeps an empty list, so its guard is unchanged.
  const labConfig: Record<string, unknown> = { host: LAB_HOST_ALIAS, cwd: options.workdir };
  if (options.profile === 'lurad') {
    labConfig.independentTools = [...LURAD_TOOL_NAMES];
  }
  inserts.push(
    {
      id: 'lurad-lab',
      name: slash(options.labPlugin),
      config: labConfig,
    },
    {
      id: 'lurad-bridge',
      name: slash(options.bridgePlugin),
      config: { out: 3, in: 4 },
    },
  );

  // Lurad's toolset forwards its lab tools to the Host over lurad-bridge (decision 0011). It injects
  // `luradBridge`, so it is inserted after the bridge. The baseline gets no Lurad tools.
  if (options.profile === 'lurad') {
    inserts.push({ id: 'lurad-tools', name: slash(options.toolsPlugin) });
  }

  const entries: OverlayEntry[] = [
    { id: 'persistent-bash', disabled: true },
    { id: 'persistent-pwsh', disabled: true },
    { id: 'terminal-bash', disabled: true },
    { id: 'terminal-pwsh', disabled: true },
    { id: 'tool-fs', config: { read: true, readImage: false, write: true, edit: true } },
  ];
  // Lurad owns the persona through lurad-prompt, so blank dsh's default prefix; the baseline keeps
  // it ("You are a helpful software engineer assistant.").
  if (options.profile === 'lurad' && options.promptSections !== undefined) {
    entries.push({ id: 'system-prompt', config: { personaPrefix: '' } });
  }
  entries.push({ insert: inserts });
  return entries;
}
