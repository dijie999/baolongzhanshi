import type { AiMessage } from '@/utils/aiContext';
import type { AiModelPlan } from '@/utils/aiModelPlan';

export interface AiReply {
  reply: string;
  choices: string[];
  done: boolean;
  equationShown: boolean;
  usage: Record<string, unknown> | null;
  model: string;
}

export interface RecognizeResult {
  problem: string;
  plan: AiModelPlan | null;
  reply: string;
  usage: Record<string, unknown> | null;
  model: string;
}

export type AiMode = 'guided' | 'socratic';

// A sleeping public sandbox can take several seconds to wake up, during which the gateway
// returns a 500/502 HTML error page. Retry with growing backoff so the user never has to click again.
const MAX_ATTEMPTS = 5;
const RETRY_DELAYS_MS = [600, 1200, 2000, 3000];
// Slightly above the server's own fetch timeouts (90s chat / 120s vision), so the server's
// structured JSON error normally wins; these are a last-resort guard against a hung connection.
const CHAT_TIMEOUT_MS = 100000;
const VISION_TIMEOUT_MS = 125000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The published site is behind a sharecode gate. When the browser lands on
 * `.../?sharecode=XXX`, the gate sets a cookie, but if that cookie is blocked or not yet
 * established (e.g. first request right after redirect), `/api/*` returns a 403 HTML
 * "链接不完整" page instead of reaching our JSON proxy. Echoing the sharecode on the API
 * URL makes the request work regardless of cookie state.
 */
function apiUrl(path: string): string {
  if (typeof window === 'undefined') return path;
  const sharecode = new URLSearchParams(window.location.search).get('sharecode');
  return sharecode ? `${path}?sharecode=${encodeURIComponent(sharecode)}` : path;
}

function combineSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  const combined = new AbortController();
  const abort = () => combined.abort();
  signal.addEventListener('abort', abort, { once: true });
  timeout.addEventListener('abort', abort, { once: true });
  return combined.signal;
}

interface PostResult {
  ok: boolean;
  status: number;
  data: unknown;
}

/**
 * POST JSON with a bounded timeout and one automatic retry on transient failures.
 * A cold/休眠 sandbox or brief network hiccup otherwise shows "请求失败" on the first click;
 * retrying once lets the guided teaching recover without the user having to click again.
 */
async function postJson(
  url: string,
  body: unknown,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  nonJsonLabel: string
): Promise<PostResult> {
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (signal?.aborted) throw signal.reason ?? new Error('请求已取消');
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: combineSignal(signal, timeoutMs),
      });
      let data: unknown;
      let isJson = true;
      try {
        data = await response.json();
      } catch {
        isJson = false;
      }
      if (!isJson) {
        // A gateway error page (e.g. sandbox waking up) is often transient; phrase it gently.
        const err = new Error(
          response.status >= 500
            ? '服务正在唤醒或短暂繁忙，已自动重试仍未连通，请稍等几秒再点一次'
            : `${nonJsonLabel}返回了非 JSON 响应 (${response.status})`
        );
        if (response.status >= 500 && attempt + 1 < MAX_ATTEMPTS) {
          lastError = err;
          await wait(RETRY_DELAYS_MS[attempt] ?? 3000);
          continue;
        }
        throw err;
      }
      // 5xx from the proxy is transient; retry with backoff before surfacing the structured error.
      if (!response.ok && response.status >= 500 && attempt + 1 < MAX_ATTEMPTS) {
        lastError = data;
        await wait(RETRY_DELAYS_MS[attempt] ?? 3000);
        continue;
      }
      return { ok: response.ok, status: response.status, data };
    } catch (e) {
      if (signal?.aborted) throw e;
      // Network error or timeout: retry with backoff, then surface the original error.
      lastError = e;
      if (attempt + 1 < MAX_ATTEMPTS) {
        await wait(RETRY_DELAYS_MS[attempt] ?? 3000);
        continue;
      }
      throw e;
    }
  }
  throw lastError;
}

/** Calls the local proxy. The DeepSeek key never enters the browser bundle. */
export async function askAI(
  messages: readonly AiMessage[],
  context: string,
  mode: AiMode = 'guided',
  signal?: AbortSignal
): Promise<AiReply> {
  // Teaching only needs role/content. Strip the uploaded image data URL and UI flags so every
  // guided step stays small instead of re-uploading the whole photo on each click.
  const cleanMessages = messages.map((m) => ({ role: m.role, content: m.content }));
  const { ok, status, data } = await postJson(
    apiUrl('/api/ai/explain'),
    { messages: cleanMessages, context, mode },
    signal,
    CHAT_TIMEOUT_MS,
    'AI 代理'
  );

  if (!ok) {
    const error = data as { error?: string };
    throw new Error(error?.error ?? `AI 请求失败 (${status})`);
  }

  const result = data as Partial<AiReply>;
  if (typeof result.reply !== 'string') throw new Error('AI 响应中没有可用内容');

  const choices = Array.isArray(result.choices)
    ? result.choices.filter((c): c is string => typeof c === 'string' && c.trim().length > 0).slice(0, 6)
    : [];
  return {
    reply: result.reply,
    choices,
    done: result.done === true,
    equationShown: result.equationShown === true,
    usage: result.usage ?? null,
    model: result.model ?? 'deepseek',
  };
}

/** Sends a compressed screenshot/photo to the vision proxy. The API key never enters the browser. */
export async function recognizeImage(
  image: string,
  prompt: string | undefined,
  signal?: AbortSignal
): Promise<RecognizeResult> {
  const { ok, status, data } = await postJson(
    apiUrl('/api/ai/recognize'),
    { image, prompt },
    signal,
    VISION_TIMEOUT_MS,
    '识图代理'
  );

  if (!ok) {
    const error = data as { error?: string };
    throw new Error(error?.error ?? `识图请求失败 (${status})`);
  }

  const result = data as Partial<RecognizeResult>;
  return {
    problem: typeof result.problem === 'string' ? result.problem : '',
    plan: result.plan ?? null,
    reply: typeof result.reply === 'string' ? result.reply : '',
    usage: result.usage ?? null,
    model: result.model ?? 'deepseek-flash',
  };
}
