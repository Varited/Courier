<script setup lang="ts">
/* A working model of the pill. Nothing here touches the network. */
import { withBase } from 'vitepress';
import { computed, onBeforeUnmount, ref } from 'vue';
import Icon from './Icon.vue';
import Segmented from './Segmented.vue';

type Mode = 'idle' | 'drop' | 'compose' | 'sending' | 'done';
interface DemoFile { name: string; mb: number; tint: string; kind: string }
interface Person { name: string; online: boolean; ink: string }

const files: DemoFile[] = [
  { name: 'Lisbon photos.zip', mb: 48.2, tint: '#5e9cff', kind: 'ZIP' },
  { name: 'Pitch deck.pdf', mb: 6.4, tint: '#ff6b5e', kind: 'PDF' },
  { name: 'Demo take 3.wav', mb: 31.7, tint: '#34c78a', kind: 'WAV' },
];
const people: Person[] = [
  { name: 'maya', online: true, ink: '#1f56b0' },
  { name: 'theo', online: true, ink: '#b93a2c' },
  { name: 'iris', online: false, ink: '#0d6c53' },
];
const places = [
  { value: 'notch', label: 'Mac notch' },
  { value: 'taskbar', label: 'Windows taskbar' },
  { value: 'floating', label: 'Floating' },
];

const place = ref('notch');
const mode = ref<Mode>('idle');
const file = ref<DemoFile>(files[0]);
const person = ref<Person | null>(null);
const percent = ref(0);
const drag = ref<{ x: number; y: number } | null>(null);
const stage = ref<HTMLElement>();
const pill = ref<HTMLElement>();

const SIZES: Record<Mode, [number, number]> = {
  idle: [150, 40],
  drop: [290, 124],
  compose: [330, 232],
  sending: [330, 134],
  done: [330, 128],
};
const pillStyle = computed(() => ({
  '--w': `${SIZES[mode.value][0]}px`,
  '--h': `${SIZES[mode.value][1]}px`,
}));
const speed = computed(() => (file.value.mb / 3.4).toFixed(1));
const left = computed(() => Math.max(1, Math.ceil(3.4 * (1 - percent.value / 100))));
const until = computed(() =>
  new Date(Date.now() + 7 * 864e5).toLocaleDateString('en', { month: 'long', day: 'numeric' }),
);
const announcement = computed(() => {
  if (mode.value === 'compose') return `${file.value.name} is on the pill. Choose who gets it.`;
  if (mode.value === 'sending') return `Sending to ${person.value?.name}.`;
  if (mode.value === 'done') return person.value?.online ? 'Delivered.' : 'On hold until they are back.';
  return '';
});

let frame = 0;
function compose(f: DemoFile) {
  cancelAnimationFrame(frame);
  file.value = f;
  person.value = null;
  mode.value = 'compose';
}
function send() {
  if (!person.value) return;
  mode.value = 'sending';
  percent.value = 0;
  const start = performance.now();
  const step = (now: number) => {
    percent.value = Math.min(100, Math.round((now - start) / 34));
    if (percent.value < 100) frame = requestAnimationFrame(step);
    else mode.value = 'done';
  };
  frame = requestAnimationFrame(step);
}
function reset() {
  cancelAnimationFrame(frame);
  mode.value = 'idle';
}

