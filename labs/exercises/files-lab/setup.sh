#!/bin/bash
# Builds the parts of the files-lab workspace that are not committed as files: two logs made by
# a fixed-seed generator (so every lab gets the same answers) and a git repository whose history
# holds a secret that a later commit removed. Runs once in the workspace, as the student.
set -euo pipefail

mkdir -p logs
node --input-type=module <<'NODE'
import { writeFileSync } from 'node:fs';

// mulberry32: a small deterministic generator, so the logs and their answers never change.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
const pad = (n) => String(n).padStart(2, '0');
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// auth.log: normal logins, scattered failures, and one brute-force source.
{
  const r = rng(20261217);
  const users = ['alice', 'bob', 'deploy', 'carol', 'backup'];
  const noise = ['198.51.100.23', '192.0.2.14', '198.51.100.71', '192.0.2.200', '203.0.113.5'];
  const lines = [];
  let t = Date.UTC(2026, 10, 3, 6, 0, 0);
  for (let i = 0; i < 4000; i++) {
    t += Math.floor(r() * 9000);
    const d = new Date(t);
    const stamp = `${months[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, ' ')} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    const pid = 1000 + Math.floor(r() * 30000);
    const port = 30000 + Math.floor(r() * 30000);
    const roll = r();
    let line;
    if (roll < 0.31) {
      line = `sshd[${pid}]: Failed password for invalid user ${pick(r, ['admin', 'test', 'oracle', 'ubuntu', 'pi', 'git'])} from 203.0.113.77 port ${port} ssh2`;
    } else if (roll < 0.36) {
      line = `sshd[${pid}]: Failed password for root from 203.0.113.78 port ${port} ssh2`;
    } else if (roll < 0.45) {
      line = `sshd[${pid}]: Failed password for ${pick(r, users)} from ${pick(r, noise)} port ${port} ssh2`;
    } else if (roll < 0.7) {
      line = `sshd[${pid}]: Accepted publickey for ${pick(r, users)} from ${pick(r, noise)} port ${port} ssh2: ED25519 SHA256:x`;
    } else {
      line = `CRON[${pid}]: pam_unix(cron:session): session opened for user root(uid=0) by (uid=0)`;
    }
    lines.push(`${stamp} files01 ${line}`);
  }
  writeFileSync('logs/auth.log', `${lines.join('\n')}\n`);
}

// access.log: 200,000 combined-format lines.
{
  const r = rng(424242);
  const ips = ['10.20.30.40', '10.20.30.41', '10.20.31.40', '10.2.30.40', '192.168.10.40', '10.20.30.4'];
  const paths = ['/', '/login', '/api/notes', '/api/notes/3', '/static/app.js', '/download?file=welcome.txt', '/search?q=x'];
  const statuses = [200, 200, 200, 200, 302, 304, 404, 500, 503];
  const lines = [];
  let t = Date.UTC(2026, 10, 10, 0, 0, 0);
  for (let i = 0; i < 200000; i++) {
    t += Math.floor(r() * 400);
    const d = new Date(t);
    const stamp = `${pad(d.getUTCDate())}/${months[d.getUTCMonth()]}/${d.getUTCFullYear()}:${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} +0000`;
    const status = pick(r, statuses);
    const size = status === 304 ? 0 : 200 + Math.floor(r() * 9000);
    lines.push(
      `${pick(r, ips)} - - [${stamp}] "${pick(r, ['GET', 'GET', 'POST'])} ${pick(r, paths)} HTTP/1.1" ${String(status)} ${String(size)} "-" "Mozilla/5.0"`,
    );
  }
  writeFileSync('logs/access.log', `${lines.join('\n')}\n`);
}
NODE

# webapp: a small repository whose third commit added a secret that the fourth removed.
mkdir webapp
cd webapp
git init -q -b main
git config user.name 'Acme Developer'
git config user.email 'dev@acme.example'
export GIT_AUTHOR_DATE='2026-10-01T09:00:00Z' GIT_COMMITTER_DATE='2026-10-01T09:00:00Z'
printf '# Acme webapp\n\nRun with `node app.js`.\n' > README.md
printf "console.log('acme webapp');\n" > app.js
git add . && git commit -q -m 'Initial commit'
export GIT_AUTHOR_DATE='2026-10-02T10:30:00Z' GIT_COMMITTER_DATE='2026-10-02T10:30:00Z'
printf "const port = process.env.PORT ?? 3000;\nconsole.log('acme webapp on', port);\n" > app.js
git commit -q -am 'Read the port from the environment'
export GIT_AUTHOR_DATE='2026-10-03T16:12:00Z' GIT_COMMITTER_DATE='2026-10-03T16:12:00Z'
printf 'API_URL=https://api.acme.example\nAPI_SECRET=LURAD{81b0f19a63b4ff0e}\n' > config.env
git add config.env && git commit -q -m 'Add API configuration'
export GIT_AUTHOR_DATE='2026-10-03T16:20:00Z' GIT_COMMITTER_DATE='2026-10-03T16:20:00Z'
git rm -q config.env
printf 'config.env\n' > .gitignore
git add .gitignore && git commit -q -m 'Remove local config, ignore it'
export GIT_AUTHOR_DATE='2026-10-05T08:45:00Z' GIT_COMMITTER_DATE='2026-10-05T08:45:00Z'
printf '\n## Configuration\n\nCopy config.env.example to config.env.\n' >> README.md
printf 'API_URL=https://api.acme.example\nAPI_SECRET=\n' > config.env.example
git add . && git commit -q -m 'Document configuration'
