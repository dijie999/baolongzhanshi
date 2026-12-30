/**
 * Regression check: every /api failure must return a parseable JSON error object.
 * Starts the single-port host (which spawns the AI proxy), exercises malformed/oversize/
 * unknown requests and a hanging upstream, then shuts everything down.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function expectJson(name, res) {
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // not JSON
  }
  const ok = parsed !== null && typeof parsed.error === 'string';
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name} | ${res.status} | ${text.slice(0, 100)}`);
  return ok;
}

async function main() {
  let allOk = true;
  const PORT = '34567';
  const AI_PORT = '34568';
  const host = spawn(process.execPath, ['server/host.mjs'], {
    cwd: root,
    env: { ...process.env, PORT, AI_PROXY_PORT: AI_PORT, PROXY_TIMEOUT_MS: '3000' },
    stdio: 'ignore',
  });
  await wait(700);
  const base = `http://127.0.0.1:${PORT}`;
  const cases = [
    ['bad JSON body', '/api/ai/explain', 'not-json'],
    ['empty messages', '/api/ai/explain', JSON.stringify({ messages: [] })],
    ['wrong path', '/api/ai/nope', '{}'],
    ['bad image data', '/api/ai/recognize', JSON.stringify({ image: 'hello' })],
    ['oversize body', '/api/ai/explain', JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(9 * 1024 * 1024) }] })],
  ];
  for (const [name, path, body] of cases) {
    try {
      const res = await fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(8000),
      });
      allOk = (await expectJson(name, res)) && allOk;
    } catch (e) {
      console.log(`FAIL | ${name} | threw ${e}`);
      allOk = false;
    }
  }
  host.kill('SIGTERM');
  await wait(300);

  // Host reverse-proxy timeout when the AI child hangs.
  const HANG_PORT = '34588';
  const HANG_AI = '34589';
  const hang = createServer(() => {});
  await new Promise((r) => hang.listen(HANG_AI, '127.0.0.1', r));
  const host2 = spawn(process.execPath, ['server/host.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: HANG_PORT, AI_PROXY_PORT: HANG_AI, PROXY_TIMEOUT_MS: '1500' },
    stdio: 'ignore',
  });
  await wait(600);
  try {
    const res = await fetch(`http://127.0.0.1:${HANG_PORT}/api/ai/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(6000),
    });
    allOk = (await expectJson('proxy hang timeout', res)) && allOk;
  } catch (e) {
    console.log(`FAIL | proxy hang timeout | threw ${e}`);
    allOk = false;
  }
  host2.kill('SIGTERM');
  hang.close();
  process.exit(allOk ? 0 : 1);
}

main();
