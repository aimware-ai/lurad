#!/usr/bin/env node
/**
 * Copy free UIArc items into packages/ui/arc as source, the way UIArc's shadcn registry would,
 * without running the shadcn CLI.
 *
 *   node scripts/uiarc/fetch.mjs button textarea ...   copy these items and their registry deps
 *   node scripts/uiarc/fetch.mjs --force ...           overwrite files that already exist
 *
 * Only the public, free registry (https://uiarc.dev/r/<name>.json) is used; Pro items are never
 * fetched. `arc-foundation` is never copied: it carries Arc's default token values, and Lurad
 * defines every token itself in packages/ui/src/tokens.css (LURAD.md, UI rules). It is read only
 * to write packages/ui/stylelint/arc-defaults.json, a list of hashes of those values that the
 * `lurad/no-arc-default-tokens` stylelint rule checks against.
 *
 * Every file gets UIArc's MIT notice on top. packages/ui/arc/items.json records each item, its
 * npm dependencies and the SHA-256 of every file as fetched, so later changes are visible.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { tokenValueHash } from '../../packages/ui/stylelint/token-value.mjs';

const REGISTRY = 'https://uiarc.dev/r/';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARC_DIR = join(ROOT, 'packages', 'ui', 'arc');
const DEFAULTS_PATH = join(ROOT, 'packages', 'ui', 'stylelint', 'arc-defaults.json');
const SKIP = new Set(['arc-foundation']);
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TARGET_PREFIX = '@components/arc/';

const args = process.argv.slice(2);
const force = args.includes('--force');
const wanted = args.filter((arg) => arg !== '--force');
if (wanted.length === 0) {
  process.stderr.write('usage: node scripts/uiarc/fetch.mjs [--force] <item> [<item> ...]\n');
  process.exit(2);
}
for (const name of wanted) {
  if (!NAME.test(name)) {
    process.stderr.write(`uiarc: "${name}" is not a registry item name\n`);
    process.exit(2);
  }
}

function notice(name, path) {
  const text = [
    `Copied from UIArc (https://uiarc.dev), registry item "${name}". Changed for Lurad.`,
    'MIT License. Copyright (c) 2026 Elia Kuratli. See packages/ui/arc/LICENSE.',
  ];
  return path.endsWith('.css')
    ? `/*\n * ${text.join('\n * ')}\n */\n`
    : `/**\n * ${text.join('\n * ')}\n */\n`;
}

/** Keep a leading "use client" directive first, as React expects. */
function withNotice(name, path, content) {
  const header = notice(name, path);
  const directive = /^(['"])use client\1;?\r?\n/.exec(content);
  if (directive) return `${directive[0]}${header}${content.slice(directive[0].length)}`;
  return `${header}${content}`;
}

async function fetchItem(name) {
  const response = await fetch(`${REGISTRY}${name}.json`, {
    headers: { 'user-agent': 'lurad-uiarc-fetch' },
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`${name}: HTTP ${String(response.status)}`);
  const item = await response.json();
  if (item.name !== name) throw new Error(`${name}: the registry returned "${String(item.name)}"`);
  return item;
}

/** A registry dependency must be another free item on the same registry. */
function dependencyName(url) {
  if (!url.startsWith(REGISTRY) || !url.endsWith('.json')) {
    throw new Error(`unexpected registry dependency ${url}`);
  }
  const name = url.slice(REGISTRY.length, -'.json'.length);
  if (!NAME.test(name)) throw new Error(`unexpected registry dependency ${url}`);
  return name;
}

function targetPath(name, target) {
  if (typeof target !== 'string' || !target.startsWith(TARGET_PREFIX)) {
    throw new Error(`${name}: unexpected file target ${String(target)}`);
  }
  const path = resolve(ARC_DIR, target.slice(TARGET_PREFIX.length));
  if (!path.startsWith(ARC_DIR + sep)) throw new Error(`${name}: file target leaves arc/`);
  return path;
}

const manifestPath = join(ARC_DIR, 'items.json');
const manifest = existsSync(manifestPath)
  ? JSON.parse(readFileSync(manifestPath, 'utf8'))
  : { registry: REGISTRY, items: {} };

const queue = [...wanted];
const seen = new Set();
const written = [];
while (queue.length > 0) {
  const name = queue.shift();
  if (seen.has(name) || SKIP.has(name)) continue;
  seen.add(name);
  const item = await fetchItem(name);
  const files = [];
  for (const file of item.files ?? []) {
    const path = targetPath(name, file.target);
    if (typeof file.content !== 'string') throw new Error(`${name}: a file has no content`);
    const rel = relative(ARC_DIR, path).split(sep).join('/');
    // One object per file, so a path is never the key of a hash (secret scanners read
    // "motion-tokens.ts": "<hex>" as a token).
    files.push({ path: rel, sha256: createHash('sha256').update(file.content).digest('hex') });
    if (existsSync(path) && !force) {
      process.stderr.write(`uiarc: keep ${rel} (exists; --force overwrites)\n`);
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, withNotice(name, rel, file.content.replace(/\r\n/g, '\n')));
    written.push(rel);
  }
  manifest.items[name] = {
    fetched: new Date().toISOString().slice(0, 10),
    dependencies: item.dependencies ?? [],
    registryDependencies: (item.registryDependencies ?? []).map(dependencyName),
    files,
  };
  queue.push(...manifest.items[name].registryDependencies);
}

// Arc's default token values, as hashes only, for the stylelint rule that keeps them out.
const foundation = await fetchItem('arc-foundation');
const hashes = new Set();
for (const file of foundation.files ?? []) {
  if (typeof file.content !== 'string' || !String(file.target).endsWith('.css')) continue;
  const css = file.content.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const match of css.matchAll(/(--[A-Za-z0-9_-]+)\s*:\s*([^;{}]+)[;}]/g)) {
    hashes.add(tokenValueHash(match[1], match[2]));
  }
}
if (hashes.size < 50) throw new Error('arc-foundation: fewer token values than expected');
writeFileSync(
  DEFAULTS_PATH,
  `${JSON.stringify(
    {
      about:
        "SHA-256 of '<name>:<normalised value>' for every custom property UIArc's arc-foundation sets. Written by scripts/uiarc/fetch.mjs; read by the lurad/no-arc-default-tokens rule.",
      fetched: new Date().toISOString().slice(0, 10),
      hashes: [...hashes].sort(),
    },
    null,
    2,
  )}\n`,
);
process.stderr.write(`uiarc: recorded ${String(hashes.size)} Arc default token values as hashes\n`);

manifest.items = Object.fromEntries(
  Object.entries(manifest.items).sort(([a], [b]) => a.localeCompare(b)),
);
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
process.stderr.write(
  `uiarc: wrote ${String(written.length)} file(s) for ${[...seen].join(', ')}\n`,
);
const deps = new Set(Object.values(manifest.items).flatMap((entry) => entry.dependencies));
process.stderr.write(`uiarc: npm dependencies: ${[...deps].sort().join(', ') || 'none'}\n`);
