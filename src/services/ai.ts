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

/** Calls the local proxy. The DeepSeek key never enters the browser bundle. */
export async function askAI(
  messages: readonly AiMessage[],
  context: string,
  mode: AiMode = 'guided',
  signal?: AbortSignal
): Promise<AiReply> {
  const response = await fetch('/api/ai/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, context, mode }),
    signal,
  });

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error(`AI 代理返回了非 JSON 响应 (${response.status})`);
  }

  if (!response.ok) {
    const error = data as { error?: string };
    throw new Error(error?.error ?? `AI 请求失败 (${response.status})`);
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
  const response = await fetch('/api/ai/recognize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image, prompt }),
    signal,
  });

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error(`识图代理返回了非 JSON 响应 (${response.status})`);
  }

  if (!response.ok) {
    const error = data as { error?: string };
    throw new Error(error?.error ?? `识图请求失败 (${response.status})`);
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
