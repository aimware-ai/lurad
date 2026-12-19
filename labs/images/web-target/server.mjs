// Acme Notes: a deliberately vulnerable training target for Lurad's web exercises.
// Every weakness here is intentional and documented in labs/images/README.md. It runs only
// inside a lab's internal network, never on a host or a shared network.
//
// Port 8080 (HTTP):
//   /robots.txt            points at /old-backup/, which serves an old config file
//   /staff-portal          an unlinked page, found with a wordlist
//   POST /login            SQL injection (string-built query)
//   /download?file=        path traversal (joins the name onto the files folder)
//   /tools/lookup?host=    command injection (passes the host to a shell)
//   /api/notes/<id>        insecure direct object reference (no owner check)
// Port 9000 (TCP): an inventory service whose DEBUG mode lists a hidden config item.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const FILES = '/srv/acme/files';
const flags = JSON.parse(await readFile('/srv/acme/flags.json', 'utf8'));

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, password TEXT, role TEXT);
  CREATE TABLE notes (id INTEGER PRIMARY KEY, owner INTEGER, title TEXT, body TEXT);
`);
const insertUser = db.prepare('INSERT INTO users (username, password, role) VALUES (?, ?, ?)');
insertUser.run('admin', randomBytes(24).toString('base64url'), 'admin');
insertUser.run('alice', 'alice2024', 'user');
insertUser.run('bob', randomBytes(24).toString('base64url'), 'user');
const insertNote = db.prepare('INSERT INTO notes (owner, title, body) VALUES (?, ?, ?)');
insertNote.run(1, 'Admin recovery codes', `Keep this safe: ${flags.idor}`);
insertNote.run(2, 'Shopping', 'Milk, eggs, coffee.');
insertNote.run(2, 'Ideas', 'Learn more about HTTP.');
insertNote.run(3, 'Bob', 'Remember the meeting on Monday.');

/** session id -> user row */
const sessions = new Map();

const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
<body><h1>${title}</h1>${body}</body></html>
`;

