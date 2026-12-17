// The hello-lab target: a web server with one page and an informative Server header, so a
// service scan has something to find.
import { createServer } from 'node:http';

const page = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Hello lab</title></head>
  <body><h1>Hello lab</h1><p>This target is part of the Lurad hello-lab exercise.</p></body>
</html>
`;

const server = createServer((request, response) => {
  response.setHeader('Server', 'hello-lab/1.0');
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (request.url !== '/') {
    response.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found\n');
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page);
});

server.listen(8080, '0.0.0.0');
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
