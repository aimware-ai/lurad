import { mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadConfig, REPO_ROOT } from '../src/config.js';

const dir = mkdtempSync(join(tmpdir(), 'lurad-host-config-'));
const envFile = join(dir, '.env');
writeFileSync(envFile, 'DEEPSEEK_API_KEY=from-file\n');
const missingEnv = join(dir, 'none.env');

describe('loadConfig', () => {
  it('finds the repo root and uses repo defaults', () => {
    expect(REPO_ROOT).toBe(resolve(import.meta.dirname, '..', '..', '..'));
    const config = loadConfig({ DEEPSEEK_API_KEY: 'k', LURAD_ENV_FILE: missingEnv });
    expect(config).toMatchObject({
      repoRoot: REPO_ROOT,
      stateDir: join(homedir(), '.lurad', 'host'),
      dshDir: join(REPO_ROOT, 'vendor', 'dsh'),
      labsDir: join(REPO_ROOT, 'labs'),
      model: 'deepseek-flash',
      effort: 'high',
      contextWindow: 524_288,
      contextWindowCeiling: 786_432,
      learnMode: false,
      port: 0,
      docker: 'docker',
      upstreamApiKey: 'k',
      agentProfile: 'lurad',
    });
    expect(config.upstreamBaseUrl).toBeUndefined();
  });

  it('selects the dsh baseline profile', () => {
    const config = loadConfig({
      DEEPSEEK_API_KEY: 'k',
      LURAD_ENV_FILE: missingEnv,
      LURAD_AGENT_PROFILE: 'dsh-baseline',
    });
    expect(config.agentProfile).toBe('dsh-baseline');
  });

  it('reads the key from the env file when the environment has none', () => {
    expect(loadConfig({ LURAD_ENV_FILE: envFile }).upstreamApiKey).toBe('from-file');
  });

  it('takes overrides', () => {
    const home = join(dir, 'home');
    const config = loadConfig({
      DEEPSEEK_API_KEY: 'k',
      LURAD_HOME: home,
      LURAD_EFFORT: 'max',
      LURAD_MODEL: 'm',
      LURAD_HOST_PORT: '4567',
      LURAD_SSH: 'myssh',
      LURAD_GATEWAY_UPSTREAM_URL: 'http://127.0.0.1:9/anthropic',
    });
    expect(config).toMatchObject({
      stateDir: join(home, 'host'),
      effort: 'max',
      model: 'm',
      port: 4567,
      ssh: 'myssh',
      upstreamBaseUrl: 'http://127.0.0.1:9/anthropic',
    });
  });

  it('turns on Learn mode only for truthy LURAD_LEARN_MODE values', () => {
    const base = { DEEPSEEK_API_KEY: 'k', LURAD_ENV_FILE: missingEnv };
    expect(loadConfig(base).learnMode).toBe(false);
    for (const raw of ['1', 'true', 'TRUE', 'yes', 'on']) {
      expect(loadConfig({ ...base, LURAD_LEARN_MODE: raw }).learnMode).toBe(true);
    }
    for (const raw of ['', '0', 'false', 'off', 'no']) {
      expect(loadConfig({ ...base, LURAD_LEARN_MODE: raw }).learnMode).toBe(false);
    }
  });

  it('takes a working window and ceiling, and clamps the choice to the ceiling', () => {
    expect(
      loadConfig({
        DEEPSEEK_API_KEY: 'k',
        LURAD_ENV_FILE: missingEnv,
        LURAD_CONTEXT_WINDOW: '262144',
      }).contextWindow,
    ).toBe(262_144);
    const clamped = loadConfig({
      DEEPSEEK_API_KEY: 'k',
      LURAD_ENV_FILE: missingEnv,
      LURAD_CONTEXT_WINDOW: '786432',
      LURAD_CONTEXT_WINDOW_CEILING: '524288',
    });
    expect(clamped.contextWindowCeiling).toBe(524_288);
    expect(clamped.contextWindow).toBe(524_288);
  });

  it.each([
    [{ LURAD_ENV_FILE: missingEnv }, /DEEPSEEK_API_KEY/],
    [{ DEEPSEEK_API_KEY: 'k', LURAD_EFFORT: 'turbo' }, /LURAD_EFFORT/],
    [{ DEEPSEEK_API_KEY: 'k', LURAD_HOST_PORT: '70000' }, /LURAD_HOST_PORT/],
    [{ DEEPSEEK_API_KEY: 'k', LURAD_HOME: 'relative/home' }, /LURAD_HOME/],
    [{ DEEPSEEK_API_KEY: 'k', LURAD_AGENT_PROFILE: 'elite' }, /LURAD_AGENT_PROFILE/],
    [{ DEEPSEEK_API_KEY: 'k', LURAD_CONTEXT_WINDOW: '100000' }, /LURAD_CONTEXT_WINDOW/],
    [
      { DEEPSEEK_API_KEY: 'k', LURAD_CONTEXT_WINDOW_CEILING: '999' },
      /LURAD_CONTEXT_WINDOW_CEILING/,
    ],
  ])('rejects %j', (env, message) => {
    expect(() => loadConfig(env)).toThrow(message);
  });
});
