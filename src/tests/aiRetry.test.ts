import { describe, it, expect, vi, afterEach } from 'vitest';
import { askAI } from '@/services/ai';

type FetchCall = { url: string; body: string };

function mockFetch(responses: Array<{ status: number; body: string }>) {
  const calls: FetchCall[] = [];
  let index = 0;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    calls.push({ url: String(input), body: String(init?.body ?? '') });
    const response = responses[Math.min(index, responses.length - 1)];
    index += 1;
    return {
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      json: async () => JSON.parse(response.body),
    } as Response;
  });
  return { calls, spy };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('askAI resilience', () => {
  const okBody = JSON.stringify({ reply: '第一步', choices: ['A', 'B'], done: false });

  it('echoes the sharecode from the page URL on API calls', async () => {
    const original = window.location.href;
    // happy-dom allows replacing location via history.replaceState on same origin.
    window.history.replaceState({}, '', '/?sharecode=VIF4G63U25');
    const { calls } = mockFetch([{ status: 200, body: okBody }]);
    try {
      await askAI([{ role: 'user', content: '下一步' }], '{}', 'guided');
      expect(calls[0].url).toBe('/api/ai/explain?sharecode=VIF4G63U25');
    } finally {
      window.history.replaceState({}, '', original);
    }
  });

  it('strips image data URLs and UI flags from chat history', async () => {
    const { calls } = mockFetch([{ status: 200, body: okBody }]);
    await askAI(
      [
        { role: 'user', content: '已上传题目图片', image: 'data:image/jpeg;base64,AAAA' } as never,
        { role: 'assistant', content: '选项', choices: ['A'], done: false } as never,
        { role: 'user', content: '我已明白这一步，请开始下一步' },
      ],
      '{}',
      'guided'
    );
    expect(calls).toHaveLength(1);
    const sent = JSON.parse(calls[0].body);
    expect(sent.messages).toEqual([
      { role: 'user', content: '已上传题目图片' },
      { role: 'assistant', content: '选项' },
      { role: 'user', content: '我已明白这一步，请开始下一步' },
    ]);
    expect(calls[0].body).not.toContain('data:image');
  });

  it('retries once on a transient 504 and returns the guided reply', async () => {
    const { calls } = mockFetch([
      { status: 504, body: JSON.stringify({ error: 'AI 服务响应超时' }) },
      { status: 200, body: okBody },
    ]);
    const result = await askAI([{ role: 'user', content: '下一步' }], '{}', 'guided');
    expect(calls).toHaveLength(2);
    expect(result.reply).toBe('第一步');
    expect(result.choices).toEqual(['A', 'B']);
  });

  it('retries once on a non-JSON 5xx gateway error page', async () => {
    const { calls } = mockFetch([
      { status: 502, body: '<html>upstream unavailable</html>' },
      { status: 200, body: okBody },
    ]);
    const result = await askAI([{ role: 'user', content: '下一步' }], '{}', 'guided');
    expect(calls).toHaveLength(2);
    expect(result.reply).toBe('第一步');
  });

  it('does NOT retry on a 400 client error', async () => {
    const { calls } = mockFetch([{ status: 400, body: JSON.stringify({ error: 'messages 必须是非空数组' }) }]);
    await expect(askAI([], '{}', 'guided')).rejects.toThrow('messages 必须是非空数组');
    expect(calls).toHaveLength(1);
  });

  it('recovers after several 500 gateway HTML pages while a sandbox wakes up', async () => {
    const { calls } = mockFetch([
      { status: 500, body: '<html>502 Bad Gateway</html>' },
      { status: 500, body: '<html>502 Bad Gateway</html>' },
      { status: 500, body: '<html>502 Bad Gateway</html>' },
      { status: 200, body: okBody },
    ]);
    const result = await askAI([{ role: 'user', content: '下一步' }], '{}', 'guided');
    expect(calls).toHaveLength(4);
    expect(result.reply).toBe('第一步');
  }, 15000);

  it('surfaces a friendly message after all transient attempts fail', async () => {
    const { calls } = mockFetch([{ status: 500, body: '<html>502 Bad Gateway</html>' }]);
    await expect(askAI([{ role: 'user', content: '下一步' }], '{}', 'guided')).rejects.toThrow('服务正在唤醒');
    expect(calls).toHaveLength(5);
  }, 15000);
});
