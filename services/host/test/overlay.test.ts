import { describe, expect, it } from 'vitest';

import type { AgentProfile } from '../src/config.js';
import { ATTACK_BOX_NODE, buildOverlay } from '../src/overlay.js';

const make = (profile: AgentProfile) =>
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
  });

const overlay = make('lurad');
const inserted = overlay.flatMap((entry) => ('insert' in entry ? entry.insert : []));
const byId = (id: string) => inserted.find((entry) => entry.id === id);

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

  it('gives the Lurad profile no stock dsh instruction loader', () => {
    expect(byId('agent-instructions')).toBeUndefined();
  });

  it('gives the baseline dsh its own AGENTS.md/CLAUDE.md loader, before the lab plugins', () => {
    const baselineById = (id: string) => baselineInserts.find((entry) => entry.id === id);
    expect(baselineById('agent-instructions')).toEqual({
      id: 'agent-instructions',
      name: '@deepseek-ai/dsh-agent-instructions',
      config: { maxBytes: 65_536 },
    });
    const ids = baselineInserts.map((entry) => entry.id);
    expect(ids.indexOf('agent-instructions')).toBeLessThan(ids.indexOf('lurad-lab'));
    // Both profiles keep the same lab-safety transport.
    expect(baselineById('exec-host-ssh')?.config).toEqual(byId('exec-host-ssh')?.config);
    expect(baselineById('lurad-bridge')).toEqual(byId('lurad-bridge'));
  });
});
