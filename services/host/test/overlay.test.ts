import { describe, expect, it } from 'vitest';

import type { AgentProfile } from '../src/config.js';
import { ATTACK_BOX_NODE, buildOverlay } from '../src/overlay.js';

const make = (profile: AgentProfile, instructions?: string) =>
  buildOverlay({
    profile,
    ssh: {
      dir: 'C:\\state\\labs\\lab-1',
      configFile: 'C:\\state\\labs\\lab-1\\config',
      identityFile: 'C:\\state\\labs\\lab-1\\client_ed25519',
      knownHostsFile: 'C:\\state\\labs\\lab-1\\known_hosts',
      dshKnownHostsFile: 'C:\\state\\labs\\lab-1\\known_hosts_dsh',
    },
    hostKeyFingerprint: 'SHA256:abc',
    workdir: '/home/student/work',
    sshCommand: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
    sshKeygenCommand: 'ssh-keygen',
    labPlugin: 'C:\\repo\\packages\\plugins\\dist\\lab.js',
    bridgePlugin: '/repo/packages/plugins/dist/bridge.js',
    instructionsPlugin: 'C:\\repo\\packages\\plugins\\dist\\instructions.js',
    ...(instructions !== undefined ? { instructions } : {}),
  });

const overlay = make('lurad');
const inserted = overlay.flatMap((entry) => ('insert' in entry ? entry.insert : []));
const byId = (id: string) => inserted.find((entry) => entry.id === id);

const withInstructions = make('lurad', 'AGENTS rules\n\nLURAD rules').flatMap((entry) =>
  'insert' in entry ? entry.insert : [],
);

const baselineInserts = make('dsh-baseline').flatMap((entry) =>
  'insert' in entry ? entry.insert : [],
);

describe('buildOverlay', () => {
  it('turns off every shell that would run on this computer', () => {
    for (const id of ['persistent-bash', 'persistent-pwsh', 'terminal-bash', 'terminal-pwsh']) {
      expect(overlay).toContainEqual({ id, disabled: true });
    }
  });

  it('binds the agent to the lab through SSH with the pinned key', () => {
    expect(byId('exec-host-ssh')?.config).toEqual({
      handle: 'lab',
      displayName: 'Student lab',
      host: 'lab',
      configFile: 'C:/state/labs/lab-1/config',
      hostKeys: ['SHA256:abc'],
      knownHostsFile: 'C:/state/labs/lab-1/known_hosts_dsh',
      ssh: ['C:/Windows/System32/OpenSSH/ssh.exe'],
      sshKeygen: ['ssh-keygen'],
      node: ATTACK_BOX_NODE,
    });
    expect(byId('lurad-lab')).toEqual({
      id: 'lurad-lab',
      name: 'C:/repo/packages/plugins/dist/lab.js',
      config: { host: 'lab', cwd: '/home/student/work' },
    });
    expect(byId('lurad-bridge')?.config).toEqual({ out: 3, in: 4 });
  });

  it('keeps host switching at its default (off)', () => {
    expect(byId('tool-exec-host')).toEqual({
      id: 'tool-exec-host',
      name: '@deepseek-ai/dsh-tool-exec-host',
    });
  });

  it('is plain JSON', () => {
    expect(JSON.parse(JSON.stringify(overlay))).toEqual(overlay);
  });

  it('injects the Host-read instruction text for Lurad through lurad-instructions', () => {
    const entry = withInstructions.find((item) => item.id === 'lurad-instructions');
    expect(entry).toEqual({
      id: 'lurad-instructions',
      name: 'C:/repo/packages/plugins/dist/instructions.js',
      config: { text: 'AGENTS rules\n\nLURAD rules' },
    });
    const ids = withInstructions.map((item) => item.id);
    expect(ids.indexOf('lurad-instructions')).toBeLessThan(ids.indexOf('lurad-lab'));
    // Lurad never loads dsh's own instruction plugin.
    expect(withInstructions.some((item) => item.id === 'agent-instructions')).toBe(false);
  });

  it('adds no instruction plugin for Lurad when the lab has no instruction files', () => {
    expect(byId('lurad-instructions')).toBeUndefined();
    expect(byId('agent-instructions')).toBeUndefined();
  });

  it('gives the baseline dsh its own AGENTS.md/CLAUDE.md loader instead', () => {
    const baselineById = (id: string) => baselineInserts.find((entry) => entry.id === id);
    expect(baselineById('agent-instructions')).toEqual({
      id: 'agent-instructions',
      name: '@deepseek-ai/dsh-agent-instructions',
      config: { maxBytes: 65_536 },
    });
    // Both profiles keep the same lab-safety transport.
    expect(baselineById('exec-host-ssh')?.config).toEqual(byId('exec-host-ssh')?.config);
    expect(baselineById('lurad-bridge')).toEqual(byId('lurad-bridge'));
  });
});
