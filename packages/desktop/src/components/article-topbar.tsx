import type { Feed, ReadingEntry, ReadingEntryCommand } from '@agent-collab/contracts';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowRightIcon,
  BookmarkIcon,
  ClockIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  HistoryIcon,
  StarIcon,
  type LucideIcon,
} from 'lucide-react';
import type { MouseEvent, ReactElement } from 'react';

import type { RevisionHistoryMountContract } from '@/components/revision-history-dialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils/tailwind';

export type ArticleTopbarProps = {
  entry: ReadingEntry;
  feed: Feed | null;
  hasNextEntry: boolean;
  isCommandPending: boolean;
  onCommand: (command: ReadingEntryCommand['command']) => void;
  onOpenNext: () => void;
  onOpenExternalLink: (url: string) => void;
  revisionHistory: Pick<RevisionHistoryMountContract, 'onOpenRevisionHistory'>;
};

type IconButtonSpec = {
  command: ReadingEntryCommand['command'];
  ariaLabel: string;
  tooltip: string;
  icon: LucideIcon;
  active: boolean;
  hidden?: boolean;
};

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function ArticleTopbar(props: ArticleTopbarProps): ReactElement {
  const article = props.entry.entry;
  const state = props.entry.state;
  const sourceName = props.feed?.title ?? domainForNullable(article.url) ?? '订阅文章';
  const sourceUrl = props.feed?.siteUrl ?? null;
  const originUrl = article.url;
  const timeLabel = dateTimeFormatter.format(article.publishedAtMs ?? article.createdAtMs);

  // Icon buttons: label reflects the action the click will perform (so tests can find by aria-label).
  // Tooltip (title attr) reflects the current state.
  const iconButtons: IconButtonSpec[] = [
    {
      command: state.isRead ? 'mark-unread' : 'mark-read',
      ariaLabel: state.isRead ? '标记未读' : '标记已读',
      tooltip: state.isRead ? '已读 · U' : '标记已读 · U',
      icon: state.isRead ? EyeOffIcon : EyeIcon,
      active: false,
      hidden: state.isArchived,
    },
    {
      command: state.isStarred ? 'unstar' : 'star',
      ariaLabel: state.isStarred ? '取消收藏' : '收藏',
      tooltip: state.isStarred ? '已收藏 · S' : '收藏 · S',
      icon: StarIcon,
      active: state.isStarred,
    },
    {
      command: state.isSavedForLater ? 'remove-from-later' : 'save-for-later',
      ariaLabel: state.isSavedForLater ? '移出稍后读' : '稍后读',
      tooltip: state.isSavedForLater ? '已加入稍后读 · L' : '稍后读 · L',
      icon: state.isSavedForLater ? BookmarkIcon : ClockIcon,
      active: state.isSavedForLater,
      hidden: state.isArchived,
    },
    {
      command: state.isArchived ? 'unarchive' : 'archive',
      ariaLabel: state.isArchived ? '取消归档' : '归档',
      tooltip: state.isArchived ? '已归档 · E' : '归档 · E',
      icon: state.isArchived ? ArchiveRestoreIcon : ArchiveIcon,
      active: state.isArchived,
    },
  ];

  const nextDisabled = props.isCommandPending || (!props.hasNextEntry && state.isRead);

  const handleOriginClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (originUrl === null) return;
    event.preventDefault();
    props.onOpenExternalLink(originUrl);
  };
  const handleSourceClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (sourceUrl === null) return;
    event.preventDefault();
    props.onOpenExternalLink(sourceUrl);
  };

  return (
    <header className="flex items-center gap-3 border-b px-6 py-2" data-testid="article-topbar">
      <div className="crumb flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden text-xs text-muted-foreground">
        {sourceUrl === null ? (
          <span
            className="min-w-0 shrink truncate font-medium text-primary"
            data-testid="article-topbar-source"
            title={sourceName}
          >
            {sourceName}
          </span>
        ) : (
          <a
            className="min-w-0 shrink truncate font-medium text-primary hover:underline"
            data-testid="article-topbar-source"
            href={sourceUrl}
            onClick={handleSourceClick}
            title={sourceName}
          >
            {sourceName}
          </a>
        )}
        <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-border" />
        <span className="shrink-0 font-mono text-[11px] tracking-tight">{timeLabel}</span>
        {originUrl === null ? null : (
          <>
            <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-border" />
            <a
              className="inline-flex shrink-0 items-center gap-1 hover:text-foreground"
              data-testid="article-topbar-origin"
              href={originUrl}
              onClick={handleOriginClick}
            >
              原文 <ExternalLinkIcon aria-hidden="true" className="size-3" />
            </a>
          </>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          aria-label="查看修订历史"
          onClick={props.revisionHistory.onOpenRevisionHistory}
          size="icon-sm"
          title="查看修订历史"
          variant="ghost"
        >
          <HistoryIcon aria-hidden="true" />
        </Button>
        <span aria-hidden="true" className="mx-1.5 h-3.5 w-px bg-border" />
        {iconButtons.map((spec) =>
          spec.hidden === true ? null : (
            <Button
              aria-label={spec.ariaLabel}
              aria-pressed={spec.active}
              className={cn(spec.active && 'text-primary')}
              disabled={props.isCommandPending}
              key={spec.ariaLabel}
              onClick={() => props.onCommand(spec.command)}
              size="icon-sm"
              title={spec.tooltip}
              variant="ghost"
            >
              {props.isCommandPending ? (
                <Spinner />
              ) : (
                <spec.icon aria-hidden="true" className={cn(spec.active && 'fill-current')} />
              )}
            </Button>
          ),
        )}
        <span aria-hidden="true" className="mx-1.5 h-3.5 w-px bg-border" />
        <Button
          aria-label="下一篇"
          className="h-7 gap-1.5"
          disabled={nextDisabled}
          onClick={props.onOpenNext}
          size="sm"
          title="标记为已读,并跳到下一篇"
        >
          下一篇
          <ArrowRightIcon aria-hidden="true" />
          <kbd
            aria-hidden="true"
            className="ml-1 border-l border-primary-foreground/20 pl-1.5 font-mono text-[10px] opacity-60"
          >
            J
          </kbd>
        </Button>
      </div>
    </header>
  );
}

function domainForNullable(value: string | null): string | null {
  if (value === null) return null;
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}
