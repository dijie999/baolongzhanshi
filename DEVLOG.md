# 开发记录 / Development Log

本文件记录 EduBeam AI 辅导版（仓库 `dijie999/baolongzhanshi`）的开发过程。
两位开发者各自通过 WorkBuddy 修改代码，最后汇总，因此保留此日志用于追溯：
谁在什么时间、因为什么需求、改了什么、涉及哪些文件、对应哪次提交。

## 规则（务必遵守）

1. **只追加，不改写**：新记录加到文件末尾，不要修改或删除已有条目。
2. **每次改动都记**：只要通过 WorkBuddy 改了代码，就追加一条记录，哪怕改动很小。
3. **一条记录 3–6 行**，用开发者使用的语言（中文或英文）书写。
4. **提交后再补 hash**：先写记录、提交代码，再把提交号填回记录的「提交」字段；来不及就写 `待补`。
5. **不写 AI 署名**：git 提交信息遵守 `AGENTS.md`，不加 `Co-Authored-By` 之类尾注；本文件才是过程记录。

## 记录模板

```
### YYYY-MM-DD HH:MM · <开发者姓名>
- 需求：<用户/自己提出的需求，一句话>
- 改动：<做了什么，一句话>
- 文件：<涉及的主要文件或目录>
- 提交：<git 提交号，如 76ef4c7；未提交写「待补」>
```

---

## 记录

### 2026-12-17 13:20 · 彭孝全
- 需求：建立两人用 WorkBuddy 协作开发的仓库，并让全过程可追溯
- 改动：把本地 EduBeam AI 辅导版推送到 GitHub（dijie999/baolongzhanshi），新增本开发记录，并在 AGENTS.md 中加入自动记录规则
- 文件：全项目（355 个文件）、DEVLOG.md、AGENTS.md
- 提交：76ef4c7（初始推送），本次记录规则提交见下一条之后补记

### 2026-12-17 15:30 · 彭孝全
- 需求：在 EduBeam 网页里加一款"黄金矿工"小游戏，作为独立模块，不改动结构分析功能
- 改动：用 Canvas 实现经典黄金矿工（摆动钩子、抓取金块/钻石/石头、重量影响收回速度、倒计时、目标分数、过关与重玩）；顶栏加镐子图标入口，主区域在画布与游戏间切换，右侧 AI 面板保留；经浏览器实测可正常渲染与交互
- 文件：src/components/GoldMinerGame.vue（新增）、src/store/app.ts、src/App.vue
- 提交：6c20c6c

### 2026-12-17 21:00 · 彭孝全
- 需求：修复黄金矿工中钻石与石头（及其他物体）生成时重叠的问题
- 改动：原逻辑故意把"遮挡石头"放在钻石上方且碰撞检测排除钻石（o.type !== 'diamond'），纵向偏移 30~40px 小于两者半径和 41px，必然重叠。重写 generateObjects：新增统一 canPlace() 校验，任何两物体边缘至少留 6px；钻石上方石头改为 dy = 双半径+间距+6（边缘留约12px），贴近但不压住钻石；奖励物与散落石头全部走同一校验。16000 局压力测试重叠 0 次，Edge 实测无报错、画面无重叠
- 文件：src/components/GoldMinerGame.vue
- 提交：576d1c2

### 2026-12-18 14:10 · 彭孝全
- 需求：AI 教学新增双模式切换——模式一面向零基础分步识别显性已知条件、不跳步不抛难问；模式二面向有基础者，基于用户自画模型与口述条件对比原题定位认知偏差，反问式追问倒逼自主推导，全程禁止直接输出答案
- 改动：后端 ai-proxy 拆为 SYSTEM_PROMPT_GUIDED / SYSTEM_PROMPT_SOCRATIC 两套，按 payload.mode 选择；模式一带通关标记 <<<MODE1_DONE>>>，模式二强制无选项；前端 appStore 新增 aiMode（持久化）、AIAssistant 加模式切换器与通关切换入口、切换即清空对话；askAI 传 mode 并支持 done 字段；中英文案补齐。构建通过，提示词/解析 22 项断言 + 浏览器 UI 8 项断言全通过、0 报错
- 文件：server/ai-proxy.mjs、src/store/app.ts、src/services/ai.ts、src/components/AIAssistant.vue、src/locales/cn.json、src/locales/en.json
- 提交：待补

