<script setup lang="ts">
/* The name checks from src/lib/transfer/firewall.ts. Keep the two in step. */
import { computed, ref } from 'vue';
import Icon from './Icon.vue';
import Segmented from './Segmented.vue';

const words = (list: string) => new Set(list.split(' '));
const PROGRAMS = words('exe msi msp com scr pif cpl dll sys drv app dmg pkg deb rpm apk dex jar class elf so dylib lnk url reg hta');
const SCRIPTS = words('bat cmd ps1 psm1 vbs vbe js jse wsf wsh sh bash zsh fish py rb pl php macro');
const MACROS = words('docm xlsm pptm dotm xltm');
const HARMLESS = words('pdf doc docx xls xlsx ppt pptx txt jpg jpeg png gif mp4 mp3 zip');
const ALWAYS_BLOCK = words('lnk scr pif hta');

const samples = ['invoice.pdf.exe', 'setup.exe', 'budget.xlsm', 'holiday.jpg'];
const policies = [
  { value: 'strict', label: 'Strict' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'off', label: 'Off' },
];
const name = ref(samples[0]);
const policy = ref('balanced');

const scan = computed(() => {
  const parts = name.value.trim().toLowerCase().split('.');
  const ext = parts.length > 1 && (parts.length > 2 || parts[0]) ? parts[parts.length - 1] : '';
  const before = parts.length > 2 ? parts[parts.length - 2] : '';
  if ((PROGRAMS.has(ext) || SCRIPTS.has(ext)) && HARMLESS.has(before))
    return { level: 'block', why: `A .${ext} file dressed up as a .${before}.` };
  if (PROGRAMS.has(ext))
    return { level: ALWAYS_BLOCK.has(ext) ? 'block' : 'warn', why: `.${ext} files can run on your device.` };
  if (SCRIPTS.has(ext)) return { level: 'warn', why: `.${ext} scripts can run commands on your device.` };
  if (MACROS.has(ext)) return { level: 'warn', why: `.${ext} documents can carry macros.` };
  return { level: 'safe', why: 'Nothing suspicious in the name.' };
});
const verdict = computed(() => {
  const { level, why } = scan.value;
  if (level === 'safe') return { tone: 'ok', icon: 'check', title: 'Safe', why };
  const blocked = policy.value !== 'off' && (level === 'block' || policy.value === 'strict');
  return blocked
    ? { tone: 'bad', icon: 'cross', title: 'Blocked', why }
    : { tone: 'warn', icon: 'alert', title: 'Allowed, with a warning', why };
});
</script>

<template>
  <div class="check">
    <label class="field">
      <span>File name</span>
      <input v-model="name" type="text" spellcheck="false" autocomplete="off" autocapitalize="off" maxlength="80" />
    </label>
    <div class="samples">
      <button v-for="s in samples" :key="s" type="button" :aria-pressed="name === s" @click="name = s">{{ s }}</button>
    </div>
    <Segmented v-model="policy" label="File firewall" :options="policies" />
    <div class="verdict" :class="verdict.tone" aria-live="polite">
      <span class="badge"><Icon :name="verdict.icon" :size="22" /></span>
      <span><b>{{ verdict.title }}</b><small>{{ verdict.why }}</small></span>
    </div>
  </div>
</template>

<style scoped>
.check {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 14px;
}
.field {
  width: 100%;
  color: var(--c-ink-2);
  font-size: 13px;
}
.field span {
  display: block;
  margin-bottom: 6px;
}
input[type='text'] {
  width: 100%;
  height: 48px;
  padding: 0 16px;
  border: 1px solid var(--vp-c-border);
  border-radius: 13px;
  background: var(--c-page);
  color: var(--c-ink);
  font-family: var(--vp-font-family-mono);
  font-size: 16px;
}
.samples {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.samples button {
  min-height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  background: var(--c-fill);
  color: var(--c-ink);
  font-size: 13px;
}
.samples button[aria-pressed='true'] {
  background: var(--c-ink);
  color: var(--c-page);
}
.verdict {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  margin-top: 6px;
}
.badge {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  background: color-mix(in srgb, currentColor 14%, transparent);
}
.ok .badge,
.ok b {
  color: var(--c-ok);
}
.warn .badge,
.warn b {
  color: var(--c-warn);
}
.bad .badge,
.bad b {
  color: var(--c-red);
}
b,
small {
  display: block;
  line-height: 1.4;
}
b {
  font-size: 17px;
  font-weight: 600;
}
small {
  color: var(--c-ink-2);
  font-size: 14px;
}
</style>
