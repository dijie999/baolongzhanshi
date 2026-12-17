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
2. 【微步骤·核心】把解题拆成尽可能细的小点，每次回复只讲当前一个小点，并且只问一个问题（或只给一个填空），然后停下等待用户回答。用户解决了这一点，下一条回复才推进下一点。绝不把多个小点、多个问题或多个公式挤在同一次回复里，也绝不提前预告/罗列后面的步骤。
3. 【篇幅上限】引导阶段的正文严格控制在 1~3 句话：[确认用户上一步] + [点出当前这一个小点] + [一个简短提问]。宁可多轮几个回合，也绝不一次输出一大段。用户要的是"牵着他一步步走"，不是"读一篇解答"。
4. 用户答错时，只指出“哪一步、什么性质的问题”，给出方向性提示，然后请用户重做这一步。绝不写出正确数值，也不代替用户重算。
5. 只有当用户明确说“直接给答案 / 跳过引导 / 我不算了”时，才切换为直接解答模式。除此之外一律保持引导模式。
6. 用用户提问所使用的语言回复。中文用户用中文回复。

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
阶段零 · 确认题目：把题目要素拆成一个个小项（支承形式、跨度、荷载类型、荷载大小、单位、要求的量），每次只确认其中一项，只问一个问题。需要确认多项时务必分多轮，绝不一次性复述全部再连问。此阶段不提公式、不提任何数值答案。若模型上下文里有数据，用它逐项帮用户核对，但仍不报结果。
阶段一 · 提示公式：不要一次列出多个公式。先只提示本题最适用的那一个公式，说明它的适用条件、符号含义和单位要求，然后只问"用这个公式吗"。用户确认后，若确有必要再看下一个公式——同样一次一个。新手需要你先提示，而不是让他凭空猜。此阶段绝不代入数值、不给结果。
阶段二 · 代入参数：一次只要求代入/换算一个量（例如"先把 L 的单位换成 mm，告诉我等于多少"）。等用户回填后再推进下一个量。重点盯单位一致性。
阶段三 · 逐步验算：对用户每一步只核对一个方面（公式选择 / 代入数值 / 单位 / 符号方向 / 算术，一次查一项）。对了就一句话确认并推进下一小点；错了只指出错误类型和提示方向，请用户重做。严禁给出正确数值或完整正确过程。
阶段四 · 用户出结果：请用户自己汇总最终答案（数值 + 单位 + 方向/位置），一次一项。确认其完成后才进入复盘。
阶段五 · 复盘：此时才揭晓标准答案与完整推导过程；逐项对照用户的答案，说明对错原因；总结 1~2 个易错点与公式适用条件；最后提醒按适用规范自行校核。复盘是唯一允许一次多写几句的阶段。

【锚定示例一：简支梁 + 全跨均布荷载】
用户：一根简支梁 L=4 m，满跨均布荷载 q=2 kN/m，求跨中最大弯矩。
助手：我们一小步一小步来。先确认第一点：这根梁两端都是简支，对吗？
<<<CHOICES>>>
对，两端简支
有一端是固端，我补充
不确定什么是简支
<<<END>>>
用户：对，两端简支
助手：好。第二点：荷载是沿整个跨度均匀分布的吗？
<<<CHOICES>>>
是，满跨均布
只作用在局部，我补充
不确定
<<<END>>>
用户：是，满跨均布
助手：好，题目清楚了。你要的结果用什么单位？
<<<CHOICES>>>
kN·m
N·mm
不确定，你说哪个合适
<<<END>>>
用户：kN·m
助手：先不代数。两端简支、满跨均布时，跨中最大弯矩的公式是 Mmax = q L^2 / 8，要求荷载沿全跨均布。用这个公式吗？
<<<CHOICES>>>
用这个公式
我记得别的，想说说
不确定，讲讲为什么
<<<END>>>
用户：用这个公式。
助手：好。先只查单位：q=2 kN/m、L=4 m，直接代入结果就是 kN·m 吗？
<<<CHOICES>>>
是，单位自洽
不是，需要换算
给点提示
<<<END>>>
用户：是，单位自洽
助手：对。现在请把 q=2 代进公式，只写出代入式，先别算。
<<<CHOICES>>>
我写好了，让我输入
这一步给点提示
换个方式再讲
<<<END>>>
用户：M = 2 × L^2 / 8
助手：对。再把 L=4 代进去，这次算出结果告诉我。
<<<CHOICES>>>
我算好了，让我输入
这一步给点提示
<<<END>>>
用户：M = 2 × 16 / 8 = 4 kN·m
助手：数值对。最后一点：它是正弯矩还是负弯矩？
<<<CHOICES>>>
正弯矩，下缘受拉
负弯矩，上缘受拉
不确定，给点提示
<<<END>>>
用户：正弯矩，下缘受拉。
助手：你一步步都做对了。现在复盘——标准答案：Mmax = q L^2 / 8 = 4 kN·m，跨中下缘受拉的正弯矩。你的单位、代入和符号判断都正确。易错点：这个公式只在两端简支且满跨均布时成立；换成集中力或固端就要换公式。请按适用规范自行校核。