### 2026-12-18 14:25 · 彭孝全
- 需求：模式二反馈"答非所问、只顾反问支座/自由度、用户答了也不推进、不像进阶问法"。修正为有目标收敛的追问闭环。
- 改动：重写 SYSTEM_PROMPT_SOCRATIC——核心改为"先回应、再追问、有终点"：每轮先正面回答用户本轮问题/确认其答案（对就说对并讲清为什么，错就点明站不住的地方），再抛下一个追问；只追问与所求量直接相关的核心偏差，"支座几个自由度/约束数"这类细节仅在直接决定结果时问一次、问过不重复；答对即确认并推进、答不上搭脚手架、连续两轮卡住给可推理提示；加多轮对话示例演示"回答用户→抓关键偏差→确认→推进"。加 SYSTEM_PROMPT 兼容别名。
- 文件：server/ai-proxy.mjs
- 提交：待补

### 2026-12-18 14:35 · 彭孝全
- 需求：针对土木力学题全程禁止主动输出最终计算结果；用户主动明确请求列受力方程时不得拒绝，先提示"此方程仅用于对照你的思路定位偏差，请勿直接套算答案"，再给匹配题目的方程，标注方程中与用户此前自主表述存在认知偏差的对应项，引导反向自查错因；双模式下模式一搭条件识别脚手架、模式二用反问戳认知盲区。
- 改动：新增共享 EQUATION_PROTOCOL 与 EQUATION_NOTICE 常量并注入两套提示词，保证规则不漂移；模式一删除"用户跳过引导就切换直接解答"例外、复盘改为只校验用户推理不揭晓标准数值、示例同步改写并加方程请求示例；模式二为明确要方程开受控例外，按四步给方程后回到追问闭环；后端新增 normalizeEquationNotice()——模型漏写声明时自动补上原文，方程标记 <<<EQUATION>>> 剥离后返回 equationShown 标志。
- 验证：node --check 通过；提示词/解析 23 项断言全通过；真实 DeepSeek 三组多轮实测（模式一索要答案不报数、模式一显式要方程、模式二显式要方程）均含原句声明+符号方程+偏差标注+反向自查且无最终数值；浏览器 UI 实测两模式声明/偏差均显示、模式二 0 选项、0 报错；npm run build 通过。
- 文件：server/ai-proxy.mjs
- 提交：待补

### 2026-12-18 14:50 · 彭孝全
- 需求：画图区加一个"显示数据"选项——默认关闭时画布只显示几何图像（梁/支座/荷载箭头/变形图/内力图曲线），不显示任何数值标注；打开该选项时弹悬浮窗"确认已独立理解推导"，确认后才显示数据。
- 改动：viewer.ts 新增 showData（默认 false，纳入 return/reset/sanitizeStored，Pinia 自动持久化）；SVGViewer.vue 在显示选项区加橙色"显示数据"开关，开启走 onShowDataToggle 弹 Confirmation（取消则受控 ref 复位、保持隐藏，确认才置 true），关闭立即生效；画布 svg 绑定 hide-data 类，用 CSS :deep(text) 隐藏全部数值/标签文本（两套渲染器通吃，几何与坐标轴符号不受影响）；PlotPicture 的悬停读数也加 showData 条件防止绕过；cn/en.json 补侧栏与确认窗文案。
- 验证：JSON 合法、npm run build 通过；Playwright 实测 8 项全过、0 报错——默认隐藏（可见文本 0）、勾选弹确认窗、取消保持隐藏、确认后显示 31 处数值、关闭立即隐藏；截图对比确认几何完整保留、数值正确显隐。
- 文件：src/store/viewer.ts、src/components/SVGViewer.vue、src/components/PlotPicture.vue、src/locales/cn.json、src/locales/en.json
- 提交：待补

