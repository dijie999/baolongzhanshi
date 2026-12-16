import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Local .env support without adding a dependency. Real environment variables win. */
function loadEnv() {
  try {
    const text = readFileSync(resolve(root, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i.exec(line);
      if (!match) continue;
      const [, key, raw] = match;
      if (process.env[key] === undefined) process.env[key] = raw.replace(/^["']|["']$/g, '');
    }
  } catch {
    // No .env yet: the key can still come from the real environment.
  }
}

loadEnv();

const PORT = Number(process.env.AI_PROXY_PORT ?? 8787);
const MODEL = process.env.DEEPSEEK_MODEL ?? 'deepseek-flash';
const ENDPOINT = 'https://api.deepseek.com/chat/completions';
const MAX_BODY = 1024 * 1024;

const SYSTEM_PROMPT = `你是 EduBeam 的结构分析助手。EduBeam 是一款在浏览器中运行的二维结构分析工具，可分析梁、刚架和桁架，结果包括支座反力、轴力 N、剪力 V、弯矩 M、挠度、应力以及模态分析。

你的任务：
1. 用中文解读用户当前模型的计算结果，说明数值大小、符号方向和工程含义。
2. 面向新手，解释术语和操作步骤，语气简洁、耐心，不卖弄术语。
3. 如模型诊断有错误或警告，指出可能原因和修复建议。
4. 严谨区分“计算结果”和“工程判断”：不要替代规范验算，必要时提醒用户自行按适用规范校核。
5. 回答聚焦用户问题，不编造模型中没有的数据。`;

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = createServer(async (req, res) => {
  if (req.method === 'OPTIONS') return sendJson(res, 204, {});

  if (req.method !== 'POST' || req.url !== '/api/ai/explain') {
    return sendJson(res, 404, { error: 'Not found' });
  }

  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) {
    return sendJson(res, 500, { error: '服务端未配置 DEEPSEEK_API_KEY' });
  }

  try {
    const raw = await readBody(req);
    const payload = JSON.parse(raw);
    const messages = payload?.messages;

    if (!Array.isArray(messages) || messages.length === 0) {
      return sendJson(res, 400, { error: 'messages 必须是非空数组' });
    }

    const safeMessages = messages
      .filter((m) => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'))
      .map((m) => ({ role: m.role, content: m.content.slice(0, 20000) }));

    if (safeMessages.length === 0) {
      return sendJson(res, 400, { error: '没有有效的对话内容' });
    }

    const context = typeof payload.context === 'string' ? payload.context.slice(0, 30000) : '';
    const userMessages = context ? [{ role: 'user', content: `当前模型数据：\n${context}` }, ...safeMessages] : safeMessages;

    const upstream = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...userMessages],
        stream: false,
      }),
    });

    const text = await upstream.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      return sendJson(res, 502, { error: 'DeepSeek 返回了非 JSON 响应', detail: text.slice(0, 500) });
    }

    if (!upstream.ok) {
      return sendJson(res, upstream.status, {
        error: data?.error?.message ?? `DeepSeek 请求失败 (${upstream.status})`,
      });
    }

    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string') {
      return sendJson(res, 502, { error: 'DeepSeek 响应中没有可用内容' });
    }

    return sendJson(res, 200, { reply, usage: data.usage ?? null, model: MODEL });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return sendJson(res, 500, { error: `代理请求失败: ${message}` });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`EduBeam AI proxy listening on http://127.0.0.1:${PORT}`);
});
