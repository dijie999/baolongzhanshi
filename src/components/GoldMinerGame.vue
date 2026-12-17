<script setup lang="ts">
/**
 * 黄金矿工 / Gold Miner
 * 经典玩法：钩子左右摆动，点击或按空格放下，抓取地下的金块、钻石和石头。
 * 重量决定收回速度，达到目标分数过关。纯 Canvas 绘制，不依赖外部素材。
 */
import { onMounted, onUnmounted, ref } from 'vue';

const W = 900;
const H = 600;
const GROUND_Y = 108; // 地面线（矿工站立处）
const MAX_LEN = 520;
const MIN_LEN = 44;

const canvasRef = ref<HTMLCanvasElement | null>(null);
let ctx: CanvasRenderingContext2D | null = null;
let raf = 0;
let lastTime = 0;

type Phase = 'ready' | 'playing' | 'won' | 'lost';
type HookState = 'swing' | 'extend' | 'retract';
type ObjType = 'goldS' | 'goldM' | 'goldL' | 'diamond' | 'rock';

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
  goldS: { r: 14, value: 50, weight: 1, color: '#ffd54a' },
  goldM: { r: 22, value: 120, weight: 2, color: '#ffc107' },
  goldL: { r: 31, value: 250, weight: 4, color: '#ffb300' },
  diamond: { r: 13, value: 400, weight: 1, color: '#4dd0e1' },
  rock: { r: 28, value: 20, weight: 7, color: '#93a0ad' },
};

const phase = ref<Phase>('ready');
const score = ref(0);
const target = ref(650);
const level = ref(1);
const timeLeft = ref(60);

const pivot = { x: W / 2, y: 74 };
const hook = { angle: 0, dir: 1, length: MIN_LEN, state: 'swing' as HookState };
let objects: GameObject[] = [];
let grabbedObj: GameObject | null = null;
let speckles: { x: number; y: number; r: number; c: string }[] = [];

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
  const counts: [ObjType, number][] = [
    ['goldS', 4],
    ['goldM', 3],
    ['goldL', 1 + Math.min(2, level.value - 1)],
    ['diamond', level.value >= 2 ? 2 : 1],
    ['rock', 2 + Math.min(2, level.value - 1)],
  ];
  for (const [type, n] of counts) {
    const s = SPEC[type];
    for (let i = 0; i < n; i++) {
      let placed = false;
      for (let attempt = 0; attempt < 60 && !placed; attempt++) {
        const x = s.r + 14 + Math.random() * (W - 2 * (s.r + 14));
        const y = GROUND_Y + 120 + Math.random() * (H - GROUND_Y - 150 - s.r);
        const overlaps = objects.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + s.r + 12);
        if (!overlaps) {
          objects.push({ x, y, r: s.r, type, value: s.value, weight: s.weight, grabbed: false, seed: Math.random() });
          placed = true;
        }
      }
    }
  }
}

function startLevel(lv: number) {
  level.value = lv;
  target.value = 650 + (lv - 1) * 400;
  score.value = 0;
  timeLeft.value = 60;
  hook.angle = 0;
  hook.dir = 1;
  hook.length = MIN_LEN;
  hook.state = 'swing';
  grabbedObj = null;
  makeSpeckles();
  generateObjects();
  phase.value = 'playing';
  beep(660, 90);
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
        score.value += grabbedObj.value;
        objects = objects.filter((o) => o !== grabbedObj);
        beep(grabbedObj.value >= 250 ? 990 : 720, 110);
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
  if (o.type === 'diamond') {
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

  // 矿工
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

  // 绳子与钩子
  const p = tip();
  c.strokeStyle = '#5b3a1d';
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(pivot.x, pivot.y);
  c.lineTo(p.x, p.y);
  c.stroke();
  c.save();
  c.translate(p.x, p.y);
  c.rotate(hook.angle);
  c.strokeStyle = '#cfd8e0';
  c.lineWidth = 5;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(0, 12);
  c.arc(0, 8, 9, 0, Math.PI * 0.85);
  c.stroke();
  c.restore();

  for (const o of objects) if (!o.grabbed) drawObject(c, o);
  if (grabbedObj) drawObject(c, grabbedObj);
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
  makeSpeckles();
  generateObjects();
  lastTime = performance.now();
  raf = requestAnimationFrame(loop);
  window.addEventListener('keydown', onKey);
});

onUnmounted(() => {
  cancelAnimationFrame(raf);
  window.removeEventListener('keydown', onKey);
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
        <v-btn size="small" variant="text" color="white" @click="$emit('close')">
          <v-icon start>mdi-close</v-icon>返回
        </v-btn>
      </div>

      <div v-if="phase !== 'playing'" class="gm-overlay">
        <div class="gm-card">
          <template v-if="phase === 'ready'">
            <div class="gm-emoji">⛏️</div>
            <h2 class="gm-title">黄金矿工</h2>
            <p class="gm-desc">钩子左右摆动，点画布或按 <b>空格</b> 放下。<br />金块和钻石值钱，石头又重又不值钱。<br />在 60 秒内攒够目标分数即可过关！</p>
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
