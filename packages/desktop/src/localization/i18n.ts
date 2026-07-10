import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

void i18n.use(initReactI18next).init({
  lng: 'zh-CN',
  fallbackLng: 'zh-CN',
  resources: {
    'zh-CN': {
      translation: {
        appName: 'Agent Collab',
        foundation: '仓库骨架',
        statusReady: '基础层已就绪',
        statusPending: '协作能力尚未接入',
      },
    },
    en: {
      translation: {
        appName: 'Agent Collab',
        foundation: 'Repository foundation',
        statusReady: 'Foundation ready',
        statusPending: 'Collaboration capabilities are not connected yet',
      },
    },
  },
  interpolation: { escapeValue: false },
});

export default i18n;