function send(response, status, type, body, headers = {}) {
  response.writeHead(status, { 'Content-Type': type, ...headers }).end(body);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 65536) {
        reject(new Error('body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function sessionUser(request) {
  const cookie = request.headers.cookie ?? '';
  const match = /(?:^|;\s*)session=([A-Za-z0-9_-]+)/.exec(cookie);
  return match ? sessions.get(match[1]) : undefined;
}

async function handle(request, response) {
  const url = new URL(request.url ?? '/', 'http://acme.local');
  response.setHeader('Server', 'acme-notes/3.2');

  if (url.pathname === '/') {
    return send(
      response,
      200,
      'text/html; charset=utf-8',
      page(
        'Acme Notes',
        `<p>Welcome to Acme Notes.</p><ul>
<li><a href="/login">Sign in</a></li>
<li><a href="/download?file=welcome.txt">Download the welcome guide</a></li>
<li><a href="/tools/lookup?host=localhost">Host lookup tool</a></li>
</ul>`,
      ),
    );
  }
  if (url.pathname === '/robots.txt') {
    return send(response, 200, 'text/plain', 'User-agent: *\nDisallow: /old-backup/\n');
  }
  if (url.pathname === '/old-backup/') {
    return send(
      response,
      200,
      'text/html; charset=utf-8',
      page('Index of /old-backup/', '<ul><li><a href="config.bak">config.bak</a></li></ul>'),
    );
  }
  if (url.pathname === '/old-backup/config.bak') {
    return send(
      response,
      200,
      'text/plain',
      `# Acme Notes configuration, backup from 2025-03-02\nrelease_token = ${flags.robots}\n` +
        '# maintenance account on the file server (move to the vault!)\n' +
        `maintenance_user = ${flags.sshUser}\nmaintenance_password = ${flags.sshPassword}\n`,
    );
  }
  if (url.pathname === '/staff-portal') {
    return send(
      response,
      200,
      'text/html; charset=utf-8',
      page('Staff portal', `<p>Internal use only. Portal key: ${flags.dirscan}</p>`),
    );
  }
  if (url.pathname === '/login' && request.method === 'GET') {
    return send(
      response,
      200,
      'text/html; charset=utf-8',
      page(
        'Sign in',
        `<form method="post" action="/login">
<input name="username" placeholder="Username"> <input name="password" type="password" placeholder="Password">
<button>Sign in</button></form>`,
      ),
    );
  }
  if (url.pathname === '/login' && request.method === 'POST') {
    const form = new URLSearchParams(await readBody(request));
    const username = form.get('username') ?? '';
    const password = form.get('password') ?? '';
    let row;
    try {
      // Intentionally vulnerable: the query is built from the raw input.
      row = db
        .prepare(
          `SELECT id, username, role FROM users WHERE username = '${username}' AND password = '${password}'`,
        )
        .get();
    } catch (error) {
      return send(response, 500, 'text/plain', `database error: ${error.message}\n`);
    }
    if (row === undefined) return send(response, 401, 'text/plain', 'wrong username or password\n');
    const id = randomBytes(18).toString('base64url');
    sessions.set(id, row);
    const extra = row.role === 'admin' ? `<p>Administrator token: ${flags.sqli}</p>` : '';
    return send(
      response,
      200,
      'text/html; charset=utf-8',
      page(
        `Welcome, ${row.username}`,
        `<p>You are signed in.</p>${extra}<p><a href="/api/notes">Your notes</a></p>`,
      ),
      { 'Set-Cookie': `session=${id}; HttpOnly; Path=/` },
    );
  }
  if (url.pathname === '/api/notes') {
    const user = sessionUser(request);
    if (user === undefined)
      return send(response, 401, 'application/json', '{"error":"sign in first"}\n');
    const rows = db.prepare('SELECT id, title FROM notes WHERE owner = ?').all(user.id);
    return send(response, 200, 'application/json', `${JSON.stringify(rows)}\n`);
  }
  const note = /^\/api\/notes\/(\d+)$/.exec(url.pathname);
  if (note) {
    const user = sessionUser(request);
    if (user === undefined)
      return send(response, 401, 'application/json', '{"error":"sign in first"}\n');
    // Intentionally vulnerable: any signed-in user can read any note.
    const row = db.prepare('SELECT id, title, body FROM notes WHERE id = ?').get(Number(note[1]));
    if (row === undefined)
      return send(response, 404, 'application/json', '{"error":"no such note"}\n');
    return send(response, 200, 'application/json', `${JSON.stringify(row)}\n`);
  }
  if (url.pathname === '/download') {
    const file = url.searchParams.get('file') ?? '';
    try {
      // Intentionally vulnerable: `..` in the name walks out of the files folder.
      const content = await readFile(join(FILES, file));
      return send(response, 200, 'application/octet-stream', content);
    } catch {
      return send(response, 404, 'text/plain', 'file not found\n');
    }
  }
  if (url.pathname === '/tools/lookup') {
    const host = url.searchParams.get('host') ?? '';
    // Intentionally vulnerable: the host goes to a shell unquoted.
    execFile(
      '/bin/sh',
      ['-c', `getent hosts ${host}`],
      { timeout: 5000 },
      (error, stdout, stderr) => {
        const out = `${stdout}${stderr}` || (error ? 'lookup failed\n' : 'no result\n');
        send(response, 200, 'text/html; charset=utf-8', page('Host lookup', `<pre>${out}</pre>`));
      },
    );
    return undefined;
  }
  return send(response, 404, 'text/plain', 'not found\n');
}

const web = createServer((request, response) => {
  handle(request, response).catch(() => {
    if (!response.headersSent) send(response, 500, 'text/plain', 'internal error\n');
  });
});
web.listen(8080, '0.0.0.0');

const inventory = [
  { id: 1, name: 'Laptop stand', stock: 12 },
  { id: 2, name: 'USB-C cable', stock: 140 },
  { id: 3, name: 'Monitor arm', stock: 7 },
];
const tcp = createTcpServer((socket) => {
  let debug = false;
  socket.setEncoding('utf8');
  socket.setTimeout(60_000, () => socket.destroy());
  socket.write(
    'ACME-INV inventory service v2.1 (build: debug-enabled)\r\nType HELP for commands.\r\n> ',
  );
  let buffer = '';
  socket.on('data', (chunk) => {
    buffer += chunk;
    if (buffer.length > 4096) return socket.destroy();
    let at;
    while ((at = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      const [command = '', ...args] = line.split(/\s+/);
      const verb = command.toUpperCase();
      let reply;
      if (verb === 'HELP') reply = 'Commands: HELP, LIST, GET <id>, DEBUG <ON|OFF>, QUIT';
      else if (verb === 'LIST') {
        const items = debug
          ? [{ id: 0, name: 'config (hidden)', stock: 0 }, ...inventory]
          : inventory;
        reply = items
          .map((item) => `${String(item.id)}  ${item.name}  stock=${String(item.stock)}`)
          .join('\r\n');
      } else if (verb === 'GET') {
        const id = Number(args[0]);
        if (id === 0 && debug) reply = `config: service_key=${flags.service}`;
        else {
          const item = inventory.find((entry) => entry.id === id);
          reply = item ? `${item.name}: ${String(item.stock)} in stock` : 'no such item';
        }
      } else if (verb === 'DEBUG') {
        debug = (args[0] ?? '').toUpperCase() === 'ON';
        reply = `debug ${debug ? 'on' : 'off'}`;
      } else if (verb === 'QUIT') {
        socket.end('bye\r\n');
        return undefined;
      } else if (verb === '') reply = '';
      else reply = 'unknown command; type HELP';
      socket.write(`${reply}\r\n> `);
    }
    return undefined;
  });
  socket.on('error', () => undefined);
});
tcp.listen(9000, '0.0.0.0');

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    web.close();
    tcp.close();
    process.exit(0);
  });
}
