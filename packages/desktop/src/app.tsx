import { RouterProvider } from '@tanstack/react-router';
import React, { useEffect, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';

import { updateAppLanguage } from './actions/language';
import { subscribeToSystemTheme, syncWithLocalTheme } from './actions/theme';
import { Toaster } from './components/ui/sonner';
import './localization/i18n';
import { router } from './utils/routes';

export default function App(): ReactElement {
  const { i18n } = useTranslation();

  useEffect(() => {
    const unsubscribeFromSystemTheme = subscribeToSystemTheme();
    const synchronizePreferences = async (): Promise<void> => {
      await Promise.all([syncWithLocalTheme(), updateAppLanguage(i18n)]);
    };

    void synchronizePreferences().catch((error: unknown) => {
      console.error('同步桌面偏好失败：', error);
    });

    return unsubscribeFromSystemTheme;
  }, [i18n]);

  return (
    <>
      <RouterProvider router={router} />
      <Toaster
        closeButton
        duration={3_000}
        offset={{ right: 16, top: 48 }}
        position="top-right"
        toastOptions={{ closeButtonAriaLabel: '关闭提醒' }}
      />
    </>
  );
}

const container = document.getElementById('app');
if (container === null) {
  throw new Error('Root element with id "app" not found.');
}

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
