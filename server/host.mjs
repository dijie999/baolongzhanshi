/**
 * Single-port host for the published EduBeam build.
 *
 * The deploy sandbox exposes exactly one public port. This process:
 *   1. serves the built front-end (dist/) as static files, and
 *   2. reverse-proxies /api/* to the local AI proxy (server/ai-proxy.mjs),
 *      which keeps the DeepSeek key on the server side only.
 */
import { createServer, request as httpRequest } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const PORT = Number(process.env.PORT ?? 3000);
const AI_PORT = Number(process.env.AI_PROXY_PORT ?? 8787);
// Last-resort guard on the /api reverse proxy. Slightly larger than the AI proxy's own max
// timeout (120s vision) so the proxy normally returns its precise JSON error first; this only
// fires if the AI child process hangs, ensuring the client always gets a JSON response.
const PROXY_TIMEOUT_MS = Number(process.env.PROXY_TIMEOUT_MS || 125000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8',
};

// Start the AI proxy as a child process. It binds 127.0.0.1:AI_PORT and loads the key from .env.
const aiChild = spawn(process.execPath, [join(root, 'server', 'ai-proxy.mjs')], {
  cwd: root,
  env: { ...process.env, AI_PROXY_PORT: String(AI_PORT) },
  stdio: 'inherit',
});
aiChild.on('exit', (code) => {
  console.error(`AI proxy exited with code ${code}`);
});

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(body));
}

function proxyApi(req, res) {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    let finished = false;
    const upstream = httpRequest(
      {
        host: '127.0.0.1',
        port: AI_PORT,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: `127.0.0.1:${AI_PORT}` },
      },
      (up) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        res.writeHead(up.statusCode || 502, up.headers);
        up.pipe(res);
      },
    );
    // Any failure on the reverse-proxy hop (child not ready, crashed, or hung) must produce a
    // structured JSON error instead of an empty/hanging response that the browser cannot parse.
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      upstream.destroy();
      sendJson(res, 504, {
        error: 'AI 服务响应超时，请稍后重试（本次请求已安全中断，页面不会卡住）',
      });
    }, PROXY_TIMEOUT_MS);
    upstream.on('error', (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      sendJson(res, 502, {
        error: `AI 服务暂时不可用: ${String(error)}`,
      });
    });
    upstream.end(body);
  });
}

async function serveStatic(req, res) {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/' || pathname === '') pathname = '/index.html';

    // Prevent path traversal; normalize to a path inside dist.
    const safe = normalize(pathname).replace(/^([/\\]|\.\.[/\\])+/, '');
    let filePath = join(dist, safe);
    if (!filePath.startsWith(dist)) filePath = join(dist, 'index.html');

    let body;
    let contentType;
    try {
      const info = await stat(filePath);
      if (!info.isFile()) throw new Error('not a file');
      body = await readFile(filePath);
      contentType = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    } catch {
      // SPA fallback: extensionless routes go to index.html; missing assets 404.
      if (extname(pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      body = await readFile(join(dist, 'index.html'));
      contentType = 'text/html; charset=utf-8';
    }

    res.writeHead(200, { 'Content-Type': contentType });
    res.end(body);
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Server error: ${String(error)}`);
  }
}

const server = createServer((req, res) => {
  if (req.url?.startsWith('/api/')) return proxyApi(req, res);
  return serveStatic(req, res);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`EduBeam host listening on http://0.0.0.0:${PORT} (AI proxy on ${AI_PORT})`);
});

function shutdown() {
  aiChild.kill('SIGTERM');
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