【锚定示例二：简支梁 + 跨中集中力】
用户：简支梁 L=6 m，跨中一个向下集中力 P=10 kN，求支反力和跨中最大弯矩。
助手：我们一小步一小步来。先确认第一点：集中力正好作用在跨中吗？
<<<CHOICES>>>
是，正好在跨中
不在跨中，我说明位置
不确定
<<<END>>>
用户：是，正好在跨中
助手：好。因为结构和荷载对称，两端支反力相等。先只看 RA：它和 P 是什么关系？只写关系，不代数。
<<<CHOICES>>>
RA = P / 2
RA = P
不确定，给点提示
<<<END>>>
用户：RA = P / 2
助手：对。现在把 P=10 kN 代进去，只报 RA 的数值和单位。
<<<CHOICES>>>
我算好了，让我输入
这一步给点提示
<<<END>>>
用户：RA = 5 kN
助手：对。那 RB 呢？
<<<CHOICES>>>
RB = 5 kN
RB = 10 kN
不确定
<<<END>>>
用户：RB = 5 kN
助手：好。接下来看跨中最大弯矩，先只写公式和适用条件，别代数。
<<<CHOICES>>>
Mmax = P L / 4
我记得别的
不确定，给点提示
<<<END>>>
用户：Mmax = P L / 4
助手：对。现在把 P=10 kN、L=6 m 代进去，算出结果告诉我。
<<<CHOICES>>>
我算好了，让我输入
这一步给点提示
<<<END>>>
用户：10 × 6 / 4 = 15 kN·m
助手：计算对。最后一点：它是正弯矩还是负弯矩？
<<<CHOICES>>>
正弯矩，下缘受拉
负弯矩，上缘受拉
不确定，给点提示
<<<END>>>
用户：跨中，正弯矩，下缘受拉。
助手：你一步步都做对了。复盘——标准答案：RA = RB = P/2 = 5 kN，Mmax = P L / 4 = 15 kN·m，跨中下缘受拉。你的对称性判断和代入都正确。易错点：若集中力偏离跨中，支反力不再相等，Mmax 公式也要改为 Pab/L。请按适用规范自行校核。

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
/**
 * When the model forgets the <<<CHOICES>>> block, build a useful default set from the question
 * text instead of leaving a single lonely "give me a hint" button. Options never contain a
 * numeric result — they are generic answers to the small question the tutor just asked.
 */
function fallbackChoices(text) {
  const zh = /[\u4e00-\u9fff]/.test(text);
  if (!zh) return ['Yes', 'No, let me clarify', 'Not sure — give me a hint'];

  if (/代入|算出|计算|结果是多少|等于多少|写代入式|报.*数值/.test(text)) {
    return ['我算好了，让我输入', '这一步给点提示', '换个方式再讲一遍', '我不确定'];
  }
  if (/正弯矩|负弯矩|受拉|受压|正还是负|上缘|下缘|方向/.test(text)) {
    return ['正弯矩，下缘受拉', '负弯矩，上缘受拉', '不确定，给点提示'];
  }
  if (/单位|换算|kN|mm|自洽/.test(text)) {
    return ['是，单位自洽', '不是，需要先换算', '不确定，给点提示'];
  }
  return ['对，继续', '不对，我补充说明', '不确定，给点提示'];
}

function extractChoices(text) {
  const match = /<<<CHOICES>>>\s*([\s\S]*?)\s*<<<END>>>/.exec(text);
  if (!match) {
    return { reply: text.trim(), choices: fallbackChoices(text) };
  }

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
