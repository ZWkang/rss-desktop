import type { Tag } from '@agent-collab/contracts';
import { TagsIcon } from 'lucide-react';
import { useState, type ReactElement } from 'react';

import { TagManager } from '@/components/tag-manager';
import { TagSelectionList } from '@/components/tag-selection-list';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';

export type TagWorkspaceDialogProps = {
  activeTagIds: readonly string[];
  disabled?: boolean;
  onApply: (tagIds: string[]) => void;
};

export function TagWorkspaceDialog({ activeTagIds, disabled = false, onApply }: TagWorkspaceDialogProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(() => new Set(activeTagIds));

  const receiveTags = (nextTags: Tag[]): void => {
    const availableIds = new Set(nextTags.map((tag) => tag.id));
    setTags(nextTags);
    setSelectedTagIds((current) => new Set([...current].filter((tagId) => availableIds.has(tagId))));
    if (activeTagIds.some((tagId) => !availableIds.has(tagId))) {
      onApply(activeTagIds.filter((tagId) => availableIds.has(tagId)));
    }
  };

  const apply = (): void => {
    onApply([...selectedTagIds].sort());
    setOpen(false);
  };

  return (
    <Dialog
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          setTags(null);
          setSelectedTagIds(new Set(activeTagIds));
        }
      }}
      open={open}
    >
      <DialogTrigger asChild>
        <Button
          aria-label={`标签筛选${activeTagIds.length === 0 ? '' : `，已选 ${activeTagIds.length} 个`}`}
          className="w-full justify-start"
          disabled={disabled}
          size="sm"
          variant={activeTagIds.length === 0 ? 'ghost' : 'secondary'}
        >
          <TagsIcon aria-hidden="true" data-icon="inline-start" />
          标签筛选
          {activeTagIds.length === 0 ? null : (
            <Badge className="ml-auto" variant="outline">
              {activeTagIds.length}
            </Badge>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="grid max-h-[min(720px,calc(100dvh-4rem))] grid-rows-[auto_minmax(0,1fr)_auto] overscroll-contain sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>标签筛选与管理</DialogTitle>
          <DialogDescription>
            多个标签按“同时包含”筛选当前阅读范围或搜索；标签名称与删除约束由本地服务确认。
          </DialogDescription>
        </DialogHeader>
        <ScrollArea className="min-h-0">
          <div className="flex flex-col gap-5 pr-4">
            <section aria-labelledby="tag-filter-title" className="flex flex-col gap-3">
              <div>
                <h2 className="font-medium" id="tag-filter-title">
                  当前筛选
                </h2>
                <p className="text-sm text-muted-foreground">应用后会重新读取当前列表，不恢复或保存范围位置。</p>
              </div>
              {tags === null ? (
                <div className="flex h-28 items-center justify-center gap-2 text-muted-foreground">
                  <Spinner />
                  正在读取标签…
                </div>
              ) : (
                <TagSelectionList
                  onToggle={(tagId, selected) =>
                    setSelectedTagIds((current) => {
                      const next = new Set(current);
                      if (selected) next.add(tagId);
                      else next.delete(tagId);
                      return next;
                    })
                  }
                  selectedTagIds={selectedTagIds}
                  tags={tags}
                />
              )}
            </section>
            <Separator />
            <TagManager onTagsChange={receiveTags} />
          </div>
        </ScrollArea>
        <DialogFooter>
          <Button
            disabled={selectedTagIds.size === 0}
            onClick={() => setSelectedTagIds(new Set())}
            type="button"
            variant="outline"
          >
            清空选择
          </Button>
          <Button disabled={tags === null} onClick={apply} type="button">
            应用筛选
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
