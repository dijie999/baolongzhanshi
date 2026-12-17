<script setup lang="ts">
/**
 * 黄金矿工 / Gold Miner
 * 经典玩法：钩子左右摆动，点击或按空格放下，抓取地下的金块、钻石和石头。
 * 重量决定收回速度，达到目标分数过关。纯 Canvas 绘制，不依赖外部素材。
 */
import { onMounted, onUnmounted, ref } from 'vue';
import minerUrl from '@/assets/miner.jpg';
import cashUrl from '@/assets/cash.jpg';
import bucketUrl from '@/assets/bucket.png';
import overtimeUrl from '@/assets/overtime_cut.png';
import laughUrl from '@/assets/laugh.m4a';
import cryUrl from '@/assets/cry.m4a';

const W = 900;
const H = 600;
const GROUND_Y = 108; // 地面线（矿工站立处）
const MAX_LEN = 520;
const MIN_LEN = 44;

// 矿工图片绘制区域（保持原图 856×937 的比例），绳子起点锚定在握扳手的黄手套手部
// 底边精确落在黄绿草地分界线（GROUND_Y + 4 = 112），避免人物陷进土层穿模
const IMG_H = 114;
const IMG_W = 104;
const IMG_X = W / 2 - IMG_W / 2;
const IMG_Y = GROUND_Y + 4 - IMG_H; // 112 - 114 = -2，顶部贴画布边不被裁
const HAND_RX = 0.52; // 手部在原图的横向比例
const HAND_RY = 0.85; // 手部在原图的纵向比例

const canvasRef = ref<HTMLCanvasElement | null>(null);
let ctx: CanvasRenderingContext2D | null = null;
let raf = 0;
let lastTime = 0;

type Phase = 'ready' | 'playing' | 'won' | 'lost';
type HookState = 'swing' | 'extend' | 'retract';
type ObjType = 'goldS' | 'goldM' | 'goldL' | 'diamond' | 'rock' | 'bucket' | 'overtime';

interface GameObject {
  x: number;
  y: number;
  r: number;
  type: ObjType;
  value: number;
  weight: number;
  grabbed: boolean;
  seed: number;
}

const SPEC: Record<ObjType, { r: number; value: number; weight: number; color: string }> = {
  // 三种现金统一半径与分值，画面里尺寸一致
  goldS: { r: 20, value: 50, weight: 1, color: '#ffd54a' },
  goldM: { r: 20, value: 50, weight: 2, color: '#ffc107' },
  goldL: { r: 20, value: 50, weight: 4, color: '#ffb300' },
  diamond: { r: 13, value: 200, weight: 1, color: '#4dd0e1' },
  // 水桶加分；石头、加班扣分
  rock: { r: 28, value: -100, weight: 7, color: '#93a0ad' },
  bucket: { r: 30, value: 150, weight: 3, color: '#90a4ae' },
  overtime: { r: 20, value: -50, weight: 1, color: '#e53935' },
};

const phase = ref<Phase>('ready');
const score = ref(0);
const target = ref(450);
const level = ref(1);
const timeLeft = ref(60);

// 绳子原点 = 图片里手部的位置，钩子就像握在手里甩出去
const pivot = { x: IMG_X + HAND_RX * IMG_W, y: IMG_Y + HAND_RY * IMG_H };
const hook = { angle: 0, dir: 1, length: MIN_LEN, state: 'swing' as HookState };
let objects: GameObject[] = [];
let grabbedObj: GameObject | null = null;
let speckles: { x: number; y: number; r: number; c: string }[] = [];
let minerSprite: HTMLCanvasElement | null = null; // 抠掉蓝底后的矿工图
let cashSprite: HTMLCanvasElement | null = null; // 抠掉白底后的现金捆图
let bucketImg: HTMLImageElement | null = null; // 已离线抠好背景的水桶图
let overtimeImg: HTMLImageElement | null = null; // 已抠好背景的"加班"字图

// 抓取结果漂浮表情：加分弹笑脸，扣分哭脸（手绘表情脸，不依赖系统 emoji 字体）
interface Floater { x: number; y: number; good: boolean; star: boolean; text: string; color: string; t: number }
let floaters: Floater[] = [];

function spawnFloater(o: GameObject) {
  // 加分物品：现金/桶/钻石；扣分物品：石头/加班。以分值正负判定，规则集中不散落。
  const good = o.value >= 0;
  // 表情固定在人物头部右上角，不在手部下方（脸部半径 20，留出边距避免贴边被裁）
  const hx = IMG_X + IMG_W + 26;
  const hy = IMG_Y + 30;
  floaters.push({
    x: hx,
    y: hy,
    good,
    star: false,
    text: '', // 表情不再显示加分/减分数值，只展示脸
    color: good ? '#ffe066' : '#ff9a9a',
    t: 0,
  });
}