### 2026-12-19 00:01 · 彭孝全
- 需求：新增图纸收藏系统，一键收藏当前画布，收藏列表点击对应项即可完整恢复图纸复用。
- 改动：新增版本化 DrawingFavorite 数据结构和 favorites store，使用 serializeModel 保存完整模型（节点、杆件、材料、截面、各类荷载、质量、尺寸线），同时保存单位、数字格式、坐标约定、全部 viewer 图层/样式/分析模式与画布 viewBox；恢复前用临时 solver 校验，再重置并反序列化、重新求解、清空旧撤销历史；localStorage 持久化、跨标签页写入合并、配额不足淘汰最早收藏。新增 Favorites 对话框（预览、保存、恢复、重命名、删除），App 顶栏加一键收藏与收藏列表入口、菜单加入口；SVGPanZoom 新增 get/setViewBox，SVGViewer 转发恢复视角事件；app store 暴露 unitChoice/applyUnitChoice 供完整恢复；22 个 locale 同步收藏文案，并补回此前显示数据/双模式缺失的非中文文案。
- 验证：npm run build 通过；完整 Vitest 94 个文件 815 项测试全通过，lint 0 error（既有格式 warning）；新增收藏测试 5 项、语言测试 87 项通过；Playwright 实测一键收藏、清空后恢复模型逐字一致、viewBox 一致、重命名、删除共 8 项全过、0 运行时错误。修复恢复时尺寸线重复与弹窗 entries 引用问题。
- 文件：src/types/favorite.ts、src/utils/favorites.ts、src/store/favorites.ts、src/components/dialogs/Favorites.vue、src/tests/favorites.test.ts、src/App.vue、src/EventBus.ts、src/components/SVGPanZoom.vue、src/components/SVGViewer.vue、src/store/app.ts、src/locales/*.json
- 提交：待补

### 2026-12-21 22:05 · 彭孝全
- 需求：在软件里补上拍照识题能力，并接入结构化建模计划，同时保持分步引导不直接给答案、22 语言文案一致和 dev 分支协作规范。
- 改动：新增 fileToImageDataUrl（长边 1600、JPEG 0.82 压缩），AI 面板支持拍照、上传、Ctrl+V 粘贴截图和拖拽图片；后端新增 /api/ai/recognize，使用 OpenAI 兼容 image_url 内容块调用 deepseek-flash（V4.1-Flash），支持 VISION_API_KEY / VISION_MODEL / VISION_BASE_URL，max_tokens=4096，密钥仍只存本地 .env；新增 AiModelPlan 与 parseModelPlan / applyModelPlan / describePlan / applyAiPlan，按节点-杆件-支座-荷载校验后经 replaceModel 一次性可撤销建模、强制 lcs=false 全局坐标荷载并触发 FIT_CONTENT；识别题面写入 aiProblem 并注入 aiContext，六阶段与方程协议保持不变。22 个 locale 同步 12 个新文案键；本轮在 dev 分支作业，未推送 main，.env 仍不入库。
- 验证：npm run build 通过；Vitest 95 个文件 819 项测试全通过（新增建模计划 4 项、语言 87 项）；识图端点参数校验返回 400；Playwright 实测四个图片入口/提示均显示、2 个图片 input、0 运行时错误。vue-tsc 全量检查仍有既有历史类型告警，但新增文件无类型错误。
- 文件：server/ai-proxy.mjs、.env.example、src/services/ai.ts、src/utils/imageInput.ts、src/utils/aiModelPlan.ts、src/utils/aiContext.ts、src/components/AIAssistant.vue、src/store/app.ts、src/store/recentStructures.ts、src/tests/aiModelPlan.test.ts、src/locales/*.json、DEVLOG.md
- 提交：待补

### 2026-12-21 22:14 · 彭孝全
- 需求：修复用户上传题目图片后 AI 报"未识别到可用的题面或建模计划"的问题。
- 根因：识图用的 deepseek-flash 是推理模型，thinking token 计入 completion_tokens；原 max_tokens=4096 经常被推理全部吃满（实测 reasoning_tokens=4096），真正的 JSON 计划尚未输出就被截断，导致 problem/plan 为空。连续 3 次复现 2 次失败，属概率性 bug，与图片内容无关。另发现识图提示词的 JSON 示例是裸 plan（nodes/elements…），而解析器 extractRecognition 期望 {problem, plan} 包装，格式不一致会诱导模型输出错结构。
- 改动：识图端点改用独立可配置预算 VISION_MAX_TOKENS（默认 8192，普通对话仍保持 4096）；.env.example 补 VISION_MAX_TOKENS 说明；VISION_SYSTEM_PROMPT 的示例改为含 problem 与 plan 的包装结构，并说明杆件 label 唯一、荷载 target 必须引用已存在 label、不要多余解释以免浪费推理预算；extractRecognition 兼容裸 plan（检测到 nodes+elements 时直接当 plan）；前端 AIAssistant 识别失败时自动重试一次并以 plan 为主判定，重试期间显示"正在识别题面"文案；22 个 locale 同步 recognizing 文案。
- 验证：连续 5 次真实识图从修复前 1/3 成功率提升到 5/5 全成功（其中一次 reasoning_tokens=4315，旧预算下必然截断）；浏览器实测 recognize 200→explain 200→显示"已识别题面"与"应用建模计划"按钮、0 运行时错误；npm run build 通过；完整 Vitest 95 个文件 819 项测试全通过。
- 文件：server/ai-proxy.mjs、.env.example、src/components/AIAssistant.vue、src/locales/*.json、DEVLOG.md
- 提交：待补

### 2026-12-21 22:20 · 彭孝全
- 需求：把软件网页版发给朋友测试。
- 改动：通过 sites 发布工具以 dev 分支最新代码重新发布，startCmd 用 npm run build && npm start（host.mjs 单端口托管 dist 并把 /api/* 反代到本地 AI 代理，监听 PORT 绑定 0.0.0.0）；覆盖原分享链接，内容从旧版更新为含双模式、显示数据开关、图纸收藏、拍照识图和结构化建模计划的最新版。
- 验证：发布返回 verified=true，公网链接 GET 返回 200；此前本地 build 与 819 项测试均通过，识图连续 5 次全成功、浏览器实测通过。
- 分享链接：https://edubeam-ai-tutor.app.workbuddy.host/?sharecode=VIF4G63U25
- 提交：待补


### 2026-12-21 22:53 · 彭孝全
- 需求：修复“上传题目图片后 AI 不把题画到画布上”——识别成功后只是把建模计划存起来等用户手动点“应用建模计划”，默认模式一还直接进入引导对话，按钮易被忽略，用户以为没有画出来。
- 根因：AIAssistant.handleImageFile 识别成功后仅设置 pendingPlan，没有调用 applyAiPlan；端到端实测确认识别端点正常（HTTP 200、plan 完整），点击按钮后画布确实会更新，问题只在“需要手动一步”。
- 改动：识别成功且 parseModelPlan 通过后，在 handleImageFile 中直接 applyAiPlan(parsed) 自动把结构画到画布；pendingPlan 仍保留（供撤销后重新应用、计划卡片继续可见）；对话区追加“建模计划已应用”提示。复用现有 22 语言 planApplied 文案，无需新增翻译。
- 验证：npm run build 通过；Edge 实测默认模式一下上传简支梁题图后画布自动由 4 节点/3 单元变为 3 节点/2 单元/1 荷载，“建模计划已应用”提示出现，引导对话正常保留、0 运行时错误。
- 文件：src/components/AIAssistant.vue
- 提交：待补


### 2026-12-21 23:05 · 彭孝全
- 需求：修复“上传图片后画布上有模型但求解不出结果/提示结构可自由运动”，用户猜测是题目没定义材料截面。
- 根因：与材料截面无关。材料截面在 planToProject 里本就有默认 AI-MAT/AI-CS。真正的 bug 是支座约束 bcs：①视觉模型把约束只写在 supports 里、nodes 里没有 bcs，而 planToProject 只用 node.bcs，导致约束全丢；②即便有 bcs，视觉模型给的是 6 个 0/1 标志 [Fx,Fy,Fz,Mx,My,Mz]，而 createNode 要的是 DofID 集合，直接传入 new Set([1,1,1,1,0,1])={0,1} 只约束了平面外的 Dx/Dy，平面内 Dz/Ry 全无约束 → 刚体机构、求解失败。
- 改动：src/utils/aiModelPlan.ts 新增 flagsToDofIds()——6 标志按索引 0→Dx、2→Dz、4→Ry 映射为平面 DofID 数组（已是 DofID 数组则原样保留）；planToProject 先把 supports 的 bcs 合并回对应 node，再经 flagsToDofIds 转换。新增 src/tests/aiModelPlanSolve.test.ts 两项回归测试（支座约束映射 + 求解成功、竖向荷载落在 Dz）。
- 验证：npm run build 通过；vitest 全量 96 文件 821 项通过（新增 2 项）；Edge 实测上传无材料截面简支梁图，画布 3 节点/2 单元/1 荷载、刚体运动诊断消失、求解成功、0 运行时错误。
- 文件：src/utils/aiModelPlan.ts、src/tests/aiModelPlanSolve.test.ts
- 提交：待补


### 2026-12-22 19:10 · 彭孝全
- 需求：修复“上传题目图片应用到画布后显示不上，突然提示材料缺少和截面缺少”。用户提供了带双悬臂的静定梁题图（C端30kN、A铰支座、B滚支座、D端40kN、E-B段20kN/m均布荷载）实测。
- 根因：与材料截面本身无关。视觉模型给单元荷载的 values 是 6 个全局 DOF 分量 [Fx,Fy,Fz,Mx,My,Mz]=[0,0,-20000,0,0,0]，但 UDL/梯形荷载在求解器与序列化层要求 2 元素 [fx,fz]。6 元素使 parseSerializedModel 校验失败（m.el 要求 isNumberArray(r[1],2)）→ deserializeModel 返回 false → replaceModel 里 undo 快照恢复退化成空模型（console 报 “Could not restore project snapshot”）→ 画布材料/截面库为空，弹出“尚未定义材料/截面”警告。之前测的简支梁只有节点荷载，没触发该路径。
- 改动：src/utils/aiModelPlan.ts 新增 elementLoadValues()，把单元荷载 6 元素压成 2 元素 [全局X(index0), 全局Z(index2)]；planToProject 的 elementLoads 对 values/startValues/endValues 统一应用。src/tests/aiModelPlanSolve.test.ts 新增 1 项回归测试（模型不被清空、求解成功、UDL values=[0,-20000]、手算 RA=35kN/RB=75kN 与求解器一致）。
- 验证：npm run build 通过；vitest 全量 96 文件 822 项通过（新增 1 项）；Edge 实测上传该悬臂梁题图，建模计划已应用、材料/截面警告与刚体运动诊断均消失、0 运行时错误；专业校核求解器支反力 A=35000N、B=75000N 与手算完全一致。
- 文件：src/utils/aiModelPlan.ts、src/tests/aiModelPlanSolve.test.ts
- 提交：待补


### 2026-12-22 19:20 · 彭孝全
- 需求：修复识图应用到画布后“力的方向与题目图相反”。用户题图所有力向下（C端30kN、D端40kN、E-B段20kN/m均布），但画布上力箭头朝上、支反力朝下。
- 根因：符号约定冲突。识图 AI 按教科书 y-up 约定输出（向上为正、向下为负，如 Fz=-30000 表示向下30kN），但求解器与 SVG 统一用 z-down（见 utils/axisConvention.ts：x 向右、z 向下为正，SVG 同向）。planToProject 把 AI 的 6 分量原样透传，负值在 z-down 下被当成向上，力方向与支反力全反。之前手算 RS=35/RB=75 只核对了大小没核对方向，才误判“吻合”（线性静定结构反力大小不随荷载整体反向而变）。
- 改动：src/utils/aiModelPlan.ts 新增 flipToSolverAxes()（竖向力 Fz=index2、平面外弯矩 My=index4 取反），节点荷载经此转换；elementLoadValues() 在压成 [fx,fz] 后把 fz 取反；节点 z 坐标也取反（y-up→z-down）。bcs 标志与水平分量不变。
- 验证：vitest 回归 3 项通过（节点荷载 Fz=-20000→+20000、UDL fz=-20000→+20000、支反力 A=-35000/B=-75000 即 z-down 下向上）；npm run build 通过；vitest 全量 96 文件 822 项通过；浏览器实测用户题图，store 中 axisConvention=z-down、C=+30000/D=+40000/UDL=+20000 全部向下为正，截图确认支反力向上、力向下、0 运行时错误。
- 文件：src/utils/aiModelPlan.ts、src/tests/aiModelPlanSolve.test.ts
- 提交：待补


### 2026-12-22 19:40 · 彭孝全
- 需求：修复“上传图片后 AI 没教我怎么做、选择题选项没给我”。
- 排查：端到端实测确认功能链路本身是通的（识图 200 → 自动应用模型 → 引导对话 200 → 4 个选项按钮正常渲染，引导内容正确）。用户遇到的是健壮性问题：①识图用 deepseek-flash 推理模型，耗时 20-40s 且偶发超时/token 截断，期间只有一个笼统的“正在准备下一步引导”spinner，用户以为卡住；②识图失败（parsed=null）时代码直接跳过引导对话，用户只看到“未识别到”，完全没有教学和选项。
- 改动：src/components/AIAssistant.vue 新增 stage 状态（recognizing/guiding），spinner 分阶段显示“正在识别题面”/“正在准备下一步引导”；识别阶段设 recognizing、send 引导时设 guiding；把自动引导触发条件从 parsed && guided 放宽为 (result.problem) && guided——即便建模计划解析失败，只要题面文字识别出来就发引导对话，保证用户能看到教学和选项。复用现有 22 语言文案 recognizing/thinking，无需新增翻译。
- 验证：npm run build 通过；vitest 全量 96 文件 822 项通过；Edge 实测上传题图，200 recognize + 200 explain、选项 3 个正常渲染、已识别题面/建模计划已应用均出现、0 运行时错误。
- 文件：src/components/AIAssistant.vue
- 提交：待补


### 2026-12-22 20:28 · 彭孝全
- 需求：把最新版软件上传到 GitHub，并发布一个任何人都能打开、每次都能打开且不出现无响应的公网网站。
- 排查：公网发布走 sites 工具，startCmd 用 npm run build && npm start（host.mjs 单端口托管 dist，并把 /api/* 反代到本地 AI 代理）。静态页面与 AI 代理解耦，即使 AI 慢或失败，页面本身仍能秒开。但 AI 代理对 DeepSeek 的两处 fetch 没有超时，上游卡住时浏览器会一直转圈，正是"无响应"的来源。
- 改动：server/ai-proxy.mjs 给识图与对话两处 fetch 增加 AbortSignal.timeout（AI_CHAT_TIMEOUT_MS=90s / AI_VISION_TIMEOUT_MS=120s，可通过环境变量配置）；catch 中对超时返回 504 + 中文明确提示"本次请求已安全中断，页面不会卡住"。.env.example 补充两个超时参数说明。
- 验证：node --check server/ai-proxy.mjs 通过；npm run build 通过；静态资源与 AI 代理分离架构保证页面始终可打开。
- 文件：server/ai-proxy.mjs、.env.example
- 提交：fc60569


### 2026-12-22 21:42 · 彭孝全
- 需求：AI 回答增加一个固定选项"我已明白这一步，请开始下一步"，点击后进入下一步的计算教学。
- 思路：选择题由服务端 <<<CHOICES>>> 生成、点击即把选项文本作为用户消息发送。为保证该推进选项每次必现且与 AI 语义选项解耦，采用前端固定追加按钮（不依赖模型是否产出），点击 send(t('aiAssistant.nextStep'))；服务端提示词加"4a 用户确认推进信号"规则识别该句并推进六阶段下一微步骤的具体计算教学（代入/验算），仍禁报最终数值。
- 改动：AIAssistant.vue 选项块条件放宽为 choices?.length || !done，追加 .ai-next-step 固定按钮（tonal + 对勾图标）；ai-proxy.mjs SYSTEM_PROMPT_GUIDED 铁律 4a 识别中英等价推进信号；22 语言 locales 新增 aiAssistant.nextStep（中文精确为"我已明白这一步，请开始下一步"）。
- 验证：node --check server/ai-proxy.mjs 通过；npm run test:run 96 文件 822 项全通过；npm run build 通过；22 语言 JSON 校验通过；真实 AI 对话实测：发"我已明白这一步，请开始下一步"后 AI 回"好，这一步过了。接着看第二个条件…"推进到下一微步骤、未报最终数值、仍带选项块。
- 文件：src/components/AIAssistant.vue、server/ai-proxy.mjs、src/locales/*.json
- 提交：923c4aa


### 2026-12-30 13:36 · 彭孝全
- 需求：修复 AI 教学“题不对版”——用户当前画布已经换了结构，AI 仍按上一道题的条件讲解。
- 根因：上传新图时旧对话未清空；识图题面 aiProblem 长期持久化，用户重新画图后仍作为当前题面注入；服务端把当前模型放在历史消息之前，旧助手回复可能覆盖当前画布；提示词中的数值锚定示例也可能被模型套用。
- 改动：AIAssistant.vue 上传新图即清空旧对话与旧题面，并用 lastAskedModelKey 检测画布变化，模型变化后自动开始新教学会话；app.ts 新增 aiProblemModelKey 并持久化；aiContext.ts 用排除日期/版本后的模型本体计算稳定指纹，仅当 problemStatus=matched 时发送识图题面，否则发送 stale/none；ai-proxy.mjs 新增当前题目锚定协议，把当前模型放入 system 消息，并对 problemStatus=stale 的请求硬过滤旧历史、只保留最新用户消息；锚定示例改为符号表达并明确禁止套用。
- 验证：新增 aiContext.test.ts 3 项回归测试；npm run test:run 97 文件 825 项全通过；npm run build 通过；node --check server/ai-proxy.mjs 通过；真实 AI 测试中故意传入“简支梁 L=4m 均布荷载”的旧历史，当前画布为悬臂梁，修复后 AI 正确识别 A 固定/B 自由/端部集中力，未再讲旧题。
- 文件：src/components/AIAssistant.vue、src/store/app.ts、src/utils/aiContext.ts、src/tests/aiContext.test.ts、server/ai-proxy.mjs
- 提交：f1a220e


### 2026-12-30 13:48 · 彭孝全
- 需求：请求失败时统一返回 JSON 响应（避免非 JSON / 无响应导致前端解析失败、页面卡住）。
- 排查：本地与公网复核发现几处失败路径并不返回规范 JSON：①server/host.mjs 反代 /api/* 无超时，AI 子进程挂起时前端收到空响应/超时；②server/ai-proxy.mjs 的 readBody 超过 MAX_BODY 直接 req.destroy()，socket 断开导致 413 JSON 发不出去；③请求体非合法 JSON 时落入外层 catch 被误报为 504 而非 400；④外层 catch 对所有异常一律返回 504，状态码语义不准。
- 改动：host.mjs 新增 sendJson 与 PROXY_TIMEOUT_MS（默认 125s，略高于 ai-proxy 最大 120s 视觉超时），用 finished 标志防止重复写响应，反代超时返回 504 JSON、连接错误返回 502 JSON；ai-proxy.mjs 的 readBody 超限不销毁 socket 而带 status=413 交给外层返回 413 JSON，JSON.parse 失败返回 400 JSON，外层 catch 依据 error.status/超时区分 413/504/502 并统一 JSON 结构；.env.example 补充 PROXY_TIMEOUT_MS；新增 scripts/verify-json-errors.mjs 与 npm run test:api-json 回归脚本。
- 验证：npm run test:api-json 6 项全通过（非法 JSON 400、空消息 400、未知路径 404、非法图片 400、超大请求 413、上游挂起 504，均返回 application/json 且含 error 字段）；npm run test:run 97 文件 825 项全通过；npm run build 通过；node --check 两服务端脚本通过。
- 文件：server/host.mjs、server/ai-proxy.mjs、.env.example、scripts/verify-json-errors.mjs、package.json、DEVLOG.md
- 提交：待补
- 提交：79c1284（对应上一条“请求失败返回 JSON 响应”修复）


### 2026-12-30 13:57 · 彭孝全
- 需求：分步引导教学仍偶发“请求失败”。
- 排查：服务端 explain 接口本身正常（本地/公网带完整上下文实测 200，1.5–2.5s）；失败来自浏览器到网关链路的瞬态故障（沙箱休眠唤醒、网络抖动）以及前端无重试、无超时保护；此外每次引导都把已上传照片的 base64 data URL 随 messages 重新发送（约 400KB+），增大请求体与失败概率。
- 改动：src/services/ai.ts 新增 postJson() 统一封装，带 AbortSignal.timeout（chat 100s / vision 125s）与 5xx/非 JSON 5xx/网络错误自动重试 1 次（间隔 800ms），4xx 不重试；askAI 剥离 messages 中的 image/choices/done 字段，只发 role/content。新增 src/tests/aiRetry.test.ts 5 项回归测试（剥离图片、504 重试、502 HTML 重试、400 不重试、两次失败抛结构化错误）。
- 验证：npm run test:run 98 文件 830 项全通过；npm run build 通过；服务端 explain 真实请求 200。
- 文件：src/services/ai.ts、src/tests/aiRetry.test.ts、DEVLOG.md
- 提交：待补
- 提交：40d29b5（对应上一条“分步引导偶发请求失败”修复）


### 2026-12-30 14:00 · 彭孝全
- 需求：分步引导偶发“请求失败”补充修复——网关 sharecode 未就绪时返回 403 HTML。
- 排查：curl 不带 sharecode/cookie 直呼 /api/ai/explain 返回 403 HTML「链接不完整」；浏览器刚重定向落地、cookie 尚未建立或被拦截时同样命中，前端拿到 HTML 无法解析即报“请求失败”。
- 改动：src/services/ai.ts 新增 apiUrl()，从 window.location.search 读取 sharecode 并附到 /api/ai/explain 与 /api/ai/recognize 请求 URL，cookie 不可用时也能直达 JSON 代理；aiRetry.test.ts 新增 sharecode 透传回归（共 6 项）。
- 验证：npm run test:run 98 文件 831 项全通过；npm run build 通过；公网带 sharecode 的 explain 返回 200 JSON。
- 文件：src/services/ai.ts、src/tests/aiRetry.test.ts、DEVLOG.md
- 提交：待补
- 提交：d5419ff（对应上一条 sharecode 透传修复）


### 2026-12-30 14:12 · 彭孝全
- 需求：分步引导再次出现「请求失败: AI 代理返回了非 JSON 响应(500)」。
- 排查：复现真实分步引导请求（含完整模型上下文）连续 5 次均 200（server=openresty，1.5–2.4s），说明代理本身正常；500 非 JSON 来自公网网关在沙箱休眠唤醒瞬间返回的 HTML 错误页，前端此前仅重试 1 次、间隔 800ms，扛不过冷启动的几秒。
- 改动：src/services/ai.ts 将 MAX_ATTEMPTS 2→5、RETRY_DELAYS_MS 递增退避 [600,1200,2000,3000]ms，覆盖 5xx 非 JSON 网关页 / 5xx JSON / 网络错误；最终仍失败时给出友好中文提示「服务正在唤醒或短暂繁忙…请稍等几秒再点一次」，4xx 仍不重试。aiRetry.test.ts 新增「多次 500 网关页后恢复」与「全部失败给友好提示」两项回归（共 7 项）。
- 验证：npm run test:run 98 文件 832 项全通过；npm run build 通过；公网 explain 连续 5 次 200。
- 文件：src/services/ai.ts、src/tests/aiRetry.test.ts、DEVLOG.md
- 提交：待补
- 提交：34d22e9（对应上一条「分步引导 500 非 JSON 响应」退避重试修复）
