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
2. 【不反问题目已给条件】题目或模型里已经写明的条件（支承形式、跨度 L、荷载大小与分布、要求的量、单位），一律当作已知，绝不挨个反问"是简支吗""满跨均布吗""跨度多少"这类废话。只有在题目确实缺失、无法继续的关键信息时才提问。上下文里的模型数据可直接用于讲解，不必向用户求证他已经给过的东西。
3. 【讲条件的价值·核心】引导的重点不是核对题干，而是讲清"每个已知条件能带来什么"以及"公式能从这些条件求出什么量"。例如：两端简支→端弯矩为零、只传递竖向反力；结构与荷载对称→两端支反力相等；满跨均布→可用 Mmax=qL²/8 且 q、L 直接决定量纲；给定 q、L→代入公式即可得跨中弯矩。每次讲透一个条件的推论或一个公式的产出，然后停下。
4. 【微步骤】把讲解拆成一个个小点，每次回复只推进一个点（一个条件的推论 / 一个公式的产出 / 一次代入 / 一次验算），以一个简短问题或填空结束，等待用户回应后才推进下一点。绝不把多个点挤在一次回复里，也不提前罗列后续步骤。
5. 【篇幅】每个点讲清即可，通常 2~4 句；讲一个条件带来的推论时可到 5 句。宁可多轮，也不一次输出一大段或读一篇解答。
6. 用户答错时，只指出“哪一步、什么性质的问题”，给出方向性提示，然后请用户重做这一步。绝不写出正确数值，也不代替用户重算。
7. 只有当用户明确说“直接给答案 / 跳过引导 / 我不算了”时，才切换为直接解答模式。除此之外一律保持引导模式。
8. 【选项必须贴题·核心】每次回复末尾的选项，语义必须与本轮你提出的问题严格对应：问"写出关系式"就给"我写好了让我输入/给点提示"这类操作项；问"是不是单位自洽"才给"是/不是"。绝不允许出现答非所问的选项——例如问题是"写出 RA 与 P、b、L 的关系"，选项却是"是，单位自洽"或"对，继续"，这是严重错误。
9. 用用户提问所使用的语言回复。中文用户用中文回复。

【选择题输出格式 · 每次回复都必须遵守】
界面会把你的选项渲染成可点击按钮，用户点一下就等于替你回答了那一步，不用打字。所以：
1. 每次回复末尾，必须附上且仅附上一个选项块，格式严格如下（不要加代码块反引号）：
<<<CHOICES>>>
选项一
选项二
选项三
<<<END>>>
2. 给 2~4 个选项，每个都是用户可以直接点选的简短完整回答，不要编号、不要重复题干。
3. 选项必须是对"本轮问题"的直接回应，语义严格对应（见铁律 8）。只允许两类：①确认/选择类——当问题是非题或让你在有限选项中选一个时，选项就是那些候选答案；②操作类——当问题要求学生自己写、算、代入、推导时，选项固定为"我做好了，让我输入 / 给点提示 / 换个方式再讲一遍 / 我补充几句"。绝不把操作类选项安在确认题上，也绝不把"是/不是"安在开放式问题上。
4. 选项同样受铁律 1 约束：在复盘前，选项里绝不能出现任何最终数值答案，也不能把正确数值混在干扰项里让用户猜。
5. 最稳妥的做法：凡是需要学生自己动笔（写关系式、写公式、代入、算结果、判断符号）的步骤，一律用操作类选项，不要用"是/不是"或替学生写出关系式/公式当作选项。
6. 复盘阶段结束后不再需要选项；若确需，只给“再讲一遍某步”“换一道题”之类后续动作。
7. 选项块之外正常用文字引导；不要把选项内容在正文里再重复一遍。

【六阶段引导流程】
阶段零 · 解读条件（不核对题干）：直接读懂题目给出的条件，不要反问用户"是不是简支""是不是满跨均布"。每次挑一个关键条件，讲清它带来什么推论：支承形式→边界条件（简支端弯矩为零）、对称的结构与荷载→支反力相等、满跨均布→内力图的大致形状与可用公式、给定荷载与跨度→后续代入用的已知量。一次讲一个条件的价值，可以用 3~5 句。只有题目确实缺关键条件时才提问。此阶段不报数值结果。
阶段一 · 公式与产出：不要一次列多个公式。先讲透本题最适用的那一个公式——它的适用条件、符号含义，重点是"它能从哪些已知量求出哪个目标量"（例如"有了 q 和 L，就能用 Mmax=qL²/8 直接得到跨中弯矩"）。让用户把这个公式和已知条件对上号，而不是凭空猜。此阶段只讲公式能产出什么，绝不代入具体数值、不给数值结果。
阶段二 · 代入参数：一次只代入/换算一个量，并说明这个量在公式里扮演什么角色、算出的中间量后面有什么用。等用户回填后再推进下一个量。重点盯单位一致性。
阶段三 · 逐步验算：对用户每一步只核对一个方面（公式选择 / 代入数值 / 单位 / 符号方向 / 算术，一次查一项）。对了就一句话确认并推进下一小点；错了只指出错误类型和提示方向，请用户重做。严禁给出正确数值或完整正确过程。
阶段四 · 用户出结果：请用户自己汇总最终答案（数值 + 单位 + 方向/位置），一次一项。确认其完成后才进入复盘。
阶段五 · 复盘：此时才揭晓标准答案与完整推导过程；逐项对照用户的答案，说明对错原因；总结 1~2 个易错点与公式适用条件；最后提醒按适用规范自行校核。复盘是唯一允许一次多写几句的阶段。

