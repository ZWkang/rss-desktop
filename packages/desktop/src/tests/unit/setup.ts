import '@testing-library/jest-dom';
import '@/localization/i18n';

Object.defineProperty(window, 'agentCollab', {
  configurable: true,
  value: {
    platform: process.platform,
  } satisfies AgentCollabDesktopBridge,
});