/** 手绘一张表情脸：开心（黄脸大笑）或难过（蓝脸流泪） */
function drawFace(c: CanvasRenderingContext2D, good: boolean, star: boolean) {
  const faceY = 0;
  // 脸
  c.fillStyle = good ? '#ffd23f' : '#9fc5e8';
  c.strokeStyle = good ? '#c89000' : '#5b7fa6';
  c.lineWidth = 2;
  c.beginPath();
  c.arc(0, faceY, 20, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  if (good) {
    // 更醒目的大笑脸：眯成 ^ ^ 的粗笑眼 + 张大嘴露舌 + 红腮红 + 高光
    c.strokeStyle = '#4a3000';
    c.lineWidth = 3.4;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-12, faceY - 2); c.quadraticCurveTo(-8, faceY - 9, -4, faceY - 2);
    c.moveTo(4, faceY - 2); c.quadraticCurveTo(8, faceY - 9, 12, faceY - 2);
    c.stroke();
    // 张大嘴（张开的黑色笑口）
    c.fillStyle = '#5a2400';
    c.beginPath();
    c.arc(0, faceY + 4, 11, 0.08 * Math.PI, 0.92 * Math.PI);
    c.closePath();
    c.fill();
    // 舌头
    c.fillStyle = '#ff6b7a';
    c.beginPath();
    c.ellipse(0, faceY + 13, 5.5, 3.2, 0, 0, Math.PI * 2);
    c.fill();
    // 红腮红
    c.fillStyle = 'rgba(255,90,90,0.55)';
    c.beginPath();
    c.ellipse(-13, faceY + 5, 4, 2.6, 0, 0, Math.PI * 2);
    c.ellipse(13, faceY + 5, 4, 2.6, 0, 0, Math.PI * 2);
    c.fill();
    // 额头高光
    c.fillStyle = 'rgba(255,255,255,0.6)';
    c.beginPath();
    c.ellipse(-7, faceY - 10, 4, 2.2, -0.5, 0, Math.PI * 2);
    c.fill();
  } else {
    // 难过眼（点 + 八字眉）
    c.fillStyle = '#33475b';
    c.beginPath();
    c.arc(-7, faceY - 2, 2, 0, Math.PI * 2);
    c.arc(7, faceY - 2, 2, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#33475b';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(-12, faceY - 8); c.lineTo(-4, faceY - 5);
    c.moveTo(12, faceY - 8); c.lineTo(4, faceY - 5);
    c.stroke();
    // 下弯嘴
    c.strokeStyle = '#33475b';
    c.lineWidth = 2.4;
    c.beginPath();
    c.arc(0, faceY + 14, 6, 1.15 * Math.PI, 1.85 * Math.PI);
    c.stroke();
    // 眼泪
    c.fillStyle = '#4fc3f7';
    c.beginPath();
    c.ellipse(-11, faceY + 6, 2.6, 4, 0.2, 0, Math.PI * 2);
    c.fill();
  }
}

/**
 * 加载矿工照片，用色键把纯蓝背景抠成透明，生成离屏精灵图。
 * 蓝底判定：蓝色分量明显高于红绿、且为较亮的蓝（避开深蓝色工装）。
 */
function loadMinerSprite() {
  const img = new Image();
  img.onload = () => {
    const off = document.createElement('canvas');
    off.width = img.naturalWidth;
    off.height = img.naturalHeight;
    const oc = off.getContext('2d');
    if (!oc) return;
    oc.drawImage(img, 0, 0);
    const frame = oc.getImageData(0, 0, off.width, off.height);
    const px = frame.data;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      // 背景天蓝：蓝显著大于红，且蓝大于绿一定幅度，整体偏亮
      if (b > 120 && b - r > 35 && b - g > 15) px[i + 3] = 0;
    }
    oc.putImageData(frame, 0, 0);
    minerSprite = off;
  };
  img.src = minerUrl;
}

/**
 * 加载现金捆图片，把纯白/近白背景抠成透明，生成离屏精灵图。
 */
