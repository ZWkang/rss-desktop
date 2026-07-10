import { MinusIcon, SquareIcon, XIcon } from 'lucide-react';
import type { ReactElement } from 'react';

import { closeWindow, maximizeWindow, minimizeWindow } from '@/actions/window';
import { cn } from '@/utils/tailwind';

type WindowControlsProps = {
  className?: string;
};

function runWindowAction(action: () => Promise<void>, label: string): void {
  void action().catch((error: unknown) => {
    console.error(`${label}失败：`, error);
  });
}

export default function WindowControls({ className }: WindowControlsProps): ReactElement {
  return (
    <div
      aria-label="窗口控制"
      className={cn('window-controls no-drag flex h-10 items-stretch', className)}
      role="group"
    >
      <button
        aria-label="最小化"
        className="grid w-11 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={() => runWindowAction(minimizeWindow, '最小化窗口')}
        type="button"
      >
        <MinusIcon className="size-4" />
      </button>
      <button
        aria-label="最大化"
        className="grid w-11 place-items-center text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={() => runWindowAction(maximizeWindow, '调整窗口')}
        type="button"
      >
        <SquareIcon className="size-3.5" />
      </button>
      <button
        aria-label="关闭"
        className="grid w-11 place-items-center text-muted-foreground hover:bg-destructive hover:text-white"
        onClick={() => runWindowAction(closeWindow, '关闭窗口')}
        type="button"
      >
        <XIcon className="size-4" />
      </button>
    </div>
  );
}
