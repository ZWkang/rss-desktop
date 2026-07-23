import type { EntryTagCommandResponse, EntryTagItem, Tag } from '@agent-collab/contracts';
import { RotateCcwIcon, TagsIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

import {
  commandEntryTags as commandEntryTagsAction,
  listEntryTags as listEntryTagsAction,
  listTags as listTagsAction,
} from '@/actions/tag';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Spinner } from '@/components/ui/spinner';
import { TagSelectionList } from '@/components/tag-selection-list';
import { tagErrorMessage } from '@/components/tag-component-utils';

export function EntryTagBadges({ items }: { items: readonly EntryTagItem[] }): ReactElement {
  return (
    <div aria-label="文章标签" className="flex min-w-0 flex-wrap gap-1">
      {items.length === 0 ? (
        <span className="text-muted-foreground">暂无标签</span>
      ) : (
        items.map((item) => (
          <Badge className="max-w-full" key={item.tag.id} variant="outline">
            <span className="min-w-0 truncate" title={item.tag.name}>
              {item.tag.name}
            </span>
          </Badge>
        ))
      )}
    </div>
  );
}

export type EntryTagPickerProps = {
  entryId: string;
  trigger?: ReactElement;
  loadTags?: typeof listTagsAction;
  loadEntryTags?: typeof listEntryTagsAction;
  commandEntryTags?: typeof commandEntryTagsAction;
  onConfirmed?: (result: EntryTagCommandResponse['data']) => void;
};

export function EntryTagPicker({
  entryId,
  trigger,
  loadTags = listTagsAction,
  loadEntryTags = listEntryTagsAction,
  commandEntryTags = commandEntryTagsAction,
  onConfirmed,
}: EntryTagPickerProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [tags, setTags] = useState<Tag[]>([]);
  const [items, setItems] = useState<EntryTagItem[] | null>(null);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<'add' | 'remove' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [failureStage, setFailureStage] = useState<'load' | 'mutation' | 'refresh' | null>(null);
  const requestVersionRef = useRef(0);
  const activeEntryIdRef = useRef('');

  const load = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;
    if (activeEntryIdRef.current !== entryId) {
      activeEntryIdRef.current = entryId;
      setItems(null);
      setTags([]);
      setSelectedTagIds(new Set());
      setPending(null);
    }
    setLoading(true);
    setFailure(null);
    setFailureStage(null);
    try {
      const [nextTags, nextItems] = await Promise.all([loadTags(), loadEntryTags(entryId)]);
      if (version !== requestVersionRef.current) return;
      setTags(nextTags);
      setItems(nextItems);
      setSelectedTagIds(new Set());
    } catch (error) {
      if (version === requestVersionRef.current) {
        setFailure(tagErrorMessage(error));
        setFailureStage('load');
      }
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, [entryId, loadEntryTags, loadTags]);

  useEffect(() => {
    void load();
    return () => {
      requestVersionRef.current += 1;
    };
  }, [load]);

  useEffect(() => {
    if (open) void load();
  }, [load, open]);

  const submit = async (command: 'add' | 'remove'): Promise<void> => {
    if (selectedTagIds.size === 0 || pending !== null) return;
    const version = ++requestVersionRef.current;
    setPending(command);
    setFailure(null);
    setFailureStage(null);
    try {
      const result = await commandEntryTags(entryId, { tagIds: [...selectedTagIds], command });
      onConfirmed?.(result);
      let confirmed: EntryTagItem[];
      try {
        confirmed = await loadEntryTags(entryId);
      } catch (error) {
        if (version === requestVersionRef.current) {
          setFailure(`标签命令已提交，但重新读取失败：${tagErrorMessage(error)}`);
          setFailureStage('refresh');
        }
        return;
      }
      if (version !== requestVersionRef.current) return;
      setItems(confirmed);
      setSelectedTagIds(new Set());
      setOpen(false);
    } catch (error) {
      if (version === requestVersionRef.current) {
        setFailure(tagErrorMessage(error));
        setFailureStage('mutation');
      }
    } finally {
      if (version === requestVersionRef.current) setPending(null);
    }
  };

  return (
    <div className="grid gap-2">
      {loading && items === null ? (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Spinner />
          正在读取文章标签
        </div>
      ) : failure !== null && items === null ? (
        <Alert variant="destructive">
          <AlertTitle>文章标签读取失败</AlertTitle>
          <AlertDescription>{failure}</AlertDescription>
          <Button className="mt-2" onClick={() => void load()} size="sm" variant="outline">
            <RotateCcwIcon />
            重试
          </Button>
        </Alert>
      ) : (
        <EntryTagBadges items={items ?? []} />
      )}
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && pending !== null) return;
          setOpen(nextOpen);
          if (!nextOpen) {
            requestVersionRef.current += 1;
          }
        }}
      >
        <DialogTrigger asChild>
          {trigger ?? (
            <Button size="sm" variant="outline">
              <TagsIcon />
              管理文章标签
            </Button>
          )}
        </DialogTrigger>
        <DialogContent
          onEscapeKeyDown={(event) => {
            if (pending !== null) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (pending !== null) event.preventDefault();
          }}
          showCloseButton={pending === null}
        >
          <DialogHeader>
            <DialogTitle>管理文章标签</DialogTitle>
            <DialogDescription>明确选择标签后，整组添加或移除会作为一次原子命令提交。</DialogDescription>
          </DialogHeader>
          {failure !== null ? (
            <Alert variant="destructive">
              <AlertTitle>文章标签修改失败</AlertTitle>
              <AlertDescription>{failure}</AlertDescription>
              {failureStage === 'load' || failureStage === 'refresh' ? (
                <Button className="mt-2" onClick={() => void load()} size="sm" variant="outline">
                  <RotateCcwIcon />
                  重新读取
                </Button>
              ) : null}
            </Alert>
          ) : null}
          {loading ? (
            <div className="flex h-52 items-center justify-center gap-2 text-muted-foreground">
              <Spinner />
              正在读取标签
            </div>
          ) : (
            <TagSelectionList
              disabled={pending !== null}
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
          <DialogFooter>
            <Button
              disabled={selectedTagIds.size === 0 || pending !== null}
              onClick={() => void submit('remove')}
              variant="outline"
            >
              {pending === 'remove' ? <Spinner /> : null}
              移除所选
            </Button>
            <Button disabled={selectedTagIds.size === 0 || pending !== null} onClick={() => void submit('add')}>
              {pending === 'add' ? <Spinner /> : null}
              添加所选
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