function loadCashSprite() {
  const img = new Image();
  img.onload = () => {
    const off = document.createElement('canvas');
    off.width = img.naturalWidth;
    off.height = img.naturalHeight;
    const oc = off.getContext('2d');
    if (!oc) return;
    oc.drawImage(img, 0, 0);
    const frame = oc.getImageData(0, 0, off.width, off.height);
    const px = frame.data;
    // 先把近白背景标为透明（不直接置 0，避免影响后续邻域判断）
    const clear = new Uint8Array(off.width * off.height);
    for (let p = 0; p < clear.length; p++) {
      const i = p * 4;
      const r = px[i], g = px[i + 1], b = px[i + 2];
      // 白底：三通道都很高且彼此接近；钞票绿色/深色不会命中
      if (r > 232 && g > 232 && b > 228 && Math.max(r, g, b) - Math.min(r, g, b) < 18) clear[p] = 1;
    }
    // 轻微羽化边缘：清除邻接透明的近白像素，去掉 JPEG 白边残留
    for (let p = 0; p < clear.length; p++) {
      if (!clear[p]) continue;
      const i = p * 4;
      px[i + 3] = 0;
    }
    oc.putImageData(frame, 0, 0);
    cashSprite = off;
  };
  img.src = cashUrl;
}

/** 加载已抠好透明背景的水桶 PNG */
function loadBucketImg() {
  const img = new Image();
  img.onload = () => { bucketImg = img; };
  img.src = bucketUrl;
}

/** 加载已抠好透明背景的"加班"字 PNG */
function loadOvertimeImg() {
  const img = new Image();
  img.onload = () => { overtimeImg = img; };
  img.src = overtimeUrl;
}

function beep(freq: number, ms: number, volume = 0.05) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ac = new AudioCtx();
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, ac.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + ms / 1000);
    osc.connect(gain).connect(ac.destination);
    osc.start();
    osc.stop(ac.currentTime + ms / 1000);
  } catch {
    // 音效不可用不影响游戏
  }
}

// ===== 抓取结果音效：加分放笑声、扣分放哭声（跟随音乐开关）=====
const laughAudio = new Audio(laughUrl);
const cryAudio = new Audio(cryUrl);

function playReaction(good: boolean) {
  if (!musicOn.value) return;
  const a = good ? laughAudio : cryAudio;
  try {
    a.pause();
    a.currentTime = 0;
    void a.play().catch(() => {});
  } catch {
    // 音效不可播放不影响游戏
  }
}

// ===== 背景音乐：Web Audio 程序化循环旋律，无需外部音频素材 =====
const musicOn = ref(true);
let musicCtx: AudioContext | null = null;
let musicMaster: GainNode | null = null;
let musicTimer = 0;
let nextNoteTime = 0;
let noteIndex = 0;

const MELODY = [
  72, 76, 79, 76, 72, 76, 79, 76, // C 大调琶音
  77, 81, 84, 81, 77, 81, 84, 81, // F 大调琶音
  74, 77, 79, 77, 74, 77, 79, 77, // G 大调琶音
  76, 79, 83, 79, 77, 76, 74, 72, // 回到主和弦
];
const BAR_ROOTS = [48, 53, 55, 48]; // C3 F3 G3 C3
const STEP_DUR = 0.24; // 每个八分音符时长（秒）

function midiFreq(m: number) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function scheduleNote(midi: number, when: number, dur: number, type: OscillatorType, vol: number) {
  if (!musicCtx || !musicMaster) return;
  const osc = musicCtx.createOscillator();
  const g = musicCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(midiFreq(midi), when);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(vol, when + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  osc.connect(g).connect(musicMaster);
  osc.start(when);
  osc.stop(when + dur + 0.03);
}

function musicScheduler() {
  if (!musicCtx || !musicOn.value) return;
  while (nextNoteTime < musicCtx.currentTime + 0.12) {
    const step = noteIndex % MELODY.length;
    scheduleNote(MELODY[step], nextNoteTime, STEP_DUR * 0.9, 'triangle', 0.05);
    if (step % 4 === 0) {
      const root = BAR_ROOTS[Math.floor(step / 8) % BAR_ROOTS.length];
      scheduleNote(root, nextNoteTime, STEP_DUR * 3.2, 'sine', 0.07);
    }
    nextNoteTime += STEP_DUR;
    noteIndex++;
  }
}

function startMusic() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    if (!musicCtx) {
      musicCtx = new AudioCtx();
      musicMaster = musicCtx.createGain();
      musicMaster.gain.value = 0.6;
      musicMaster.connect(musicCtx.destination);
    }
    void musicCtx.resume();
    if (musicOn.value) {
      nextNoteTime = musicCtx.currentTime + 0.06;
      if (!musicTimer) musicTimer = window.setInterval(musicScheduler, 50);
    }
  } catch {
    // 音乐不可用不影响游戏
  }
}

function stopMusic() {
  if (musicTimer) {
    clearInterval(musicTimer);
    musicTimer = 0;
  }
}

function toggleMusic() {
  musicOn.value = !musicOn.value;
  if (musicOn.value) {
    startMusic();
  } else {
    stopMusic();
  }
}

