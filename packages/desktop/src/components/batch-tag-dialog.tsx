import type { EntryTagCommandResponse, Tag } from '@agent-collab/contracts';
import { RotateCcwIcon, TagsIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

import { commandEntryTagsBatch as commandEntryTagsBatchAction, listTags as listTagsAction } from '@/actions/tag';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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

export type BatchTagDialogProps = {
  entryIds: readonly string[];
  trigger?: ReactElement;
  loadTags?: typeof listTagsAction;
  commandBatch?: typeof commandEntryTagsBatchAction;
  onConfirmed?: (result: EntryTagCommandResponse['data']) => void;
};

export function BatchTagDialog({
  entryIds,
  trigger,
  loadTags = listTagsAction,
  commandBatch = commandEntryTagsBatchAction,
  onConfirmed,
}: BatchTagDialogProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState<'add' | 'remove' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [failureStage, setFailureStage] = useState<'load' | 'mutation' | null>(null);
  const requestVersionRef = useRef(0);
  const activeEntryIdsKeyRef = useRef('');
  const entryIdsKey = JSON.stringify([...entryIds].sort());

  const load = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;
    setLoading(true);
    setFailure(null);
    setFailureStage(null);
    try {
      const nextTags = await loadTags();
      if (version === requestVersionRef.current) setTags(nextTags);
    } catch (error) {
      if (version === requestVersionRef.current) {
        setFailure(tagErrorMessage(error));
        setFailureStage('load');
      }
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, [loadTags]);

  useEffect(() => {
    if (!open) return;
    if (activeEntryIdsKeyRef.current !== entryIdsKey) {
      activeEntryIdsKeyRef.current = entryIdsKey;
      setSelectedTagIds(new Set());
      setPending(null);
    }
    void load();
    return () => {
      requestVersionRef.current += 1;
    };
  }, [entryIdsKey, load, open]);

  const submit = async (command: 'add' | 'remove'): Promise<void> => {
    if (entryIds.length === 0 || selectedTagIds.size === 0 || pending !== null) return;
    const version = ++requestVersionRef.current;
    setPending(command);
    setFailure(null);
    setFailureStage(null);
    try {
      const result = await commandBatch({ entryIds: [...entryIds], tagIds: [...selectedTagIds], command });
      if (version !== requestVersionRef.current) return;
      onConfirmed?.(result);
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
          <Button disabled={entryIds.length === 0} variant="outline">
            <TagsIcon />
            批量标签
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
          <DialogTitle>批量整理标签</DialogTitle>
          <DialogDescription>只处理当前明确选择的 {entryIds.length} 篇文章；任一目标无效会整批失败。</DialogDescription>
        </DialogHeader>
        {failure !== null ? (
          <Alert variant="destructive">
            <AlertTitle>批量标签修改失败</AlertTitle>
            <AlertDescription>{failure}</AlertDescription>
            {failureStage === 'load' ? (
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
            disabled={entryIds.length === 0 || selectedTagIds.size === 0 || pending !== null}
            onClick={() => void submit('remove')}
            variant="outline"
          >
            {pending === 'remove' ? <Spinner /> : null}
            批量移除
          </Button>
          <Button
            disabled={entryIds.length === 0 || selectedTagIds.size === 0 || pending !== null}
            onClick={() => void submit('add')}
          >
            {pending === 'add' ? <Spinner /> : null}
            批量添加
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
