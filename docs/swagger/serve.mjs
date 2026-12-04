import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const file = (path, type) => ({ url: new URL(path, import.meta.url), type });
const files = new Map([
  ['/', file('./index.html', 'text/html; charset=utf-8')],
  ['/swagger-ui.css', file('./node_modules/swagger-ui-dist/swagger-ui.css', 'text/css; charset=utf-8')],
  ['/swagger-ui-bundle.js', file('./node_modules/swagger-ui-dist/swagger-ui-bundle.js', 'text/javascript; charset=utf-8')],
  ['/openapi.json', file('../../coordinator/openapi.json', 'application/json; charset=utf-8')],
]);
createServer(async (req, res) => {
  const entry = files.get(req.url);
  if (!entry || req.method !== 'GET') {
    res.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(entry.url);
    res.writeHead(200, {
      'Content-Type': entry.type,
      'X-Content-Type-Options': 'nosniff',
    }).end(body);
  } catch {
    res.writeHead(500).end('Documentation file unavailable');
  }
}).listen(8086, '127.0.0.1', () => {
  console.log('Swagger UI: http://127.0.0.1:8086/');
});