function makeSpeckles() {
  speckles = [];
  for (let i = 0; i < 90; i++) {
    speckles.push({
      x: Math.random() * W,
      y: GROUND_Y + 20 + Math.random() * (H - GROUND_Y - 30),
      r: 1 + Math.random() * 3,
      c: Math.random() > 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.12)',
    });
  }
}

function generateObjects() {
  objects = [];
  const left = 34, right = W - 34;
  const top = GROUND_Y + 116, bottom = H - 42;

  // 通用摆放校验：任何两个物体之间都必须留出空隙，绝不重叠（钻石 / 石头也不例外）
  const GAP = 6;
  const canPlace = (type: ObjType, x: number, y: number) => {
    const r = SPEC[type].r;
    if (x - r < left - 8 || x + r > right + 8 || y - r < top - 8 || y + r > bottom + 8) return false;
    return !objects.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r + GAP);
  };
  const add = (type: ObjType, x: number, y: number) => {
    const s = SPEC[type];
    objects.push({ x, y, r: s.r, type, value: s.value, weight: s.weight, grabbed: false, seed: Math.random() });
  };

  // 奖励物：网格分区均匀撒布，避免全挤在一处
  const rewards: [ObjType, number][] = [
    ['goldS', 4],
    ['goldM', 3],
    ['goldL', 1 + Math.min(2, level.value - 1)],
    ['diamond', level.value >= 2 ? 2 : 1],
    ['bucket', 3],
    ['overtime', 2],
  ];
  const cols = 6, rows = 3;
  const cells: { c: number; r: number }[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ c, r });
  for (let i = cells.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cells[i], cells[j]] = [cells[j], cells[i]];
  }
  const cw = (right - left) / cols, ch = (bottom - top) / rows;
  // 桶固定分到左/中/右间隔列、行错开，避免几个桶挤在一起
  const bucketCols = Math.random() < 0.5 ? [0, 2, 4] : [1, 3, 5];
  const bucketRows = [0, 1, 2].sort(() => Math.random() - 0.5);
  const bucketCells = bucketCols.map((c, i) => ({ c, r: bucketRows[i] }));
  const bucketKeys = new Set(bucketCells.map((b) => `${b.c},${b.r}`));
  const available = cells.filter((cell) => !bucketKeys.has(`${cell.c},${cell.r}`));
  let ci = 0;
  for (const [type, n] of rewards) {
    for (let i = 0; i < n; i++) {
      const cell = type === 'bucket' ? bucketCells[i % bucketCells.length] : available[ci++ % available.length];
      let x = 0, y = 0, placed = false;
      for (let attempt = 0; attempt < 60 && !placed; attempt++) {
        x = left + cell.c * cw + cw * (0.28 + Math.random() * 0.44);
        y = top + cell.r * ch + ch * (0.28 + Math.random() * 0.44);
        placed = canPlace(type, x, y);
      }
      if (placed) add(type, x, y);
    }
  }

  // 石头：4~5 个。钻石上方仍优先放一块石头提升难度，但必须留出空隙、绝不压在钻石上；
  // 其余石头随机散落。所有石头都统一经过 canPlace 校验。
  const rs = SPEC.rock.r;
  let rockCount = 4 + Math.floor(Math.random() * 2);
  const diamonds = objects.filter((o) => o.type === 'diamond');
  for (const d of diamonds) {
    if (rockCount <= 0) break;
    const dy = SPEC.diamond.r + rs + GAP + 6; // 边缘留约 12px，贴近但不重叠
    for (let attempt = 0; attempt < 40; attempt++) {
      const x = Math.max(left + rs, Math.min(right - rs, d.x + (Math.random() - 0.5) * 24));
      const y = Math.max(top + rs, Math.min(bottom - rs, d.y - dy - Math.random() * 8));
      if (canPlace('rock', x, y)) {
        add('rock', x, y);
        rockCount--;
        break;
      }
    }
  }
  // 剩余石头随机散落
  for (let i = 0; i < rockCount; i++) {
    let x = 0, y = 0, ok = false;
    for (let attempt = 0; attempt < 100 && !ok; attempt++) {
      x = left + Math.random() * (right - left);
      y = top + Math.random() * (bottom - top);
      ok = canPlace('rock', x, y);
    }
    if (ok) add('rock', x, y);
  }
}

function startLevel(lv: number) {
  level.value = lv;
  target.value = 450 + (lv - 1) * 300;
  score.value = 0;
  timeLeft.value = 60;
  hook.angle = 0;
  hook.dir = 1;
  hook.length = MIN_LEN;
  hook.state = 'swing';
  grabbedObj = null;
  floaters = [];
  makeSpeckles();
  generateObjects();
  phase.value = 'playing';
  beep(660, 90);
  startMusic();
}

