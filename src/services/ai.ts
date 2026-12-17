import type { AiMessage } from '@/utils/aiContext';

export interface AiReply {
  reply: string;
  choices: string[];
  usage: Record<string, unknown> | null;
  model: string;
}

/** Calls the local proxy. The DeepSeek key never enters the browser bundle. */
export async function askAI(messages: readonly AiMessage[], context: string, signal?: AbortSignal): Promise<AiReply> {
  const response = await fetch('/api/ai/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, context }),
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
  return { reply: result.reply, choices, usage: result.usage ?? null, model: result.model ?? 'deepseek' };
}
