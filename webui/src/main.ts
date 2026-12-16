import { createApp } from 'vue';
import './style.css';
import App from './App.vue';
import { initTheme } from './composables/useTheme';
import { initI18n } from './i18n';

initTheme();
initI18n();
createApp(App).mount('#app');