function dropHook() {
  if (phase.value !== 'playing' || hook.state !== 'swing') return;
  hook.state = 'extend';
  beep(300, 70, 0.03);
}

function tip() {
  return {
    x: pivot.x + Math.sin(hook.angle) * hook.length,
    y: pivot.y + Math.cos(hook.angle) * hook.length,
  };
}

function win() {
  phase.value = 'won';
  beep(880, 140);
  setTimeout(() => beep(1180, 180), 130);
}

function lose() {
  phase.value = 'lost';
  beep(220, 260, 0.04);
}

function update(dt: number) {
  // 表情动画独立于游戏阶段，过关/失败也会播完
  for (const f of floaters) f.t += dt;
  floaters = floaters.filter((f) => f.t < 2);

  if (phase.value !== 'playing') return;

  timeLeft.value = Math.max(0, timeLeft.value - dt);
  if (timeLeft.value <= 0) {
    if (score.value >= target.value) win();
    else lose();
    return;
  }

  if (hook.state === 'swing') {
    hook.angle += hook.dir * 1.5 * dt;
    if (hook.angle > 1.15) {
      hook.angle = 1.15;
      hook.dir = -1;
    } else if (hook.angle < -1.15) {
      hook.angle = -1.15;
      hook.dir = 1;
    }
  } else if (hook.state === 'extend') {
    hook.length += 330 * dt;
    const p = tip();
    const hit = objects.find((o) => !o.grabbed && Math.hypot(o.x - p.x, o.y - p.y) < o.r + 9);
    if (hit) {
      hit.grabbed = true;
      grabbedObj = hit;
      hook.state = 'retract';
      beep(520, 80);
    } else if (hook.length >= MAX_LEN) {
      hook.state = 'retract';
    }
  } else if (hook.state === 'retract') {
    const speed = grabbedObj ? Math.max(70, 330 / grabbedObj.weight) : 420;
    hook.length -= speed * dt;
    if (grabbedObj) {
      const p = tip();
      grabbedObj.x = p.x;
      grabbedObj.y = p.y + grabbedObj.r * 0.4;
    }
    if (hook.length <= MIN_LEN) {
      if (grabbedObj) {
        spawnFloater(grabbedObj);
        // 扣分物品会让分数下降，但不允许低于 0
        score.value = Math.max(0, score.value + grabbedObj.value);
        objects = objects.filter((o) => o !== grabbedObj);
        // 加分放笑声、扣分放哭声，配合右上角表情
        playReaction(grabbedObj.value >= 0);
        grabbedObj = null;
        if (score.value >= target.value) {
          win();
          return;
        }
      }
      hook.length = MIN_LEN;
      hook.state = 'swing';
    }
  }
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function drawObject(c: CanvasRenderingContext2D, o: GameObject) {
  c.save();
  c.translate(o.x, o.y);
  if (o.type === 'bucket' && bucketImg) {
    // 水桶：已抠好背景的 PNG，按碰撞半径等比缩放
    const w = o.r * 2.7;
    const h = w * (bucketImg.naturalHeight / bucketImg.naturalWidth);
    c.drawImage(bucketImg, -w / 2, -h / 2, w, h);
  } else if (o.type === 'overtime' && overtimeImg) {
    // 加班字：和现金一样大小（o.r * 2.5），等比缩放
    const w = o.r * 2.5;
    const h = w * (overtimeImg.naturalHeight / overtimeImg.naturalWidth);
    c.drawImage(overtimeImg, -w / 2, -h / 2, w, h);
  } else if (o.type === 'diamond') {
    const g = c.createLinearGradient(-o.r, -o.r, o.r, o.r);
    g.addColorStop(0, '#e8ffff');
    g.addColorStop(0.5, SPEC.diamond.color);
    g.addColorStop(1, '#0097a7');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, -o.r * 1.4);
    c.lineTo(o.r, -o.r * 0.2);
    c.lineTo(0, o.r * 1.2);
    c.lineTo(-o.r, -o.r * 0.2);
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.8)';
    c.lineWidth = 2;
    c.stroke();
    c.beginPath();
    c.moveTo(0, -o.r * 1.4);
    c.lineTo(0, o.r * 1.2);
    c.moveTo(-o.r, -o.r * 0.2);
    c.lineTo(o.r, -o.r * 0.2);
    c.strokeStyle = 'rgba(255,255,255,0.35)';
    c.lineWidth = 1;
    c.stroke();
  } else if (o.type === 'rock') {
    const g = c.createLinearGradient(-o.r, -o.r, o.r, o.r);
    g.addColorStop(0, '#b9c4cf');
    g.addColorStop(1, '#66717d');
    c.fillStyle = g;
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rad = o.r * (0.82 + 0.22 * Math.abs(Math.sin(i * 7.3 + o.seed * 10)));
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    c.closePath();
    c.fill();
    c.strokeStyle = 'rgba(0,0,0,0.25)';
    c.lineWidth = 2;
    c.stroke();
  } else if (cashSprite) {
    // 现金捆：按比例缩放，宽度略大于碰撞半径让钞票清晰可见
    const w = o.r * 2.5;
    const h = w * (cashSprite.height / cashSprite.width);
    c.drawImage(cashSprite, -w / 2, -h / 2, w, h);
  } else {
    const g = c.createRadialGradient(-o.r * 0.35, -o.r * 0.4, 1, 0, 0, o.r * 1.2);
    g.addColorStop(0, '#fff6b0');
    g.addColorStop(0.45, SPEC[o.type].color);
    g.addColorStop(1, '#c77f00');
    c.fillStyle = g;
    c.beginPath();
    c.ellipse(0, 0, o.r, o.r * 0.88, o.seed * 0.8, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgba(140,80,0,0.55)';
    c.lineWidth = 2;
    c.stroke();
    c.fillStyle = 'rgba(255,255,255,0.55)';
    c.beginPath();
    c.ellipse(-o.r * 0.32, -o.r * 0.34, o.r * 0.22, o.r * 0.12, -0.6, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

function draw() {
  const c = ctx;
  if (!c) return;
  c.clearRect(0, 0, W, H);

  const sky = c.createLinearGradient(0, 0, 0, GROUND_Y);
  sky.addColorStop(0, '#8fd3ff');
  sky.addColorStop(1, '#d9f0ff');
  c.fillStyle = sky;
  c.fillRect(0, 0, W, GROUND_Y);

  c.fillStyle = 'rgba(255,255,255,0.75)';
  for (const [cx, cy, rr] of [
    [110, 36, 22],
    [160, 44, 15],
    [720, 30, 26],
    [780, 42, 16],
  ]) {
    c.beginPath();
    c.arc(cx, cy, rr, 0, Math.PI * 2);
    c.arc(cx + rr * 0.8, cy + 6, rr * 0.75, 0, Math.PI * 2);
    c.arc(cx - rr * 0.8, cy + 6, rr * 0.7, 0, Math.PI * 2);
    c.fill();
  }

  const soil = c.createLinearGradient(0, GROUND_Y, 0, H);
  soil.addColorStop(0, '#c98d52');
  soil.addColorStop(0.5, '#a96d3c');
  soil.addColorStop(1, '#7d4c29');
  c.fillStyle = soil;
  c.fillRect(0, GROUND_Y, W, H - GROUND_Y);
  c.fillStyle = '#6fbf5a';
  c.fillRect(0, GROUND_Y - 8, W, 12);
  for (const s of speckles) {
    c.fillStyle = s.c;
    c.beginPath();
    c.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    c.fill();
  }

  // 矿工：优先用照片（已抠蓝底），绳子从图中手部位置发出；未加载完时回退简笔画
  if (minerSprite) {
    c.drawImage(minerSprite, IMG_X, IMG_Y, IMG_W, IMG_H);
  } else {
    c.save();
    c.translate(pivot.x, pivot.y - 6);
    c.fillStyle = '#3f6fb5';
    roundRect(c, -22, -6, 44, 40, 8);
    c.fill();
    c.fillStyle = '#f0c9a0';
    c.beginPath();
    c.arc(0, -18, 16, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#f7b71e';
    c.beginPath();
    c.arc(0, -24, 18, Math.PI, 0);
    c.fill();
    c.fillRect(-22, -26, 44, 5);
    c.fillStyle = '#5a3a1a';
    c.beginPath();
    c.arc(-5, -18, 1.8, 0, Math.PI * 2);
    c.arc(5, -18, 1.8, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  // 绳子与镐子：把柄沿发射方向（绳子方向）延伸，始终与绳子在同一直线上
  const p = tip();
  c.strokeStyle = '#6b4a28';
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(pivot.x, pivot.y);
  c.lineTo(p.x, p.y);
  c.stroke();
  c.save();
  c.translate(p.x, p.y);
  // 绳子方向是 (sin a, cos a)，canvas 的 +y 经 rotate(θ) 后为 (-sin θ, cos θ)，
  // 故要用 -angle 才能让局部 +y 指向发射方向（远离矿工），把柄（-y）才与绳子严格共线。
  c.rotate(-hook.angle);

  // 木质把柄（从抓取点朝矿工方向延伸，覆盖在绳子上）
  const wood = c.createLinearGradient(-6, 0, 6, 0);
  wood.addColorStop(0, '#3f2716');
  wood.addColorStop(0.45, '#946334');
  wood.addColorStop(1, '#33200f');
  c.fillStyle = wood;
  roundRect(c, -5, -40, 10, 40, 3);
  c.fill();
  c.strokeStyle = 'rgba(0,0,0,0.35)';
  c.lineWidth = 1;
  c.stroke();
  // 金色装饰环 + 尾端金帽
  c.fillStyle = '#e0b23c';
  roundRect(c, -6, -17, 12, 4, 2);
  c.fill();
  roundRect(c, -6, -31, 12, 4, 2);
  c.fill();
  roundRect(c, -6, -41, 12, 5, 2);
  c.fill();

  // 镐头：相对木柄左右对称的双尖十字镐，两尖朝发射方向(+y)弯曲（与参考图一致）
  const metal = c.createLinearGradient(-26, -6, 26, 6);
  metal.addColorStop(0, '#a67c2e');
  metal.addColorStop(0.3, '#ffe9a8');
  metal.addColorStop(0.5, '#ffd24a');
  metal.addColorStop(0.7, '#ffe9a8');
  metal.addColorStop(1, '#a67c2e');
  c.fillStyle = metal;
  c.beginPath();
  c.moveTo(0, -9);
  c.lineTo(-7, -9);
  c.quadraticCurveTo(-15, -8, -19, -1);
  c.quadraticCurveTo(-26, 12, -23, 21);
  c.lineTo(-17, 15);
  c.quadraticCurveTo(-13, 5, -7, 4);
  c.lineTo(7, 4);
  c.quadraticCurveTo(13, 5, 17, 15);
  c.lineTo(23, 21);
  c.quadraticCurveTo(26, 12, 19, -1);
  c.quadraticCurveTo(15, -8, 7, -9);
  c.closePath();
  c.fill();
  c.strokeStyle = 'rgba(90,60,10,0.6)';
  c.lineWidth = 1.5;
  c.stroke();
  // 镐头中央的金色固定块（对称）
  c.fillStyle = '#e9bb46';
  roundRect(c, -8, -8, 16, 14, 3);
  c.fill();
  c.restore();

  for (const o of objects) if (!o.grabbed) drawObject(c, o);
  if (grabbedObj) drawObject(c, grabbedObj);

  // 抓取结果表情：固定在人头右上角维持 2 秒，末尾 0.35 秒淡出
  for (const f of floaters) {
    const k = Math.min(1, f.t / 2);
    const scale = 1 + 0.25 * Math.sin(Math.min(1, f.t / 0.3) * Math.PI / 2);
    c.save();
    c.globalAlpha = k < 0.82 ? 1 : 1 - (k - 0.82) / 0.18;
    c.translate(f.x, f.y);
    c.scale(scale, scale);
    c.textAlign = 'center';
    drawFace(c, f.good, f.star);
    c.font = 'bold 18px "Segoe UI", sans-serif';
    c.lineWidth = 4;
    c.strokeStyle = 'rgba(0,0,0,0.55)';
    c.strokeText(f.text, 0, 24);
    c.fillStyle = f.color;
    c.fillText(f.text, 0, 24);
    c.restore();
  }
}

function loop(now: number) {
  const dt = Math.min(0.05, (now - lastTime) / 1000 || 0);
  lastTime = now;
  update(dt);
  draw();
  raf = requestAnimationFrame(loop);
}

function onKey(e: KeyboardEvent) {
  const el = document.activeElement;
  if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || (el as HTMLElement).isContentEditable)) return;
  if (e.code === 'Space') {
    e.preventDefault();
    dropHook();
  }
}

onMounted(() => {
  const canvas = canvasRef.value;
  if (!canvas) return;
  ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx?.scale(dpr, dpr);
  loadMinerSprite();
  loadCashSprite();
  loadBucketImg();
  loadOvertimeImg();
  makeSpeckles();
  generateObjects();
  lastTime = performance.now();
  raf = requestAnimationFrame(loop);
  window.addEventListener('keydown', onKey);
});

onUnmounted(() => {
  cancelAnimationFrame(raf);
  window.removeEventListener('keydown', onKey);
  laughAudio.pause();
  cryAudio.pause();
  stopMusic();
  if (musicCtx) {
    void musicCtx.close();
    musicCtx = null;
  }
});

defineExpose({ dropHook });
</script>

<template>
  <div class="gm-wrap">
    <div class="gm-stage">
      <canvas
        ref="canvasRef"
        class="gm-canvas"
        :style="{ aspectRatio: `${W} / ${H}` }"
        @click="dropHook"
      ></canvas>

      <div class="gm-hud">
        <div class="gm-chip">
          <span class="gm-chip-label">关卡</span><strong>{{ level }}</strong>
        </div>
        <div class="gm-chip">
          <span class="gm-chip-label">分数</span><strong>{{ score }}</strong>
          <span class="gm-chip-sub">/ {{ target }}</span>
        </div>
        <div class="gm-chip" :class="{ 'gm-urgent': timeLeft <= 10 && phase === 'playing' }">
          <span class="gm-chip-label">时间</span><strong>{{ Math.ceil(timeLeft) }}s</strong>
        </div>
        <v-spacer></v-spacer>
        <v-btn v-if="phase === 'playing'" size="small" color="primary" variant="flat" @click="dropHook">
          <v-icon start>mdi-hook</v-icon>放钩子
        </v-btn>
        <v-btn
          size="small"
          variant="text"
          :color="musicOn ? 'primary' : 'white'"
          :title="musicOn ? '关闭背景音乐' : '开启背景音乐'"
          @click="toggleMusic"
        >
          <v-icon start>{{ musicOn ? 'mdi-music' : 'mdi-music-off' }}</v-icon>音乐
        </v-btn>
        <v-btn size="small" variant="text" color="white" @click="$emit('close')">
          <v-icon start>mdi-close</v-icon>返回
        </v-btn>
      </div>

      <div v-if="phase !== 'playing'" class="gm-overlay">
        <div class="gm-card">
          <template v-if="phase === 'ready'">
            <div class="gm-emoji">⛏️</div>
            <h2 class="gm-title">黄金矿工</h2>
            <p class="gm-desc">钩子左右摆动，点画布或按 <b>空格</b> 放下。<br /><span style="color:#ffd54a">💰 现金、水桶、钻石加分</span>，<span style="color:#ff9a9a">🪨 石头、加班扣分</span>。<br />抓到加分弹笑脸、扣分弹哭脸，60 秒内攒够目标分数过关！</p>
            <v-btn color="primary" size="large" variant="flat" @click="startLevel(1)">开始挖矿</v-btn>
          </template>
          <template v-else-if="phase === 'won'">
            <div class="gm-emoji">🎉</div>
            <h2 class="gm-title">过关！</h2>
            <p class="gm-desc">第 {{ level }} 关 · 得分 {{ score }} / {{ target }}</p>
            <v-btn color="primary" size="large" variant="flat" @click="startLevel(level + 1)">下一关</v-btn>
          </template>
          <template v-else>
            <div class="gm-emoji">⏰</div>
            <h2 class="gm-title">时间到</h2>
            <p class="gm-desc">得分 {{ score }} / {{ target }}，再试一次吧</p>
            <v-btn color="primary" size="large" variant="flat" @click="startLevel(level)">重新挑战</v-btn>
          </template>
        </div>
      </div>

      <div v-if="phase === 'playing'" class="gm-tip">点击画布或按空格放钩子</div>
    </div>
  </div>
</template>

<style scoped>
.gm-wrap {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #141c26;
  padding: 12px;
  box-sizing: border-box;
}
.gm-stage {
  position: relative;
  width: 100%;
  height: 100%;
  max-width: 1100px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.gm-canvas {
  width: 100%;
  height: 100%;
  object-fit: contain;
  border-radius: 12px;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.45);
  cursor: crosshair;
  display: block;
}
.gm-hud {
  position: absolute;
  top: 12px;
  left: 12px;
  right: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}
.gm-hud > * {
  pointer-events: auto;
}
.gm-chip {
  display: flex;
  align-items: baseline;
  gap: 6px;
  background: rgba(10, 20, 30, 0.72);
  color: #fff;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 14px;
  backdrop-filter: blur(4px);
}
.gm-chip-label {
  font-size: 12px;
  opacity: 0.75;
}
.gm-chip-sub {
  font-size: 12px;
  opacity: 0.7;
}
.gm-chip.gm-urgent {
  background: rgba(200, 40, 40, 0.85);
}
.gm-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(8, 14, 22, 0.62);
  border-radius: 12px;
}
.gm-card {
  background: rgba(24, 34, 48, 0.96);
  color: #fff;
  padding: 28px 36px;
  border-radius: 18px;
  text-align: center;
  box-shadow: 0 16px 50px rgba(0, 0, 0, 0.5);
  min-width: 300px;
}
.gm-emoji {
  font-size: 48px;
}
.gm-title {
  margin: 8px 0 12px;
  font-size: 28px;
  font-weight: 700;
}
.gm-desc {
  margin: 0 0 20px;
  font-size: 14px;
  line-height: 1.8;
  opacity: 0.9;
}
.gm-tip {
  position: absolute;
  bottom: 14px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(10, 20, 30, 0.6);
  color: #fff;
  font-size: 12px;
  padding: 5px 14px;
  border-radius: 999px;
  pointer-events: none;
}
</style>
