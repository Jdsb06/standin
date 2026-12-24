import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { interpret, modelConfig } from './lib.js';

const root = fileURLToPath(new URL('./public', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const LIMIT_PER_MINUTE = 20;

export function app(env = process.env, fetcher = fetch) {
  const model = modelConfig(env);
  let window = 0;
  let used = 0;

  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };

  return createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://local');
      if (pathname === '/api/health') return send(res, 200, { ok: true, model: model?.model ?? null });
      if (pathname === '/api/interpret' && req.method === 'POST') {
        if (!model) return send(res, 503, { error: 'no model configured' });
        // One global window: protects the key's quota on a public demo.
        const now = Math.floor(Date.now() / 60_000);
        if (now !== window) { window = now; used = 0; }
        if ((used += 1) > LIMIT_PER_MINUTE) return send(res, 429, { error: 'demo rate limit, try again in a minute' });
        let raw = '';
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 4000) return send(res, 413, { error: 'message too long' });
        }
        let body;
        try { body = JSON.parse(raw); } catch { return send(res, 400, { error: 'bad JSON' }); }
        const input = {
          message: String(body.message ?? '').slice(0, 500),
          sender: String(body.sender ?? '').slice(0, 60),
          names: (Array.isArray(body.names) ? body.names : []).slice(0, 100).map((n) => String(n).slice(0, 60)),
          today: String(body.today ?? '').slice(0, 10),
          waiting: body.waiting === true,
        };
        try { return send(res, 200, await interpret(model, input, fetcher)); }
        catch (error) { return send(res, 502, { error: error.message.startsWith('model returned') ? error.message : 'model reply could not be read' }); }
      }
      const file = normalize(join(root, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
      if (!file.startsWith(root + sep)) return send(res, 404, { error: 'not found' });
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': `${types[extname(file)] ?? 'application/octet-stream'}; charset=utf-8`, 'x-content-type-options': 'nosniff' });
      res.end(data);
    } catch {
      send(res, 404, { error: 'not found' });
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 3000);
  app().listen(port, () => console.log(`Stand-in on http://localhost:${port}`));
}
