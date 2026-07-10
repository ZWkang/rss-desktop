import type { i18n } from 'i18next';

import { LOCAL_STORAGE_KEYS } from '@/constants';

export async function setAppLanguage(language: string, instance: i18n): Promise<void> {
  localStorage.setItem(LOCAL_STORAGE_KEYS.LANGUAGE, language);
  await instance.changeLanguage(language);
  document.documentElement.lang = language;
}

export async function updateAppLanguage(instance: i18n): Promise<void> {
  const localLanguage = localStorage.getItem(LOCAL_STORAGE_KEYS.LANGUAGE);
  if (localLanguage === null) {
    document.documentElement.lang = instance.language;
    return;
  }

  await instance.changeLanguage(localLanguage);
  document.documentElement.lang = localLanguage;
}