/* Dragging. A press without movement is a click, which also works from the keyboard. */
let from: { x: number; y: number; file: DemoFile } | null = null;
let dragged = false;
function down(e: PointerEvent, f: DemoFile) {
  if (e.button !== 0) return;
  from = { x: e.clientX, y: e.clientY, file: f };
  dragged = false;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function overPill(e: PointerEvent) {
  const r = pill.value!.getBoundingClientRect();
  const m = 36;
  return e.clientX > r.left - m && e.clientX < r.right + m && e.clientY > r.top - m && e.clientY < r.bottom + m;
}
function move(e: PointerEvent) {
  if (!from) return;
  if (!dragged && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
  if (!dragged) {
    dragged = true;
    cancelAnimationFrame(frame);
    file.value = from.file;
  }
  const r = stage.value!.getBoundingClientRect();
  drag.value = { x: e.clientX - r.left, y: e.clientY - r.top };
  mode.value = overPill(e) ? 'drop' : 'idle';
}
function up(e: PointerEvent) {
  if (from && dragged) {
    if (overPill(e)) compose(from.file);
    else mode.value = 'idle';
  }
  from = null;
  drag.value = null;
  // The browser may or may not send a click after a drag. Ignore only that one.
  setTimeout(() => (dragged = false));
}
function cancelDrag() {
  if (dragged) mode.value = 'idle';
  dragged = false;
  from = null;
  drag.value = null;
}
function click(f: DemoFile) {
  if (!dragged) compose(f);
}
onBeforeUnmount(() => cancelAnimationFrame(frame));
</script>

<template>
  <div class="demo">
    <div ref="stage" class="stage" :class="place">
      <div class="sky" aria-hidden="true" />
      <div v-if="place === 'taskbar'" class="winbar" aria-hidden="true"><i /><i /><i /><i /></div>
      <div v-else-if="place === 'notch'" class="menubar" aria-hidden="true" />

      <ul class="files">
        <li v-for="f in files" :key="f.name">
          <button
            type="button"
            :aria-label="`Send ${f.name}`"
            @pointerdown="down($event, f)"
            @pointermove="move"
            @pointerup="up"
            @pointercancel="cancelDrag"
            @click="click(f)"
          >
            <span class="sheet" :style="{ '--tint': f.tint }">{{ f.kind }}</span>
            <span class="fname">{{ f.name }}</span>
          </button>
        </li>
      </ul>

      <div ref="pill" class="pill" :class="mode" :style="pillStyle">
        <Transition name="swap">
          <div v-if="mode === 'idle'" key="idle" class="view idle-view">
            <img :src="withBase('/assets/plane.png')" alt="" width="22" height="16" />
            <span>Courier</span>
            <span class="dot on" />
          </div>

          <div v-else-if="mode === 'drop'" key="drop" class="view drop-view">
            <div class="airmail" />
            <p>Let go to pick who gets it</p>
          </div>

          <div v-else-if="mode === 'compose'" key="compose" class="view stack">
            <div class="summary">
              <b>{{ file.name }}</b><small>{{ file.mb }} MB</small>
            </div>
            <div class="people" role="group" aria-label="Recipients">
              <button
                v-for="p in people"
                :key="p.name"
                type="button"
                :aria-pressed="person === p"
                :aria-label="`${p.name}, ${p.online ? 'online' : 'offline'}`"
                @click="person = p"
              >
                <span class="stamp" :class="{ away: !p.online }"><span :style="{ background: p.ink }">{{ p.name[0].toUpperCase() }}</span></span>
                <span class="who"><span class="dot" :class="{ on: p.online }" />{{ p.name }}</span>
              </button>
            </div>
            <div class="row">
              <button type="button" class="act" @click="reset">Cancel</button>
              <button type="button" class="act primary" :disabled="!person" @click="send">Send</button>
            </div>
          </div>

          <div v-else-if="mode === 'sending'" key="sending" class="view stack">
            <div class="summary wide">
              <span><b>{{ file.name }}</b><small>To {{ person?.name }}, {{ person?.online ? 'direct' : 'offline' }}</small></span>
              <strong>{{ percent }}%</strong>
            </div>
            <div class="bar"><div class="airmail run" :style="{ width: `${percent}%` }" /></div>
            <div class="row between">
              <small>{{ person?.online ? `${speed} MB/s, ${left} s left` : 'Sealing it for when they are back' }}</small>
              <button type="button" class="text" @click="reset">Cancel</button>
            </div>
          </div>

          <div v-else key="done" class="view stack">
            <div class="summary done">
              <span class="tick"><Icon name="check" :size="22" /></span>
              <span>
                <b>{{ person?.online ? 'Delivered' : 'On hold' }}</b>
                <small>{{ person?.online ? `${person.name} has ${file.name}` : `${person?.name} gets it when they are back, until ${until}` }}</small>
              </span>
            </div>
            <div class="row"><button type="button" class="act" @click="reset">Send another</button></div>
          </div>
        </Transition>
      </div>

      <span v-if="drag" class="sheet ghost" :style="{ '--tint': file.tint, left: `${drag.x}px`, top: `${drag.y}px` }" aria-hidden="true">{{ file.kind }}</span>
    </div>

    <div class="under">
      <Segmented v-model="place" label="Where the pill sits" :options="places" />
      <p>Drag a file onto the pill, or just click one. This is a simulation, so nothing gets uploaded.</p>
    </div>
    <p class="visually-hidden" aria-live="polite">{{ announcement }}</p>
  </div>
</template>

<style scoped>
.stage {
  position: relative;
  height: clamp(430px, 38vw, 500px);
  border-radius: var(--r-tile);
  overflow: hidden;
  isolation: isolate;
  user-select: none;
  -webkit-user-select: none;
}
.sky {
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    radial-gradient(90% 60% at 72% 104%, #ffd9b8 0, transparent 70%),
    radial-gradient(80% 70% at 20% 100%, #f6b9b4 0, transparent 70%),
    linear-gradient(#4f8fdc, #a9cdf0 60%, #f3dcd2);
}
.dark .sky {
  background:
    radial-gradient(70% 45% at 74% 108%, #c25a45 0, transparent 72%),
    radial-gradient(90% 60% at 25% 110%, #2d4b9a 0, transparent 72%),
    linear-gradient(#131f45, #1b2a5e 55%, #33407a);
}
.menubar {
  position: absolute;
  inset: 0 0 auto;
  height: 30px;
  background: rgba(255, 255, 255, 0.22);
}
.dark .menubar {
  background: rgba(0, 0, 0, 0.3);
}
.winbar {
  position: absolute;
  inset: auto 0 0;
  height: 56px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding-left: 20px;
  background: rgba(240, 244, 250, 0.72);
  backdrop-filter: blur(20px);
}
.dark .winbar {
  background: rgba(24, 27, 36, 0.76);
}
.winbar i {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  background: rgba(120, 135, 160, 0.4);
}

/* Files on the desktop */
.files {
  position: absolute;
  inset: auto 0 64px;
  display: flex;
  justify-content: center;
  gap: clamp(4px, 4vw, 44px);
  margin: 0 !important;
  padding: 0 8px !important;
  list-style: none !important;
}
.files li {
  margin: 0 !important;
}
.files button {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 132px;
  padding: 10px 4px;
  border-radius: 14px;
  cursor: grab;
  touch-action: none;
  transition: background-color 0.2s;
}
.files button:hover {
  background: rgba(255, 255, 255, 0.18);
}
.files button:active {
  cursor: grabbing;
}
.sheet {
  display: grid;
  place-items: end center;
  width: 54px;
  height: 68px;
  padding-bottom: 9px;
  border-radius: 9px;
  background: linear-gradient(var(--tint) 0 0) bottom / 100% 26px no-repeat, #fff;
  color: #10131a;
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 8px 20px rgba(10, 20, 50, 0.28);
}
.fname {
  white-space: nowrap;
  padding: 2px 8px;
  border-radius: 7px;
  background: rgba(8, 14, 32, 0.62);
  color: #fff;
  font-size: 12px;
  line-height: 1.35;
}
.ghost {
  position: absolute;
  z-index: 5;
  pointer-events: none;
  transform: translate(-50%, -50%) rotate(-6deg) scale(1.06);
}

/* The pill: always dark, like the app */
.pill {
  position: absolute;
  z-index: 2;
  left: 50%;
  width: min(var(--w), calc(100% - 24px));
  height: var(--h);
  overflow: hidden;
  border-radius: 26px;
  background: rgba(16, 18, 26, 0.9);
  backdrop-filter: blur(28px) saturate(160%);
  color: #f4f7fc;
  font-size: 14px;
  line-height: 1.35;
  text-align: left;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.12) inset, 0 18px 50px rgba(0, 0, 0, 0.34);
  transform: translateX(-50%);
  transition: width 0.5s var(--ease), height 0.5s var(--ease);
}
.pill.idle {
  border-radius: 20px;
}
.notch .pill {
  top: 0;
  border-radius: 0 0 24px 24px;
  background: #000;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.34);
}
.floating .pill {
  top: 34px;
}
.taskbar .pill {
  bottom: 8px;
}
.view {
  position: absolute;
  inset: 0;
}
.stack {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 16px;
}
.idle-view {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-weight: 600;
}
.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1.5px #a5b0c2;
}
.dot.on {
  background: #62dca8;
  box-shadow: none;
}
.drop-view {
  display: grid;
  padding: 10px;
}
.drop-view .airmail {
  position: absolute;
  inset: 8px;
  border-radius: 18px;
}
.drop-view p {
  position: relative;
  display: grid;
  place-items: center;
  margin: 5px;
  border-radius: 13px;
  background: #0b1220;
  font-size: 15px;
  font-weight: 600;
}
b,
small {
  display: block;
}
b {
  font-weight: 600;
  font-size: 15px;
}
small {
  color: #a5b0c2;
  font-size: 13px;
}
.wide {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.wide strong {
  font-size: 26px;
  line-height: 1.2;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
}
.people {
  display: flex;
  justify-content: space-between;
}
.people button {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 31%;
  padding: 9px 0 7px;
  border-radius: 14px;
  color: inherit;
}
.people button:hover {
  background: rgba(255, 255, 255, 0.08);
}
.people button[aria-pressed='true'] {
  background: rgba(255, 255, 255, 0.12);
  box-shadow: inset 0 0 0 1.5px #8ab2ff;
}
.who {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
}
.stamp {
  --r: 2.4px;
  width: 40px;
  height: 46px;
  padding: calc(var(--r) * 1.4);
  background: #fdfcf8;
  mask:
    radial-gradient(50% 50%, #0000 64%, #000 68%) round var(--r) var(--r) / calc(2 * var(--r)) calc(2 * var(--r)),
    conic-gradient(#000 0 0) content-box;
}
.stamp span {
  display: grid;
  place-items: center;
  height: 100%;
  color: #fff;
  font-size: 18px;
  font-weight: 700;
}
.stamp.away {
  opacity: 0.6;
}
.row {
  display: flex;
  gap: 8px;
}
.between {
  align-items: center;
  justify-content: space-between;
}
.act {
  flex: 1;
  height: 36px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  color: #f4f7fc;
  font-weight: 500;
}
.act:hover {
  background: rgba(255, 255, 255, 0.18);
}
.act.primary {
  background: #8ab2ff;
  color: #0a1730;
  font-weight: 600;
}
.act:disabled {
  opacity: 0.4;
  cursor: default;
}
.text {
  padding: 4px 6px;
  color: #f4f7fc;
  font-size: 13px;
}
.bar {
  height: 11px;
  border-radius: 99px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.12);
}
.run {
  --edge-red: #ff6055;
  --edge-blue: #5b8dff;
  --edge-paper: #f4f7fc;
  height: 100%;
  border-radius: 99px;
}
.done {
  display: flex;
  align-items: center;
  gap: 12px;
}
.tick {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: #62dca8;
  color: #0a1424;
}
.swap-enter-active {
  transition: opacity 0.28s 0.14s, transform 0.4s 0.1s var(--ease);
}
.swap-leave-active {
  transition: opacity 0.12s;
}
.swap-enter-from {
  opacity: 0;
  transform: scale(0.96);
}
.swap-leave-to {
  opacity: 0;
}

@media (max-width: 480px) {
  .files button {
    width: 108px;
  }
  .fname {
    white-space: normal;
  }
}

.under {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  margin-top: 20px;
  text-align: center;
}
.under p {
  margin: 0;
  color: var(--c-ink-2);
  font-size: 14px;
  line-height: 1.45;
}
</style>
