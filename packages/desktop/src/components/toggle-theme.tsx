import { MoonIcon } from 'lucide-react';
import type { ReactElement } from 'react';

import { toggleTheme } from '@/actions/theme';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export default function ToggleTheme(): ReactElement {
  const toggle = (): void => {
    void toggleTheme().catch((error: unknown) => {
      console.error('切换主题失败：', error);
    });
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button aria-label="切换主题" onClick={toggle} size="icon" variant="ghost">
          <MoonIcon aria-hidden="true" data-icon="inline-start" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">切换主题</TooltipContent>
    </Tooltip>
  );
}
