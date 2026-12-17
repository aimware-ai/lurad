/**
 * End to end against real Docker: build hello-lab, SSH into the attack box through the
 * transport the controller hands out, scan the target, check the isolation, delete the lab.
 * Run with `pnpm --filter @lurad/lab-controller test:docker`.
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { createLogger } from '@lurad/log';
import type { LabAccess, LabSummary } from '@lurad/protocol';
import { parseLabAccess } from '@lurad/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startLabController } from '../src/start.js';
import type { RunningLabController } from '../src/start.js';

const run = promisify(execFile);
const TOKEN = 'integration-test-token-0123456789abcdef';
const labsDir = fileURLToPath(new URL('../../../labs', import.meta.url));

let controller: RunningLabController;
let dir: string;
let lab: LabSummary | undefined;
let access: LabAccess;
let sshConfig: string;

async function api(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown }> {
  const response = await fetch(`${controller.url}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  return { status: response.status, json: text === '' ? undefined : (JSON.parse(text) as unknown) };
}

/** Run a command in the attack box over SSH, as a client of the controller would. */
async function ssh(command: string): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const { stdout, stderr } = await run('ssh', ['-F', sshConfig, 'lab', command], {
      timeout: 120_000,
    });
    return { stdout, stderr, code: 0 };
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: failed.stdout ?? '',
      stderr: failed.stderr ?? '',
      code: typeof failed.code === 'number' ? failed.code : -1,
    };
  }
}

async function labResources(labId: string): Promise<string> {
  const filter = `label=dev.lurad.lab=${labId}`;
  const out = await Promise.all(
    [
      ['container', 'ls', '--all', '--quiet', '--filter', filter],
      ['network', 'ls', '--quiet', '--filter', filter],
      ['volume', 'ls', '--quiet', '--filter', filter],
    ].map(async (args) => (await run('docker', args)).stdout.trim()),
  );
  return out.join('');
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lurad-lab-it-'));
  controller = await startLabController({
    token: TOKEN,
    labsDir,
    log: createLogger('lab-it', { level: 'warn' }),
  });
  const created = await api('POST', '/v1/labs', { exercise: 'hello-lab' });
  expect(created.status).toBe(201);
  const summary = created.json as LabSummary;
  lab = summary;
  const opened = await api('POST', `/v1/labs/${summary.id}/access`);
  expect(opened.status).toBe(200);
  access = parseLabAccess(opened.json);

  const path = (file: string) => join(dir, file).replaceAll('\\', '/');
  writeFileSync(join(dir, 'client'), access.clientKey.privateKey, { mode: 0o600 });
  writeFileSync(join(dir, 'known_hosts'), `lab ${access.hostKey.publicKey}\n`);
  sshConfig = path('ssh_config');
  writeFileSync(
    sshConfig,
    [
      'Host lab',
      `  User ${access.user}`,
      `  IdentityFile ${path('client')}`,
      '  IdentitiesOnly yes',
      '  IdentityAgent none',
      `  UserKnownHostsFile ${path('known_hosts')}`,
      '  GlobalKnownHostsFile none',
      '  StrictHostKeyChecking yes',
      '  BatchMode yes',
      `  ProxyCommand ${access.transport.join(' ')}`,
      '',
    ].join('\n'),
  );
});

afterAll(async () => {
  try {
    if (lab !== undefined) await api('DELETE', `/v1/labs/${lab.id}`);
  } finally {
    await controller.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

function current(): LabSummary {
  if (lab === undefined) throw new Error('the lab was not created');
  return lab;
}

describe('hello-lab on Docker', () => {
  it('is running with the attack box and the target', () => {
    expect(current().status).toBe('running');
    expect(current().machines.map((machine) => machine.name)).toEqual(['box', 'target']);
  });

  it('opens SSH as the student, with the pinned host key, in a read-only system', async () => {
    const result = await ssh(
      'id -un; pwd; test -d work && echo work-ok; touch /etc/x 2>&1 || true',
    );
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('student\n/home/student\nwork-ok\n');
    expect(result.stdout).toMatch(/Read-only file system/);
  });

  it('scans the target and finds its web server', async () => {
    const result = await ssh('nmap -sT -p 1-10000 -oG - target');
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/Ports: 8080\/open\/tcp/);
  });

  it('cannot reach the internet or the Docker host', async () => {
    const result = await ssh(
      'curl -s -m 5 -o /dev/null http://1.1.1.1/ && echo internet-open; getent hosts host.docker.internal && echo host-visible; ip route',
    );
    expect(result.stdout).not.toContain('internet-open');
    expect(result.stdout).not.toContain('host-visible');
    expect(result.stdout).not.toMatch(/^default/m);
  });

  it('rejects a client key the lab did not issue', async () => {
    const other = mkdtempSync(join(tmpdir(), 'lurad-lab-it-other-'));
    try {
      await run('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(other, 'k')]);
      const config = join(other, 'ssh_config').replaceAll('\\', '/');
      writeFileSync(
        config,
        `Host lab\n  User student\n  IdentityFile ${join(other, 'k').replaceAll('\\', '/')}\n  IdentitiesOnly yes\n  IdentityAgent none\n  UserKnownHostsFile ${join(dir, 'known_hosts').replaceAll('\\', '/')}\n  StrictHostKeyChecking yes\n  BatchMode yes\n  ProxyCommand ${access.transport.join(' ')}\n`,
      );
      await expect(run('ssh', ['-F', config, 'lab', 'true'], { timeout: 60_000 })).rejects.toThrow(
        /Permission denied/,
      );
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  it('resets to a fresh box and deletes without leftovers', async () => {
    await ssh('echo marker > work/marker');
    const reset = await api('POST', `/v1/labs/${current().id}/reset`);
    expect(reset.status).toBe(200);
    const fresh = parseLabAccess((await api('POST', `/v1/labs/${current().id}/access`)).json);
    expect(fresh.hostKey.publicKey).not.toBe(access.hostKey.publicKey);
    // The old host key no longer matches: StrictHostKeyChecking refuses the connection.
    expect((await ssh('true')).code).not.toBe(0);

    expect((await api('DELETE', `/v1/labs/${current().id}`)).status).toBe(204);
    expect(await labResources(current().id)).toBe('');
  });
});
