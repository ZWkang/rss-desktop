import { RouterProvider } from '@tanstack/react-router';
import React, { useEffect, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { syncAppearancePreferences } from './actions/appearance';
import { updateAppLanguage } from './actions/language';
import { subscribeToSystemTheme, syncWithLocalTheme } from './actions/theme';
import { Toaster } from './components/ui/sonner';
import { TooltipProvider } from './components/ui/tooltip';
import './localization/i18n';
import { router } from './utils/routes';

export default function App(): ReactElement {
  const { i18n } = useTranslation();

  useEffect(() => {
    const unsubscribeFromSystemTheme = subscribeToSystemTheme();
    try {
      syncAppearancePreferences();
    } catch (error: unknown) {
      console.error('同步外观偏好失败：', error);
      toast.error('外观偏好恢复失败', { description: formatError(error) });
    }

    const synchronizePreferences = async (): Promise<void> => {
      await Promise.all([syncWithLocalTheme(), updateAppLanguage(i18n)]);
    };

    void synchronizePreferences().catch((error: unknown) => {
      console.error('同步桌面偏好失败：', error);
    });

    return unsubscribeFromSystemTheme;
  }, [i18n]);

  return (
    <TooltipProvider>
      <RouterProvider router={router} />
      <Toaster
        closeButton
        duration={3_000}
        offset={{ right: 16, top: 48 }}
        position="top-right"
        toastOptions={{ closeButtonAriaLabel: '关闭提醒' }}
      />
    </TooltipProvider>
  );
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
