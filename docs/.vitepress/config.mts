import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Courier',
  description: 'Send files to people you know.',
  base: '/Courier/',
  cleanUrls: true,
  lastUpdated: true,

  head: [
    ['link', { rel: 'icon', type: 'image/png', href: '/Courier/logo.png' }],
    ['meta', { name: 'theme-color', content: '#ffffff', media: '(prefers-color-scheme: light)' }],
    ['meta', { name: 'theme-color', content: '#000000', media: '(prefers-color-scheme: dark)' }],
  ],

  markdown: {
    theme: { light: 'github-light', dark: 'github-dark' },
  },

  themeConfig: {
    logo: {
      src: '/assets/plane.png',
      alt: 'Courier',
    },
    siteTitle: 'Courier',

    search: {
      provider: 'local',
    },

    nav: [
      { text: 'Guide', link: '/guide/', activeMatch: '/guide/' },
      { text: 'Developers', link: '/dev/architecture', activeMatch: '/dev/' },
      { text: 'Download', link: '/releases' },
    ],

    sidebar: {
      '/guide/': [
        {
          text: 'Get started',
          items: [
            { text: 'Overview', link: '/guide/' },
            { text: 'Quick start', link: '/guide/getting-started' },
          ],
        },
        {
          text: 'Use Courier',
          items: [
            { text: 'The floating pill', link: '/guide/floating-pill' },
            { text: 'Sending and receiving', link: '/guide/sending-and-receiving' },
            { text: 'Delivery routes', link: '/guide/hybrid-delivery' },
            { text: 'Accounts and connections', link: '/guide/accounts-and-connections' },
            { text: 'App and settings', link: '/guide/app-and-settings' },
          ],
        },
        {
          text: 'Trust',
          items: [
            { text: 'File safety', link: '/guide/file-safety' },
            { text: 'Privacy and security', link: '/guide/privacy-and-security' },
          ],
        },
        {
          text: 'Help',
          items: [{ text: 'Troubleshooting', link: '/guide/troubleshooting' }],
        },
      ],
      '/dev/': [
        {
          text: 'Understand',
          items: [
            { text: 'Architecture', link: '/dev/architecture' },
            { text: 'Desktop shell', link: '/dev/desktop-shell' },
            { text: 'Frontend and pill', link: '/dev/frontend' },
            { text: 'Server and signaling', link: '/dev/backend' },
            { text: 'Transfer engine', link: '/dev/transfer-engine' },
          ],
        },
        {
          text: 'Reference',
          items: [
            { text: 'API reference', link: '/dev/api' },
            { text: 'Contracts', link: '/dev/contracts' },
            { text: 'Configuration', link: '/dev/configuration' },
          ],
        },
        {
          text: 'Run it',
          items: [{ text: 'Self-hosting', link: '/dev/self-hosting' }],
        },
      ],
    },

    outline: { level: [2, 3], label: 'On this page' },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/Varited/Courier' },
    ],

    editLink: {
      pattern: 'https://github.com/Varited/Courier/edit/main/docs/:path',
      text: 'Edit this page on GitHub',
    },
  },
});
