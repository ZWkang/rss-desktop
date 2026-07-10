import { RouterProvider } from '@tanstack/react-router';
import React, { useEffect, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';

import { updateAppLanguage } from './actions/language';
import { syncWithLocalTheme } from './actions/theme';
import './localization/i18n';
import { router } from './utils/routes';

export default function App(): ReactElement {
  const { i18n } = useTranslation();

  useEffect(() => {
    const synchronizePreferences = async (): Promise<void> => {
      await Promise.all([syncWithLocalTheme(), updateAppLanguage(i18n)]);
    };

    void synchronizePreferences().catch((error: unknown) => {
      console.error('同步桌面偏好失败：', error);
    });
  }, [i18n]);

  return <RouterProvider router={router} />;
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
