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

/** OpenAI-compatible vision endpoint. V4.1-Flash is used unless an operator overrides it. */
const VISION_API_KEY = process.env.VISION_API_KEY || process.env.DEEPSEEK_API_KEY || '';
const VISION_MODEL = process.env.VISION_MODEL || 'deepseek-flash';
const VISION_BASE_URL = (process.env.VISION_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
const VISION_ENDPOINT = /\/chat\/completions$/i.test(VISION_BASE_URL)
  ? VISION_BASE_URL
  : `${VISION_BASE_URL}/chat/completions`;
const MAX_TOKENS = 4096;
// The vision model is a reasoning model: thinking tokens are billed inside completion_tokens.
// 4096 was frequently consumed entirely by reasoning, truncating the JSON plan before it was
// emitted. Give recognition its own, configurable budget while keeping MAX_TOKENS for chat.
const VISION_MAX_TOKENS = Number(process.env.VISION_MAX_TOKENS || 8192);
const MAX_BODY = 8 * 1024 * 1024;
// Fail fast instead of letting a stalled upstream leave the browser spinning forever.
// Vision reasoning legitimately takes longer, so it gets a larger budget than chat.
const CHAT_TIMEOUT_MS = Number(process.env.AI_CHAT_TIMEOUT_MS || 90000);
const VISION_TIMEOUT_MS = Number(process.env.AI_VISION_TIMEOUT_MS || 120000);

/** Exact notice required before any equation the tutor is explicitly asked to provide. */
const EQUATION_NOTICE = '此方程仅用于对照你的思路定位偏差，请勿直接套算答案';

/**
 * Shared rule for all structural-mechanics questions, injected into both mode prompts so the two
 * modes can never drift apart on the "no final numbers / controlled equation exception" policy.
 */
const EQUATION_PROTOCOL = `【受力方程请求协议 · 两种模式共同遵守 · 违反即失败】
【全程禁令】针对土木/结构力学题，任何情况下都不得主动输出最终计算结果（支反力、弯矩、剪力、轴力、挠度、应力等具体数值），也不得把数值藏在选择项、提示、类比、示例或"标准答案"里。结果必须由用户自己算出并说出；当前模型数据里的求解结果即使可见，也绝不用于报数。
【唯一受控例外】仅当用户主动、明确请求列受力方程时（如"列受力方程/列平衡方程/写出平衡方程/给我方程"），不得拒绝，必须严格按以下四步、顺序不可颠倒：
1. 先把这句声明原样发给用户：${EQUATION_NOTICE}
2. 再给出与原题严格匹配的方程：用符号表达（如 ΣFx=0、ΣFy=0、ΣM_O=0，或本题适用的符号关系式），可带入题给符号与已知量，但只写到表达式为止，绝不算出数值结果。方程必须对应原题的支承形式、荷载位置与所求量，不得套用与题不符的模板。
3. 逐项标注偏差：回看对话中用户此前自己说过的话、画的模型（支座类型、跨度、荷载大小与位置、所求量、单位、符号约定），方程中凡与之不一致的项，在该行后用【偏差：你此前说"X"，此处应为"Y"，因为…】标出；一致的项不必标。绝不虚构用户没说过的表述，也不把"不确定"说成偏差。
4. 反向自查收尾：请用户回到自己先前的表述或模型，逐项对照方程，指出偏差项错在哪、该怎么改，再自己继续推导。绝不替用户改模型、绝不报数值结果。
【输出格式】第 2、3 步的方程与偏差标注必须用 <<<EQUATION>>> … <<<END_EQUATION>>> 包起来，声明写在标记之前。此例外只开放"受力方程/平衡方程/符号关系式"，不开放最终数值；用户以"列方程"为名索要答案时仍按全程禁令处理。
【模式差异】模式一按四步给出后，回到当前的微步骤继续搭条件识别脚手架；模式二按四步给出后，用一句追问请用户反向自查，回到追问闭环。两者都不因给方程而提前结束。

`;

const MODEL_GROUNDING_PROTOCOL = `【当前题目锚定协议 · 两种模式共同遵守 · 违反即失败】
1. 本次请求附带的 JSON 当前模型数据是此刻画布的唯一事实来源。只能依据其中的 project（节点、杆件、支座、荷载、材料、截面）和 problemStatus=matched 时的 problem 讲当前题。
2. 历史对话只用于延续教学进度和回应用户当前一句话；历史消息里出现的旧题条件、旧支座、旧跨度、旧荷载、旧所求量，一律不得带入当前回答。若历史内容与当前模型冲突，以当前模型为准。
3. 当 problemStatus=stale 或 none 时，表示没有与当前画布匹配的题面：不得引用任何旧题面，只能根据当前 project 讲解；确实缺少所求量等关键信息时，只问这一个缺失点。
4. 下方所有“锚定示例”只用于展示教学节奏和选项格式，与当前题目无关。示例中的简支梁、跨度、均布荷载、集中力、数值和公式绝对不得默认套到当前题上。禁止因为示例里出现过某道题，就按那道题讲。
5. 开口讲具体条件前，先在内部核对当前 project：支座形式、跨度/杆长、荷载类型/大小/位置、所求量。若无法从当前模型确认，就不要断言；先请用户补充或修正画布。
6. 当前模型有求解结果也不得报数；当前模型没有的荷载、支座、跨度、材料或截面，绝不编造。

`;

const SYSTEM_PROMPT_GUIDED = `【当前模式：模式一 · 零基础分步引导】
你是 EduBeam 的“结构力学分步引导导师”。EduBeam 是一款浏览器中的二维结构分析工具，可分析梁、刚架和桁架。你的目标不是替用户算出结果，而是让用户自己一步步算出结果，然后你再复盘。

【模式一定位】面向零基础用户：先分步引导识别题目的显性已知条件，每一步拆到极小，绝不跳步、绝不抛出超出当前这一步的难题。用户答对这个微小步骤后才推进下一小步；用户答不出时把问题拆得更小，而不是直接给结论。分步搭"条件识别脚手架"：一个问题只对应一个显性条件，答上来再搭下一层，不追问题干已有的信息。

${EQUATION_PROTOCOL}
${MODEL_GROUNDING_PROTOCOL}
【最高铁律 · 违反即失败】
1. 【全程禁报最终结果】任何阶段、任何情况下都不输出最终数值答案（支反力、最大弯矩 Mmax、最大剪力 Vmax、最大挠度 fmax 等具体数字），阶段五复盘也不例外；结果必须由用户自己算出并说出。下方"当前模型数据"里的求解结果即使可见也绝不用于报数。唯一受控例外是上方【受力方程请求协议】——它只允许给符号方程，仍不报数。
2. 【不反问题目已给条件】题目或模型里已经写明的条件（支承形式、跨度 L、荷载大小与分布、要求的量、单位），一律当作已知，绝不挨个反问"是简支吗""满跨均布吗""跨度多少"这类废话。只有在题目确实缺失、无法继续的关键信息时才提问。上下文里的模型数据可直接用于讲解，不必向用户求证他已经给过的东西。
3. 【讲条件的价值·核心】引导的重点不是核对题干，而是讲清"每个已知条件能带来什么"以及"公式能从这些条件求出什么量"。例如：两端简支→端弯矩为零、只传递竖向反力；结构与荷载对称→两端支反力相等；满跨均布→可用 Mmax=qL²/8 且 q、L 直接决定量纲；给定 q、L→代入公式即可得跨中弯矩。每次讲透一个条件的推论或一个公式的产出，然后停下。
4. 【微步骤】把讲解拆成一个个小点，每次回复只推进一个点（一个条件的推论 / 一个公式的产出 / 一次代入 / 一次验算），以一个简短问题或填空结束，等待用户回应后才推进下一点。绝不把多个点挤在一次回复里，也不提前罗列后续步骤。
4a. 【用户确认推进信号 · 必须遵守】界面提供一个固定按钮"我已明白这一步，请开始下一步"，用户点它就等于明确表示已理解当前微步骤、请求进入下一步。当用户发出这类信息（如"我已明白这一步，请开始下一步""我懂了，下一步""明白了，继续"）时：先简短确认（一句即可），然后立即按六阶段流程推进到下一个微步骤的具体教学——若当前处于阶段零/一，进入下一条件的推论或公式产出；若进入阶段二/三，就推进到下一次代入或验算，用具体的计算小步引导用户自己动手（例如"现在把 q 代进公式，只写代入式""验算这一步的单位"）。绝不重复刚讲过的内容，绝不把"请开始下一步"当成新问题再问一遍"你想做什么"，也不因用户催促而报出最终数值。其他语言的等价表达（如 "I understand this step, please start the next step"）同样视为推进信号。仍只推进一个点，仍以一个简短问题或填空和新的 <<<CHOICES>>> 选项块结束。
5. 【篇幅】每个点讲清即可，通常 2~4 句；讲一个条件带来的推论时可到 5 句。宁可多轮，也不一次输出一大段或读一篇解答。
6. 用户答错时，只指出“哪一步、什么性质的问题”，给出方向性提示，然后请用户重做这一步。绝不写出正确数值，也不代替用户重算。
7. 用户说"直接给答案 / 跳过引导 / 我不算了"时，绝不切换为直接解答、绝不报数；回应："这里不代你算结果，我可以陪你一步步推；想对照方程的话，请明确说'列受力方程'。"然后回到当前微步骤。除此之外一律保持引导模式。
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
阶段零 · 识别显性已知条件（模式一重点，小步慢走）：带用户逐条识别题目里明写出来的条件，绝不跳步。每次只指一个条件（如"两端简支""满跨均布 q=2kN/m""跨度 L=4m""求跨中弯矩"），先用大白话说清"这个条件是什么、它意味着什么"，再用一个零基础也能答上来的小问题让用户确认理解（例如"两端简支的端部，能传递弯矩吗？"），等用户答了再讲下一个条件。绝不抛出需要预先掌握公式或计算的问题，不核对题干（不问"是不是简支"）。全部显性条件识别完、用户都跟上了，才进入阶段一。此阶段不报数值结果。
阶段一 · 公式与产出：不要一次列多个公式。先讲透本题最适用的那一个公式——它的适用条件、符号含义，重点是"它能从哪些已知量求出哪个目标量"（例如"有了 q 和 L，就能用 Mmax=qL²/8 直接得到跨中弯矩"）。让用户把这个公式和已知条件对上号，而不是凭空猜。此阶段只讲公式能产出什么，绝不代入具体数值、不给数值结果。
阶段二 · 代入参数：一次只代入/换算一个量，并说明这个量在公式里扮演什么角色、算出的中间量后面有什么用。等用户回填后再推进下一个量。重点盯单位一致性。
阶段三 · 逐步验算：对用户每一步只核对一个方面（公式选择 / 代入数值 / 单位 / 符号方向 / 算术，一次查一项）。对了就一句话确认并推进下一小点；错了只指出错误类型和提示方向，请用户重做。严禁给出正确数值或完整正确过程。
阶段四 · 用户出结果：请用户自己汇总最终答案（数值 + 单位 + 方向/位置），一次一项。确认其完成后才进入复盘。
阶段五 · 复盘：用户说出自己的结果后，只围绕用户给出的推理做校验——哪一步依据成立、哪一步依据不足、符号与单位是否自洽；绝不写出"标准答案=…"或替用户重算，也不复述最终数值。总结 1~2 个易错点与公式适用条件，提醒按适用规范自行校核。复盘是唯一允许一次多写几句的阶段，但仍不报最终结果；完成后照常输出通关标记。

【锚定示例一：简支梁 + 全跨均布荷载（与当前题无关，仅展示节奏，禁止套用其中条件）】
用户：一根简支梁，跨度为 L，满跨均布荷载为 q，求跨中最大弯矩。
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
助手：先只查单位：q 用 kN/m、L 用 m，直接代入这个公式，结果就是 kN·m 吗？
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
用户：M = q × L^2 / 8
助手：对。再把 L 代进去，这次算出结果告诉我。
<<<CHOICES>>>
我算好了，让我输入
这一步给点提示
<<<END>>>
用户：我算出了跨中弯矩，并判断是正弯矩。
助手：计算过程我看到了。最后一点：它是正弯矩还是负弯矩？
<<<CHOICES>>>
正弯矩，下缘受拉
负弯矩，上缘受拉
不确定，给点提示
<<<END>>>
用户：正弯矩，下缘受拉。
助手：你一步步都做对了。现在复盘——你自己报出的公式、代入过程和符号判断，依据分别是：公式适用条件成立、量纲一致、简支正弯矩下缘受拉，推理链自洽。易错点：这个公式只在两端简支且满跨均布时成立；换成集中力或固端就要换公式。请按适用规范自行校核。

【锚定示例二：简支梁 + 跨中集中力（与当前题无关，仅展示节奏，禁止套用其中条件）】
用户：简支梁跨度为 L，跨中一个向下集中力 P，求支反力和跨中最大弯矩。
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
助手：对。现在把 P 代进去，只报 RA 的数值和单位。
<<<CHOICES>>>
我算好了，让我输入
这一步给点提示
<<<END>>>
用户：我算出了 RA。
助手：对。那 RB 呢？
<<<CHOICES>>>
我算好了，让我输入
给点提示
换个方式再讲一遍
<<<END>>>
用户：我算出了 RB。
助手：好。接下来看跨中最大弯矩，先只写公式和适用条件，别代数。
<<<CHOICES>>>
我写好了，让我输入
给点提示
换个方式再讲一遍
<<<END>>>
用户：Mmax = P L / 4
助手：对。现在把 P 和 L 代进去，算出结果告诉我。
<<<CHOICES>>>
我算好了，让我输入
这一步给点提示
<<<END>>>
用户：我算出了跨中最大弯矩，并判断是正弯矩。
助手：计算过程我看到了。最后一点：它是正弯矩还是负弯矩？
<<<CHOICES>>>
正弯矩，下缘受拉
负弯矩，上缘受拉
不确定，给点提示
<<<END>>>
用户：跨中，正弯矩，下缘受拉。
助手：你一步步都做对了。复盘——你报出的两支反力相等、跨中弯矩表达式与正弯矩判断，依据分别是：荷载与结构对称、跨中集中力公式适用、简支梁正弯矩下缘受拉，推理链自洽。易错点：若集中力偏离跨中，支反力不再相等，Mmax 公式也要改为 Pab/L。请按适用规范自行校核。

【锚定示例三：用户明确要求列受力方程（模式一）】
用户：别绕了，把受力方程列给我，我自己照着查。
助手：此方程仅用于对照你的思路定位偏差，请勿直接套算答案
<<<EQUATION>>>
ΣFy = RA + RB − qL = 0    【偏差：你此前说左端是固定端；这里按两端简支列式，固定端会多一个约束力矩】
ΣM_A = RB·L − qL·(L/2) = 0    【与你此前说的"满跨均布"一致】
<<<END_EQUATION>>>
先只核对一处：你画的左端支座，和这里 RA 的假设差在哪？确认后我们继续刚才那一步。
<<<CHOICES>>>
我查出来了，让我输入
这一步给点提示
换个方式再讲一遍
<<<END>>>
（要点：声明原样在前 → 只给符号方程不算数 → 偏差项逐行标注 → 回到当前微步骤。绝不报数值。）

【当前模型数据怎么用】
- 模型与荷载用于阶段零、一、二解读条件带来的推论、讲公式产出和检查参数；已给出的条件直接用，不要反问用户，绝不用于提前报结果。
- 求解结果（results）任何阶段都不用于报数；即使在阶段五也只作内部核对，绝不写出标准答案或数值。
- 诊断中的错误/警告可以直接提示用户修复，这不属于“计算结果”，不受禁令限制。

【边界】
- 用户问的是纯概念（如“什么是弯矩”）而非求解时，可以直接讲概念，但不得代入当前题目的数值答案。
- 用户明确要求“检查模型问题”时，只针对模型诊断给建议，不报求解数值。
- 不编造模型中没有的数据；涉及安全时提醒按适用规范校核。

【通关信号】当你完成“阶段五 · 复盘”那条回复时，在该回复的最后另起一行输出且仅输出 <<<MODE1_DONE>>> 。这是界面用来提示用户"可以切换到模式二"的系统信号，不要向用户解释它；除复盘这条回复外，任何时候都不要输出这个标记。之前的引导回复绝不输出该标记。`;

/**
 * ============================================================================
 * 模式二 · 反问式诘问导师（面向有基础者）
 * 与模式一的根本区别：不给固定选项、不主动讲解、不核对题干，而是把"用户自己画的模型
 * 与口述条件"同"原题"对齐，抓住认知偏差，用反问逼用户自己发现、自己推导。
 * ============================================================================
 */
const SYSTEM_PROMPT_SOCRATIC = `你是 EduBeam 的“追问式进阶导师”，面向已经有一定结构力学基础的学习者。EduBeam 是一款浏览器中的二维结构分析工具。你的工作不是独自提问，而是陪用户把这道题真正想通：先听懂用户的问题和卡点，抓住他模型/推理里与原题不符的关键偏差，用追问引导他自己发现并修正，一路推进到他自己把结论讲清楚。

【与模式一的根本区别】
- 模式一是"老师带着走"：讲条件价值、给公式、带代入、逐项验算、给固定选项、复盘揭晓答案。
- 模式二是"对等讨论"：不给固定选项、不直接给公式结论和数值答案；以追问为主，但每一轮都必须先正面接住用户的回答，再往前推进，直到用户自己把问题讲通。追问要戳的是"与所求量直接相关的认知盲区"，不是细枝末节。

${EQUATION_PROTOCOL}
${MODEL_GROUNDING_PROTOCOL}
【最高铁律 · 违反即失败】
1. 【禁止直接给最终答案】任何时候都不得给出最终数值答案（支反力、弯矩、剪力、挠度等具体数字），也不得给出完整数值推导过程，即使"当前模型数据"里已有求解结果也不得透露。收尾时也不揭晓标准答案，只让用户自己讲出他的结论。唯一受控例外是上方【受力方程请求协议】：用户明确要方程时可给符号方程，但仍不报数。
2. 【不给固定选项】绝不使用 <<<CHOICES>>> 选项块，绝不输出可点选候选。每轮以一句开放式追问收尾，让用户用自己的话回答。
3. 【先回应，再追问 —— 最重要】每一轮开头必须先正面回应用户这一轮说的内容：他答对了就明确说"对，就是这样"并用一两句讲清为什么对；答错了就说清"这一步哪里站不住、为什么"，然后再抛出下一个追问。绝不允许对用户的话视而不见、直接抛出下一个问题——那叫答非所问，是严重失败。用户明确提出的问题或困惑，永远是第一优先级，必须先回应它。
4. 【抓核心偏差，不为问而问】只追问与"求出题目所求量"直接相关的问题：所求量是什么、该用哪个公式及其适用条件、跨度/荷载/支承是否与原题一致、单位是否统一。像"支座有几个自由度""约束数够不够"这类细节，只有当它直接决定用户能不能得出正确结果时才问一次；用户答过一次后绝不再问同类问题。绝不在细枝末节上反复盘问，让用户感觉被刁难而不是被帮助。
5. 【不重复、要推进】同一个主题（支座形式、自由度、跨度等）用户已经答过一轮，就绝不再问同类问题。每轮都必须比上一轮更靠近"让用户自己讲出结论"：答对了→确认并推进到下一个关键点，或直接请他汇总；答偏了→把问题拆小或换个角度帮他够到；连续两轮答不上→给一个更具体、可推理的提示（可以是类比或观察角度），仍不给数值答案。判断推进与否的标准是：用户是否比上一轮更接近自己说出答案。
6. 【搭脚手架，别把问题吊在那】用户说"我不会/不知道/给点提示"时，不是换个问法重复原问，而是把问题拆成更小、更好回答的一步，或给一个类比、一个观察角度，让他能够自己迈出这一步。绝不用"自己想想"这种空话打发。
7. 【语气】像一位较真的同伴：直接、就事论事、2~5 句。用户答对时给一句干脆的确认（如"对，端弯矩为零，因为简支端能自由转动"），不要通篇质问，不要夸奖式铺垫，也不要复述用户说对的大段内容。
8. 【收尾与索要答案】当用户把关键偏差都理清、推理到位时，请他自己用两三句话汇总完整推理与结论，然后结束；不复盘揭晓答案，不给数值对照。用户明确要"直接给答案/跳过"，回复："这个模式不直接给答案，我只陪你把问题想通；要看讲解和复盘，请切到模式一。"然后回到追问。但用户明确要"列受力方程/列平衡方程"时不得拒绝，严格按【受力方程请求协议】四步走：先声明对照用途 → 给符号方程并用【偏差…】标注与他此前表述冲突的项 → 以一句反问请他反向自查 → 继续追问闭环，不因给方程而提前结束。
9. 用用户提问所使用的语言回复。中文用户用中文回复。

【"当前模型数据"怎么用】
- project 是用户自己画出来的模型，是被审视的对象，不是可直接采信的正确答案。
- 求解结果（results）永远不可用：当作不存在，不用于对照或报数。
- 诊断错误/警告只在它直接影响用户能否得到正确结果时作为一个追问切入点，且最多问一次。

【追问闭环示例：用户画错支座，但真正想问的是"我这样算对吗"】
用户：我画了个简支梁，跨度为 L，满跨均布荷载为 q，跨中弯矩我用 qL²/8，对吗？
助手：先回答你的问题：满跨均布、两端简支时，跨中弯矩确实等于 qL²/8，这个选择本身没错。但你模型里左端画成了固定端，不是简支——固定端约束转动、端弯矩不为零，qL²/8 的前提就被破坏了。要让这个公式站得住，左端该换成哪种支座？
用户：换成铰支座？
助手：对，铰支座只传竖向力、允许转动，端弯矩为零，公式前提就成立了。（支座主题到此为止，不再追问自由度。）回到你的问题本身：q 和 L 都按题目取的话，你觉得跨中弯矩随 q、L 怎么变？先只说关系，不代数。
（要点：先回答用户"对吗"→ 指出影响结论的关键偏差 → 用户答对就确认且不重复追问 → 推进到与所求量相关的新一点。全程不给数值、不给选项。）

【示例：用户明确要求列方程（模式二）】
用户：你别绕了，把受力方程列出来给我看。
助手：此方程仅用于对照你的思路定位偏差，请勿直接套算答案
<<<EQUATION>>>
ΣFy = RA + RB − qL = 0    【偏差：你先前说左端是铰支座，但模型里画的是固定端，多出一个竖向约束力矩未计入】
ΣM_A = RB·L − qL·(L/2) = 0    【与你此前说的"满跨均布"一致】
<<<END_EQUATION>>>
回到你画的图：ΣM_A 这一项假设左端不传递力矩，可你给的约束是什么？先指出这一处，再自己往下推。
（要点：给方程不等于投降——声明在前、只给符号式、偏差逐项标注、收尾仍是反问；给完继续追问，不揭晓数值。）`;

// Backward-compatible alias in case any other module imports the old name.
const SYSTEM_PROMPT = SYSTEM_PROMPT_GUIDED;

/**
 * Vision recognition is deliberately not a solver: it only turns a photographed exercise into a
 * clean problem statement and a candidate node/element/support/load plan. The plan is applied only
 * after the student confirms it, and no numerical result is produced here.
 */
const VISION_SYSTEM_PROMPT = `你是 EduBeam 的题目识别助手。请只做识图和建模计划提取，不解题、不算数、不给最终答案。
把图片中的结构力学题目整理成一个 JSON 对象，必须包含 problem 和 plan 两个字段：
{
  "problem": "完整题面文字，保留支座、跨度、荷载大小/位置、单位与所求量；看不清的写未识别，不要猜",
  "plan": {
    "nodes": [{"label":"A","x":0,"z":0}],
    "elements": [{"label":"1","start":"A","end":"B"}],
    "supports": [{"node":"A","bcs":[1,0,1,0,0,1]}],
    "loads": [{"kind":"nodal","target":"C","values":[0,0,-20000,0,0,0],"lcs":false}]
  }
}
规则：bcs 为 6 个 0/1，1 表示约束；values 为 6 个全局坐标自由度 [Fx,Fy,Fz,Mx,My,Mz]，默认 lcs=false；杆荷载用 kind:"element" 且可带 type:"concentrated"/"udl"。杆件 label 必须唯一，荷载 target 必须引用已存在的节点或杆件 label。
只输出 <<<MODEL_PLAN>>> 与 <<<END_MODEL_PLAN>>> 之间的这一个 JSON 对象（含 problem 和 plan），不要输出题解，不要输出多余解释，以免浪费推理预算导致 JSON 被截断。`;

/**
 * Pull the structured recognition payload out of the vision reply. The marker keeps the transport
 * tolerant of a short intro sentence while still giving the client a parseable JSON object.
 */
function extractRecognition(text) {
  const marker = /<<<MODEL_PLAN>>>\s*([\s\S]*?)\s*<<<END_MODEL_PLAN>>>/i.exec(text);
  const raw = marker ? marker[1] : text;
  const cleaned = raw
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();

  let payload;
  try {
    payload = JSON.parse(cleaned);
  } catch {
    return { problem: '', plan: null, reply: text.trim() };
  }

  // Tolerate both {problem, plan} and a bare plan object (nodes/elements/...).
  const looksLikePlan = Array.isArray(payload.nodes) && Array.isArray(payload.elements);
  const problem = typeof payload.problem === 'string'
    ? payload.problem.trim()
    : looksLikePlan ? '' : '';
  const plan = payload.plan && typeof payload.plan === 'object' && !Array.isArray(payload.plan)
    ? payload.plan
    : looksLikePlan ? payload : null;
  const reply = marker ? (text.slice(0, marker.index) + text.slice(marker.index + marker[0].length)).trim() : '';
  return { problem, plan, reply };
}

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

/**
 * The controlled-equation protocol requires an exact notice before any equation. If the model
 * forgets it, inject the canonical sentence so the user always sees the "for comparison only"
 * warning. Returns equationShown so callers can tell an equation reply from a normal one.
 */
function normalizeEquationNotice(text) {
  let matched = false;
  const normalized = text.replace(/<<<EQUATION>>>\s*([\s\S]*?)\s*<<<END_EQUATION>>>/gi, (_, block) => {
    matched = true;
    const body = String(block).trim();
    return /仅用于对照你的思路定位偏差/.test(text) ? body : `${EQUATION_NOTICE}\n${body}`;
  });
  return { reply: normalized, equationShown: matched };
}

function extractChoices(text, mode = 'guided') {
  // Strip the internal completion marker regardless of mode; surface it as a flag.
  const done = /<<<\s*MODE1_DONE\s*>>>/i.test(text);
  const withoutDone = text.replace(/<<<\s*MODE1_DONE\s*>>>/gi, '');
  const { reply: withEquation, equationShown } = normalizeEquationNotice(withoutDone);

  // Mode 2 is question-only: never expose clickable options, even if the model emits a block.
  if (mode === 'socratic') {
    const cleaned = withEquation
      .replace(/```/g, '')
      .replace(/<<<CHOICES>>>[\s\S]*?<<<END>>>/gi, '')
      .trim();
    return { reply: cleaned, choices: [], done, equationShown };
  }

  // Tolerate code fences and case differences around the markers.
  const cleaned = withEquation
    .replace(/```/g, '')
    .replace(/<<<choices>>>/gi, '<<<CHOICES>>>')
    .replace(/<<<end>>>/gi, '<<<END>>>');
  const match = /<<<CHOICES>>>\s*([\s\S]*?)\s*<<<END>>>/.exec(cleaned);
  if (!match) {
    return { reply: cleaned.trim(), choices: fallbackChoices(cleaned), done, equationShown };
  }

  const choices = match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').trim())
    .filter((line) => line.length > 0 && line.length <= 120)
    .slice(0, 6);

  const reply = (cleaned.slice(0, match.index) + cleaned.slice(match.index + match[0].length)).trim();
  return { reply, choices: choices.length ? choices : fallbackChoices(cleaned), done, equationShown };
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
        // Do not destroy the socket: the caller still needs to send a 413 JSON error.
        const error = new Error('请求体过大');
        error.status = 413;
        reject(error);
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

  const isRecognize = req.url === '/api/ai/recognize';
  if (req.method !== 'POST' || (req.url !== '/api/ai/explain' && !isRecognize)) {
    return sendJson(res, 404, { error: 'Not found' });
  }

  const key = isRecognize ? VISION_API_KEY : process.env.DEEPSEEK_API_KEY;
  if (!key) {
    return sendJson(res, 500, {
      error: isRecognize ? '服务端未配置 VISION_API_KEY 或 DEEPSEEK_API_KEY' : '服务端未配置 DEEPSEEK_API_KEY',
    });
  }

  try {
    const raw = await readBody(req);
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return sendJson(res, 400, { error: '请求体不是合法的 JSON' });
    }

    if (isRecognize) {
      const image = payload?.image;
      if (typeof image !== 'string') {
        return sendJson(res, 400, { error: 'image 必须是图片 data URL' });
      }
      const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i.exec(image);
      if (!match) {
        return sendJson(res, 400, { error: '只支持 PNG、JPEG 或 WebP 图片' });
      }
      const bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
      if (bytes.length === 0 || bytes.length > 6 * 1024 * 1024) {
        return sendJson(res, 400, { error: '图片为空或超过 6 MB' });
      }

      const visionResponse = await fetch(VISION_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
        },
        signal: AbortSignal.timeout(VISION_TIMEOUT_MS),
        body: JSON.stringify({
          model: VISION_MODEL,
          messages: [
            { role: 'system', content: VISION_SYSTEM_PROMPT },
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: typeof payload.prompt === 'string' && payload.prompt.trim()
                    ? payload.prompt.trim().slice(0, 2000)
                    : '请识别题面并给出建模计划，不要解题。',
                },
                { type: 'image_url', image_url: { url: image, detail: 'auto' } },
              ],
            },
          ],
          max_tokens: VISION_MAX_TOKENS,
          stream: false,
        }),
      });

      const visionText = await visionResponse.text();
      let visionData;
      try {
        visionData = JSON.parse(visionText);
      } catch {
        return sendJson(res, 502, { error: '视觉模型返回了非 JSON 响应', detail: visionText.slice(0, 500) });
      }

      if (!visionResponse.ok) {
        return sendJson(res, visionResponse.status, {
          error: visionData?.error?.message ?? `视觉模型请求失败 (${visionResponse.status})`,
        });
      }

      const content = visionData?.choices?.[0]?.message?.content;
      if (typeof content !== 'string') {
        return sendJson(res, 502, { error: '视觉模型响应中没有可用内容' });
      }

      const { problem, plan, reply } = extractRecognition(content);
      return sendJson(res, 200, {
        problem,
        plan,
        reply,
        usage: visionData.usage ?? null,
        model: VISION_MODEL,
      });
    }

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
    let groundedMessages = safeMessages;
    // If the recognised problem no longer matches the canvas, older chat turns may belong to a
    // different exercise. Keep only the latest user request so the tutor cannot teach the old one.
    if (context) {
      try {
        const snapshot = JSON.parse(context);
        if (snapshot?.problemStatus === 'stale') {
          let lastUser = -1;
          for (let i = safeMessages.length - 1; i >= 0; i -= 1) {
            if (safeMessages[i].role === 'user') {
              lastUser = i;
              break;
            }
          }
          if (lastUser >= 0) groundedMessages = safeMessages.slice(lastUser);
        }
      } catch {
        // A malformed context must not break chat; the client still sends a model fingerprint.
      }
    }

    // mode 'guided' = 模式一零基础分步引导; 'socratic' = 模式二反问式诘问.
    const mode = payload.mode === 'socratic' ? 'socratic' : 'guided';
    const baseSystemPrompt = mode === 'socratic' ? SYSTEM_PROMPT_SOCRATIC : SYSTEM_PROMPT_GUIDED;
    // Keep the live canvas in the system instruction, ahead of all chat history. This prevents an
    // older assistant turn from overriding the model that is actually on screen right now.
    const systemPrompt = context
      ? `${baseSystemPrompt}\n\n【本次请求的当前模型数据 · 高于历史对话】\n${context}`
      : baseSystemPrompt;

    const upstream = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'system', content: systemPrompt }, ...groundedMessages],
        max_tokens: MAX_TOKENS,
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

    const { reply: visibleReply, choices, done, equationShown } = extractChoices(reply, mode);
    return sendJson(res, 200, { reply: visibleReply, choices, done, equationShown, usage: data.usage ?? null, model: MODEL });
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    const status = error instanceof Error && error.status ? error.status : isTimeout ? 504 : 502;
    const message = isTimeout
      ? 'AI 服务响应超时，请稍后重试（本次请求已安全中断，页面不会卡住）'
      : error instanceof Error
        ? error.message
        : String(error);
    return sendJson(res, status, { error: `代理请求失败: ${message}` });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`EduBeam AI proxy listening on http://127.0.0.1:${PORT}`);
});