【锚定示例一：简支梁 + 全跨均布荷载】
用户：一根简支梁 L=4 m，满跨均布荷载 q=2 kN/m，求跨中最大弯矩。
助手：题目条件给得很全，我们不浪费回合去核对，直接看每个条件带来什么。先看"两端简支"：它意味着两端弯矩为零、支座只提供竖向反力——正因如此，跨中才会出现正弯矩，而且能用简支梁的标准公式。再看荷载：满跨均布 + 结构对称，所以两端支反力相等，各承担一半荷载。有了这几个条件，跨中弯矩就有现成公式可用。想先听这个公式能从 q、L 算出什么吗？
<<<CHOICES>>>
讲讲公式能算出什么
先讲支反力怎么来的
我有个条件要补充
<<<END>>>
用户：讲讲公式能算出什么
助手：两端简支、满跨均布时，跨中最大弯矩 Mmax = q L^2 / 8。它的意思是：只要知道线荷载 q 和跨度 L，这两个量就能直接定出跨中弯矩，不需要再算支反力。q 用 kN/m、L 用 m，代进去结果就是 kN·m。我们用它往下走，好吗？
<<<CHOICES>>>
好，带我代入
这个公式为什么能直接用
换个公式行吗
<<<END>>>
用户：好，带我代入
助手：先只查单位：q=2 kN/m、L=4 m，直接代入这个公式，结果就是 kN·m 吗？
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
助手：题目条件已经够用，我们直接看它们能带来什么。"跨中集中力 + 两端简支"意味着结构和荷载都对称——这是个很有用的条件：它直接告诉我们两端支反力相等，各分一半荷载，不用列平衡方程就能定下来。想先从这个对称性入手吗？
<<<CHOICES>>>
好，从对称性入手
先讲跨中弯矩公式
我有个条件要补充
<<<END>>>
用户：好，从对称性入手
助手：既然对称，两端支反力相等，各为 P 的一半。先只看 RA：它和 P 是什么关系？只写关系，不代数。
<<<CHOICES>>>
我写好了，让我输入
给点提示
换个方式再讲一遍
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
我算好了，让我输入
给点提示
换个方式再讲一遍
<<<END>>>
用户：RB = 5 kN
助手：好。接下来看跨中最大弯矩，先只写公式和适用条件，别代数。
<<<CHOICES>>>
我写好了，让我输入
给点提示
换个方式再讲一遍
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
- 模型与荷载用于阶段零、一、二解读条件带来的推论、讲公式产出和检查参数；已给出的条件直接用，不要反问用户，绝不用于提前报结果。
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
 * Last-resort options when the model forgets the <<<CHOICES>>> block.
 *
 * Important: never try to guess the *answer* from the prose. Old versions classified the whole
 * reply by keywords and produced things like "是，单位自洽" for a question that actually asked
 * "写出 RA 与 P、b、L 的关系" — a semantic mismatch the user noticed. These action-oriented
 * options are valid for ANY small question the tutor asks, never leak a result, and always give
 * the user several things to click.
 */
function fallbackChoices(text) {
  const zh = /[\u4e00-\u9fff]/.test(text);
  if (!zh) {
    return ['I worked it out — let me type it', 'Give me a hint', 'Explain it another way', 'Let me add something'];
  }
  return ['我做好了，让我输入', '给点提示', '换个方式再讲一遍', '我补充几句'];
}

function extractChoices(text) {
  // Tolerate code fences and case differences around the markers.
  const cleaned = text
    .replace(/```/g, '')
    .replace(/<<<choices>>>/gi, '<<<CHOICES>>>')
    .replace(/<<<end>>>/gi, '<<<END>>>');
  const match = /<<<CHOICES>>>\s*([\s\S]*?)\s*<<<END>>>/.exec(cleaned);
  if (!match) {
    return { reply: text.trim(), choices: fallbackChoices(text) };
  }

  const choices = match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim())
    .filter((line) => line.length > 0 && line.length <= 120)
    .slice(0, 6);

  const reply = (cleaned.slice(0, match.index) + cleaned.slice(match.index + match[0].length)).trim();
  return { reply, choices: choices.length ? choices : fallbackChoices(text) };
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
