import type { ReadingEntryCommand } from '@agent-collab/contracts';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BookmarkIcon,
  CheckCircleIcon,
  ClockIcon,
  EyeOffIcon,
  MoreHorizontalIcon,
  StarIcon,
  StarOffIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils/tailwind';

export type SelectionActionBarProps = {
  count: number;
  allRead: boolean;
  allStarred: boolean;
  allSaved: boolean;
  allArchived: boolean;
  isBatchCommandPending: boolean;
  onBatchCommand: (command: ReadingEntryCommand['command']) => void;
  onExitSelection: () => void;
  tagAction?: ReactNode;
};

type ActionSpec = {
  command: ReadingEntryCommand['command'];
  label: string;
  icon: LucideIcon;
  active: boolean;
};

export function SelectionActionBar(props: SelectionActionBarProps): ReactElement | null {
  if (props.count <= 0) return null;

  const actions: ActionSpec[] = [
    {
      command: props.allRead ? 'mark-unread' : 'mark-read',
      label: props.allRead ? '标记未读' : '标记已读',
      icon: props.allRead ? EyeOffIcon : CheckCircleIcon,
      active: props.allRead,
    },
    {
      command: props.allStarred ? 'unstar' : 'star',
      label: props.allStarred ? '取消收藏' : '收藏',
      icon: props.allStarred ? StarOffIcon : StarIcon,
      active: props.allStarred,
    },
    {
      command: props.allSaved ? 'remove-from-later' : 'save-for-later',
      label: props.allSaved ? '移出稍后读' : '稍后读',
      icon: props.allSaved ? BookmarkIcon : ClockIcon,
      active: props.allSaved,
    },
    {
      command: props.allArchived ? 'unarchive' : 'archive',
      label: props.allArchived ? '取消归档' : '归档',
      icon: props.allArchived ? ArchiveRestoreIcon : ArchiveIcon,
      active: props.allArchived,
    },
  ];

  return (
    <div
      aria-label="批量操作"
      className={cn(
        'pointer-events-auto absolute bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1',
        'rounded-full border border-border bg-background/95 py-1.5 pl-3.5 pr-1.5 backdrop-blur-md',
        'shadow-[0_20px_44px_-22px_rgb(15_15_13/0.28),0_2px_6px_-2px_rgb(15_15_13/0.08)]',
        'motion-safe:transition-[opacity,transform] motion-safe:duration-150 motion-reduce:duration-0',
      )}
      data-testid="selection-action-bar"
      role="toolbar"
    >
      <span
        className="mr-1 whitespace-nowrap border-r border-border pr-3 text-xs font-medium text-foreground"
        data-testid="selection-action-bar-count"
      >
        已选 <b className="font-semibold text-primary">{props.count}</b> 篇
      </span>
      {actions.map((spec) => (
        <Button
          aria-label={spec.label}
          aria-pressed={spec.active}
          className="h-7 gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs"
          disabled={props.isBatchCommandPending}
          key={spec.command}
          onClick={() => props.onBatchCommand(spec.command)}
          size="sm"
          variant="ghost"
        >
          {props.isBatchCommandPending ? (
            <Spinner />
          ) : (
            <spec.icon aria-hidden="true" className={cn(spec.active && 'fill-current text-primary')} />
          )}
          {spec.label}
        </Button>
      ))}
      {props.tagAction}
      <span aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label="更多批量操作"
            className="rounded-full"
            disabled={props.isBatchCommandPending}
            size="icon-sm"
            variant="ghost"
          >
            <MoreHorizontalIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem
              disabled={props.isBatchCommandPending}
              onSelect={() => props.onBatchCommand('mark-unread')}
            >
              标记未读
            </DropdownMenuItem>
            <DropdownMenuItem disabled={props.isBatchCommandPending} onSelect={() => props.onBatchCommand('unstar')}>
              取消收藏
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={props.isBatchCommandPending}
              onSelect={() => props.onBatchCommand('remove-from-later')}
            >
              移出稍后读
            </DropdownMenuItem>
            <DropdownMenuItem disabled={props.isBatchCommandPending} onSelect={() => props.onBatchCommand('unarchive')}>
              取消归档
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        aria-label="清空选择"
        className="rounded-full"
        disabled={props.isBatchCommandPending}
        onClick={props.onExitSelection}
        size="icon-sm"
        variant="ghost"
      >
        <XIcon aria-hidden="true" />
      </Button>
    </div>
  );
}
