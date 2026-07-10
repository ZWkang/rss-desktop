import { MoonIcon } from 'lucide-react';
import type { ReactElement } from 'react';

import { toggleTheme } from '@/actions/theme';
import { Button } from '@/components/ui/button';

export default function ToggleTheme(): ReactElement {
  const toggle = (): void => {
    void toggleTheme().catch((error: unknown) => {
      console.error('切换主题失败：', error);
    });
  };

  return (
    <Button aria-label="切换主题" onClick={toggle} size="icon" variant="ghost">
      <MoonIcon data-icon="inline-start" />
    </Button>
  );
}
