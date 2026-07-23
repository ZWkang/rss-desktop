import { MoreHorizontalIcon, PlusIcon } from 'lucide-react';
import type { ReactElement } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Spinner } from '@/components/ui/spinner';

export type SourcesHeaderProps = {
  title: string;
  onAddFeed?: () => void;
  onSelectOpml: () => void;
  onExportOpml: () => void;
  onSelectReadingData: () => void;
  onExportReadingData: () => void;
  isSelectingOpml: boolean;
  isExportingOpml: boolean;
  isSelectingReadingData: boolean;
  isExportingReadingData: boolean;
};

export function SourcesHeader({
  title,
  onAddFeed,
  onSelectOpml,
  onExportOpml,
  onSelectReadingData,
  onExportReadingData,
  isSelectingOpml,
  isExportingOpml,
  isSelectingReadingData,
  isExportingReadingData,
}: SourcesHeaderProps): ReactElement {
  const isAnyPending = isSelectingOpml || isExportingOpml || isSelectingReadingData || isExportingReadingData;

  return (
    <header className="flex min-h-[66px] items-start gap-2 border-b px-5 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Sources</div>
        <h1 className="truncate font-serif text-xl font-semibold tracking-[-0.02em]">{title}</h1>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onAddFeed === undefined ? null : (
          <Button aria-label="添加订阅" onClick={onAddFeed} size="sm">
            <PlusIcon data-icon="inline-start" />
            添加订阅
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button aria-label="数据菜单" disabled={isAnyPending} size="icon-sm" variant="outline">
              {isAnyPending ? <Spinner /> : <MoreHorizontalIcon />}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>订阅源</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={onSelectOpml}>导入 OPML</DropdownMenuItem>
              <DropdownMenuItem onSelect={onExportOpml}>导出 OPML</DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>阅读数据</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={onSelectReadingData}>恢复阅读数据</DropdownMenuItem>
              <DropdownMenuItem onSelect={onExportReadingData}>导出阅读数据</DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
