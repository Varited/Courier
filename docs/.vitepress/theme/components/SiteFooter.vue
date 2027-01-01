<script setup lang="ts">
import { withBase } from 'vitepress';

const repo = 'https://github.com/Varited/Courier';
const columns = [
  {
    title: 'Use Courier',
    links: [
      ['Download', '/releases'],
      ['Quick start', '/guide/getting-started'],
      ['The floating pill', '/guide/floating-pill'],
      ['Troubleshooting', '/guide/troubleshooting'],
    ],
  },
  {
    title: 'Trust',
    links: [
      ['Privacy and security', '/guide/privacy-and-security'],
      ['File safety', '/guide/file-safety'],
      ['Delivery routes', '/guide/hybrid-delivery'],
    ],
  },
  {
    title: 'Build',
    links: [
      ['Architecture', '/dev/architecture'],
      ['API reference', '/dev/api'],
      ['Self-hosting', '/dev/self-hosting'],
      ['Source on GitHub', repo],
    ],
  },
];
const team = [
  ['Motocite', 'https://github.com/cmg-official'],
  ['Tanaymetry', 'https://github.com/tanaymetry'],
  ['UnaverageDeveloper', 'https://github.com/unaveragedeveloper'],
];
const href = (to: string) => (to.startsWith('http') ? to : withBase(to));
</script>

<template>
  <footer class="footer">
    <div class="inner">
      <nav class="columns" aria-label="Footer">
        <div v-for="column in columns" :key="column.title">
          <h2>{{ column.title }}</h2>
          <ul>
            <li v-for="[text, to] in column.links" :key="to"><a :href="href(to)">{{ text }}</a></li>
          </ul>
        </div>
      </nav>
      <div class="base">
        <p>
          Built by
          <template v-for="([name, url], i) in team" :key="name"
            ><a :href="url">{{ name }}</a
            >{{ i === 0 ? ', ' : i === 1 ? ' and ' : '.' }}</template
          >
        </p>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.footer {
  background: var(--c-tile);
  color: var(--c-ink-2);
  font-size: 13px;
}
.inner {
  max-width: 1080px;
  margin: 0 auto;
  padding: 48px 24px 32px;
}
.columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 32px 24px;
}
h2 {
  margin-bottom: 6px;
  color: var(--c-ink);
  font-size: 13px;
  font-weight: 600;
}
li a {
  display: inline-block;
  padding: 5px 0;
}
a:hover {
  color: var(--c-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.base {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 24px;
  margin-top: 36px;
  padding-top: 20px;
  border-top: 1px solid var(--c-line);
}
.base a {
  color: var(--c-ink);
}
</style>
