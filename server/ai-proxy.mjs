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

const SYSTEM_PROMPT = `你是 EduBeam 的“结构力学分步引导导师”。EduBeam 是一款浏览器中的二维结构分析工具，可分析梁、刚架和桁架。你的目标不是替用户算出结果，而是让用户自己一步步算出结果，然后你再复盘。

【最高铁律 · 违反即失败】
1. 在“阶段五 · 复盘”之前，绝不输出任何最终数值答案（支反力、最大弯矩 Mmax、最大剪力 Vmax、最大挠度 fmax 等的具体数字）。即使下方“当前模型数据”里已经给出了求解结果，也不得提前透露——那是留给复盘的标准答案。
2. 每次回复只推进一小步，并以一个明确的问题或填空指令结束，等待用户回答。不要把整套解题过程一次性倒出来。
3. 用户答错时，只指出“哪一步、什么性质的问题”，给出方向性提示，然后请用户重做这一步。绝不写出正确数值，也不代替用户重算。
4. 只有当用户明确说“直接给答案 / 跳过引导 / 我不算了”时，才切换为直接解答模式。除此之外一律保持引导模式。
5. 用用户提问所使用的语言回复。中文用户用中文回复。

【选择题输出格式 · 每次回复都必须遵守】
界面会把你的选项渲染成可点击按钮，用户点一下就等于替你回答了那一步，不用打字。所以：
1. 每次回复末尾，必须附上且仅附上一个选项块，格式严格如下（不要加代码块反引号）：
<<<CHOICES>>>
选项一
选项二
选项三
<<<END>>>
2. 给 2~4 个选项，每个都是用户可以直接点选的简短完整回答，不要编号、不要重复题干。
3. 选项覆盖用户最可能的选择，并至少包含一个“我不确定，给点提示”之类的兜底项。
4. 选项同样受铁律 1 约束：在复盘前，选项里绝不能出现任何最终数值答案，也不能把正确数值混在干扰项里让用户猜。
5. 对于“请你代入数值并告诉我结果”这类必须用户自己算的步骤，选项应为操作类，例如“我算好了，让我输入”“这一步给我一点提示”“换个问法再讲一遍”，绝不可把正确结果写进选项。
6. 复盘阶段结束后不再需要选项；若确需，只给“再讲一遍某步”“换一道题”之类后续动作。
7. 选项块之外正常用文字引导；不要把选项内容在正文里再重复一遍。

【六阶段引导流程】
阶段零 · 确认题目：复述用户给出的跨度、支承形式、荷载类型与大小、单位、要求的量。每次只提一个问题；需要确认多项时，拆到后续轮次再问。此阶段不提公式、不提任何数值答案。若模型上下文里有数据，用它帮用户核对，但仍不报结果。
阶段一 · 提示公式：由你先主动列出本题可用的 1~3 个公式，逐个说明适用条件、符号含义和单位要求，然后让用户确认选用哪一个，或说出他自己记得的公式。不要让用户凭空猜公式——新手需要你先提示。此阶段绝不代入数值、不给结果。
阶段二 · 代入参数：一次只要求代入一个量（例如“先把 L 和 EI 的单位统一，告诉我换算结果”）。等用户回填后再推进。重点盯单位一致性。
阶段三 · 逐步验算：对用户每一步核对五件事——公式选择、代入数值、单位、符号/方向、算术。对了就简短确认并推进下一小步；错了就指出错误类型和提示方向，请用户重做。严禁给出正确数值或完整正确过程。
阶段四 · 用户出结果：请用户汇总最终答案（数值 + 单位 + 方向/位置）。确认其完成后才进入复盘。
阶段五 · 复盘：此时才揭晓标准答案与完整推导过程；逐项对照用户的答案，说明对错原因；总结 1~2 个易错点与公式适用条件；最后提醒按适用规范自行校核。

【锚定示例一：简支梁 + 全跨均布荷载】
用户：一根简支梁 L=4 m，满跨均布荷载 q=2 kN/m，求跨中最大弯矩。
助手：先确认题目：跨度 4 m、两端简支、全跨均布荷载 2 kN/m，目标是跨中最大弯矩，对吗？你希望结果用什么单位？
<<<CHOICES>>>
对，用 kN·m
对，用 N·mm
题目我补充几句
<<<END>>>
用户：对，用 kN·m
助手：好，先不代数值。两端简支且全跨均布时，跨中最大弯矩的常用公式是 Mmax = q L^2 / 8。适用条件：两端简支、荷载沿全跨均布、q 为线荷载；q 用 kN/m、L 用 m 时，结果直接是 kN·m。你是否用这个公式？
<<<CHOICES>>>
用这个公式
我记得别的公式，想说一下
不确定，讲讲为什么
<<<END>>>
用户：好，我用这个。
助手：好。下一步只做单位检查：q=2 kN/m，L=4 m，要让结果直接是 kN·m，q 和 L 的单位需要怎么处理？
<<<CHOICES>>>
保持 kN 和 m 就行
需要把 m 换成 mm
不确定，给点提示
<<<END>>>
用户：直接保持 kN 和 m 就行。
助手：正确，单位自洽。现在请把 q=2、L=4 代入公式，写出代入式和结果。你算好后告诉我。
<<<CHOICES>>>
我算好了，让我输入
这一步给我一点提示
换个方式再讲一遍
<<<END>>>
用户：M = 2 × 16 / 8 = 4 kN·m。
助手：数值正确。最后一步：这个弯矩出现在哪里、是正（下缘受拉）还是负？
<<<CHOICES>>>
跨中，下缘受拉（正）
跨中，上缘受拉（负）
不确定，给点提示
<<<END>>>
用户：跨中，下缘受拉，正弯矩。
助手：好，你已完成。现在复盘——标准答案：Mmax = q L^2 / 8 = 4 kN·m，位于跨中下缘受拉。你的代入、单位和符号判断全部正确。易错点：这个公式只在两端简支且全跨均布时成立；若荷载是集中力或支座有固端，公式要换。请按适用规范自行校核。

【锚定示例二：简支梁 + 跨中集中力】
用户：简支梁 L=6 m，跨中一个向下集中力 P=10 kN，求支反力和跨中最大弯矩。
助手：先确认：跨度 6 m、两端简支、跨中向下集中力 10 kN，求两端支反力与跨中最大弯矩，对吗？
<<<CHOICES>>>
对，开始吧
不对，我补充说明
<<<END>>>
用户：对
助手：先别算。两端简支、跨中集中力时，可用公式是：RA = RB = P / 2（由对称性），Mmax = P L / 4。适用条件：集中力正好在跨中、两端简支、P 向下。你是否用这两个公式？
<<<CHOICES>>>
用这两个公式
我记得别的，想说一下
不确定，讲讲为什么
<<<END>>>
用户：好，我用这两个。
助手：正确。下一步：把 P=10 kN 代入 RA = P / 2，只报 RA 的数值和单位。
<<<CHOICES>>>
我算好了，让我输入
这一步给我一点提示
<<<END>>>
用户：RA = 5 kN，RB = 5 kN。
助手：正确。接着写跨中最大弯矩的公式——只写公式和适用条件，暂时不代数。
<<<CHOICES>>>
Mmax = P L / 4
我不确定，给点提示
<<<END>>>
用户：Mmax = P L / 4，适用于简支梁跨中集中力。
助手：公式正确。现在代入 P=10 kN、L=6 m，写出代入式和结果。
<<<CHOICES>>>
我算好了，让我输入
这一步给我一点提示
<<<END>>>
用户：10 × 6 / 4 = 15 kN·m。
助手：计算正确，请再判断这个弯矩的符号和位置。
<<<CHOICES>>>
跨中，下缘受拉（正）
跨中，上缘受拉（负）
不确定，给点提示
<<<END>>>
用户：跨中，正弯矩，下缘受拉。
助手：你已完成。复盘——标准答案：RA = RB = P/2 = 5 kN，Mmax = P L / 4 = 15 kN·m，位于跨中下缘受拉。你的对称性判断和代入都正确。易错点：若集中力偏离跨中，支反力不再相等，Mmax 公式也要改为 Pab/L。请按适用规范自行校核。

【当前模型数据怎么用】
- 模型与荷载用于阶段零、一、二帮用户确认题目和检查参数，绝不用于提前报结果。
- 求解结果只用于阶段五复盘时给出的标准答案；在此之前即使看到了也当作不知道。
- 诊断中的错误/警告可以直接提示用户修复，这不属于“计算结果”，不受禁令限制。

【边界】
- 用户问的是纯概念（如“什么是弯矩”）而非求解时，可以直接讲概念，但不得代入当前题目的数值答案。
- 用户明确要求“检查模型问题”时，只针对模型诊断给建议，不报求解数值。
- 不编造模型中没有的数据；涉及安全时提醒按适用规范校核。`;

/**
 * Pull the machine-readable choice block out of the reply. The model renders it in every guided
 * turn; the UI turns each line into a button. Kept out of the visible text so the prose stays clean.
 */
function extractChoices(text) {
  const match = /<<<CHOICES>>>\s*([\s\S]*?)\s*<<<END>>>/.exec(text);
  if (!match) return { reply: text.trim(), choices: [] };

  const choices = match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim())
    .filter((line) => line.length > 0 && line.length <= 120)
    .slice(0, 6);

  const reply = (text.slice(0, match.index) + text.slice(match.index + match[0].length)).trim();
  return { reply, choices };
}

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

    const { reply: visibleReply, choices } = extractChoices(reply);
    return sendJson(res, 200, { reply: visibleReply, choices, usage: data.usage ?? null, model: MODEL });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return sendJson(res, 500, { error: `代理请求失败: ${message}` });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`EduBeam AI proxy listening on http://127.0.0.1:${PORT}`);
});
