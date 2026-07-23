import type { Tag } from '@agent-collab/contracts';
import type { ReactElement } from 'react';

import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';

export type TagSelectionListProps = {
  tags: readonly Tag[];
  selectedTagIds: ReadonlySet<string>;
  disabled?: boolean;
  onToggle: (tagId: string, selected: boolean) => void;
};

export function TagSelectionList({
  tags,
  selectedTagIds,
  disabled = false,
  onToggle,
}: TagSelectionListProps): ReactElement {
  if (tags.length === 0) {
    return <p className="rounded-lg border border-dashed p-4 text-center text-muted-foreground">还没有可用标签。</p>;
  }

  return (
    <ScrollArea className="h-52 rounded-lg border">
      <div className="grid gap-px p-1">
        {tags.map((tag) => (
          <label
            className="flex min-h-9 cursor-pointer items-center gap-3 rounded-md px-3 py-2 hover:bg-muted"
            key={tag.id}
          >
            <Checkbox
              aria-label={`选择标签 ${tag.name}`}
              checked={selectedTagIds.has(tag.id)}
              disabled={disabled}
              onCheckedChange={(checked) => onToggle(tag.id, checked === true)}
            />
            <span className="min-w-0 flex-1 truncate">{tag.name}</span>
          </label>
        ))}
      </div>
    </ScrollArea>
  );
}
