import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import Layout from './Layout.vue';
import DocCards from './components/DocCards.vue';
import FileCheck from './components/FileCheck.vue';
import HomePage from './components/HomePage.vue';
import PillDemo from './components/PillDemo.vue';
import ReleasesList from './components/ReleasesList.vue';
import RouteExplorer from './components/RouteExplorer.vue';
import StateMachine from './components/StateMachine.vue';
import './custom.css';

export default {
  extends: DefaultTheme,
  Layout,
  enhanceApp({ app }) {
    app.component('DocCards', DocCards);
    app.component('FileCheck', FileCheck);
    app.component('HomePage', HomePage);
    app.component('PillDemo', PillDemo);
    app.component('ReleasesList', ReleasesList);
    app.component('RouteExplorer', RouteExplorer);
    app.component('StateMachine', StateMachine);
  },
} satisfies Theme;
