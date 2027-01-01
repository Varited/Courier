<script setup lang="ts">
import { computed, useId } from 'vue';

const props = defineProps<{ label: string; options: { value: string; label: string }[] }>();
const model = defineModel<string>({ required: true });
const name = useId();
const index = computed(() => props.options.findIndex((o) => o.value === model.value));
</script>

<template>
  <fieldset class="seg" :style="{ '--n': options.length, '--i': index }">
    <legend class="visually-hidden">{{ label }}</legend>
    <span class="thumb" aria-hidden="true" />
    <label v-for="o in options" :key="o.value" :class="{ on: o.value === model }">
      <input v-model="model" type="radio" :name="name" :value="o.value" class="visually-hidden" />
      {{ o.label }}
    </label>
  </fieldset>
</template>

<style scoped>
.seg {
  position: relative;
  display: inline-grid;
  grid-template-columns: repeat(var(--n), 1fr);
  max-width: 100%;
  margin: 0;
  padding: 3px;
  border: 0;
  border-radius: 999px;
  background: var(--c-fill);
}
.thumb {
  position: absolute;
  inset: 3px auto 3px 3px;
  width: calc((100% - 6px) / var(--n));
  border-radius: 999px;
  background: var(--c-raised);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.16);
  transform: translateX(calc(100% * var(--i)));
  transition: transform 0.4s var(--ease);
}
.dark .thumb {
  background: #636366;
}
label {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 38px;
  padding: 0 18px;
  border-radius: 999px;
  color: var(--c-ink);
  font-size: 14px;
  line-height: 1.2;
  text-align: center;
  white-space: nowrap;
  cursor: pointer;
}
label.on {
  font-weight: 500;
}
label:has(:focus-visible) {
  outline: 3px solid var(--c-action);
}
@media (max-width: 480px) {
  label {
    padding: 0 12px;
    font-size: 13px;
  }
}
</style>
