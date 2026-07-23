import type { Tag } from '@agent-collab/contracts';
import { CheckIcon, PencilIcon, PlusIcon, RotateCcwIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

import {
  createTag as createTagAction,
  deleteTag as deleteTagAction,
  listTags as listTagsAction,
  renameTag as renameTagAction,
} from '@/actions/tag';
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
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { sortTagsByName, tagErrorMessage } from '@/components/tag-component-utils';

export type TagManagerProps = {
  loadTags?: typeof listTagsAction;
  createTag?: typeof createTagAction;
  renameTag?: typeof renameTagAction;
  deleteTag?: typeof deleteTagAction;
  onTagsChange?: (tags: Tag[]) => void;
};

export function TagManager({
  loadTags = listTagsAction,
  createTag = createTagAction,
  renameTag = renameTagAction,
  deleteTag = deleteTagAction,
  onTagsChange,
}: TagManagerProps): ReactElement {
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<string | null>(null);
  const [mutationFailure, setMutationFailure] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const loadVersionRef = useRef(0);
  const onTagsChangeRef = useRef(onTagsChange);
  onTagsChangeRef.current = onTagsChange;

  const load = useCallback(async (): Promise<void> => {
    const version = ++loadVersionRef.current;
    setLoading(true);
    setLoadFailure(null);
    try {
      const nextTags = await loadTags();
      if (version === loadVersionRef.current) {
        setTags(nextTags);
        onTagsChangeRef.current?.(nextTags);
      }
    } catch (error) {
      if (version === loadVersionRef.current) setLoadFailure(tagErrorMessage(error));
    } finally {
      if (version === loadVersionRef.current) setLoading(false);
    }
  }, [loadTags]);

  useEffect(() => {
    void load();
    return () => {
      loadVersionRef.current += 1;
    };
  }, [load]);

  const submitCreate = async (): Promise<void> => {
    if (newName.length === 0 || tags === null || loading || pending !== null) return;
    loadVersionRef.current += 1;
    setLoading(false);
    setLoadFailure(null);
    setPending('create');
    setMutationFailure(null);
    try {
      const confirmed = await createTag({ name: newName });
      const nextTags = sortTagsByName([...(tags ?? []), confirmed]);
      setTags(nextTags);
      onTagsChangeRef.current?.(nextTags);
      setNewName('');
    } catch (error) {
      setMutationFailure(tagErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  const submitRename = async (tag: Tag): Promise<void> => {
    if (editingName.length === 0 || pending !== null) return;
    loadVersionRef.current += 1;
    setLoading(false);
    setLoadFailure(null);
    setPending(tag.id);
    setMutationFailure(null);
    try {
      const confirmed = await renameTag(tag.id, { name: editingName, expectedVersion: tag.version });
      const nextTags = sortTagsByName((tags ?? []).map((item) => (item.id === tag.id ? confirmed : item)));
      setTags(nextTags);
      onTagsChangeRef.current?.(nextTags);
      setEditingTagId(null);
      setEditingName('');
    } catch (error) {
      setMutationFailure(tagErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  const remove = async (tag: Tag): Promise<void> => {
    if (pending !== null) return;
    loadVersionRef.current += 1;
    setLoading(false);
    setLoadFailure(null);
    setPending(tag.id);
    setMutationFailure(null);
    try {
      await deleteTag(tag.id, { expectedVersion: tag.version });
    } finally {
      setPending(null);
    }
  };

  return (
    <section aria-labelledby="tag-manager-title" className="grid gap-3">
      <div>
        <h2 className="font-medium" id="tag-manager-title">
          标签管理
        </h2>
        <p className="text-muted-foreground">标签名称会由本地服务统一规范化并检查重名。</p>
      </div>

      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submitCreate();
        }}
      >
        <Input
          aria-label="新标签名称"
          autoComplete="off"
          disabled={tags === null || loading || pending !== null}
          name="new-tag-name"
          onChange={(event) => setNewName(event.currentTarget.value)}
          placeholder="输入标签名称…"
          value={newName}
        />
        <Button disabled={newName.length === 0 || tags === null || loading || pending !== null} type="submit">
          {pending === 'create' ? <Spinner /> : <PlusIcon />}
          创建
        </Button>
      </form>

      {loadFailure !== null ? (
        <Alert variant="destructive">
          <AlertTitle>标签读取失败</AlertTitle>
          <AlertDescription>{loadFailure}</AlertDescription>
          <Button className="mt-2" onClick={() => void load()} size="sm" variant="outline">
            <RotateCcwIcon />
            重试
          </Button>
        </Alert>
      ) : null}
      {mutationFailure !== null ? (
        <Alert variant="destructive">
          <AlertTitle>标签修改失败</AlertTitle>
          <AlertDescription>{mutationFailure}</AlertDescription>
        </Alert>
      ) : null}

      {loading && tags === null ? (
        <div className="flex min-h-24 items-center justify-center gap-2 text-muted-foreground">
          <Spinner />
          正在读取标签
        </div>
      ) : tags?.length === 0 ? (
        <p className="rounded-lg border border-dashed p-5 text-center text-muted-foreground">
          暂无标签。创建第一个标签后即可整理文章。
        </p>
      ) : (
        <div className="grid gap-1">
          {tags?.map((tag) => (
            <div className="flex min-h-10 items-center gap-2 rounded-lg border px-3 py-2" key={tag.id}>
              {editingTagId === tag.id ? (
                <>
                  <Input
                    aria-label={`重命名 ${tag.name}`}
                    autoFocus
                    autoComplete="off"
                    disabled={pending !== null}
                    name={`rename-tag-${tag.id}`}
                    onChange={(event) => setEditingName(event.currentTarget.value)}
                    value={editingName}
                  />
                  <Button
                    aria-label={`保存 ${tag.name}`}
                    disabled={editingName.length === 0 || pending !== null}
                    onClick={() => void submitRename(tag)}
                    size="icon-sm"
                  >
                    {pending === tag.id ? <Spinner /> : <CheckIcon />}
                  </Button>
                  <Button
                    aria-label={`取消重命名 ${tag.name}`}
                    disabled={pending !== null}
                    onClick={() => setEditingTagId(null)}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <XIcon />
                  </Button>
                </>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                  <Button
                    aria-label={`重命名 ${tag.name}`}
                    disabled={pending !== null}
                    onClick={() => {
                      setEditingTagId(tag.id);
                      setEditingName(tag.name);
                      setMutationFailure(null);
                    }}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <PencilIcon />
                  </Button>
                  <TagDeleteDialog
                    disabled={pending !== null && pending !== tag.id}
                    isDeleting={pending === tag.id}
                    onConfirm={async () => {
                      await remove(tag);
                    }}
                    onDeleted={() => {
                      const nextTags = (tags ?? []).filter((item) => item.id !== tag.id);
                      setTags(nextTags);
                      onTagsChangeRef.current?.(nextTags);
                    }}
                    tag={tag}
                  />
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function TagDeleteDialog({
  disabled,
  isDeleting,
  onConfirm,
  onDeleted,
  tag,
}: {
  disabled: boolean;
  isDeleting: boolean;
  onConfirm: () => Promise<void>;
  onDeleted: () => void;
  tag: Tag;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const submit = async (): Promise<void> => {
    if (isDeleting) return;
    setFailure(null);
    try {
      await onConfirm();
      setOpen(false);
      onDeleted();
    } catch (error) {
      setFailure(tagErrorMessage(error));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isDeleting) return;
        setOpen(nextOpen);
        if (nextOpen) setFailure(null);
      }}
    >
      <DialogTrigger asChild>
        <Button aria-label={`删除 ${tag.name}`} disabled={disabled || isDeleting} size="icon-sm" variant="destructive">
          <Trash2Icon />
        </Button>
      </DialogTrigger>
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (isDeleting) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (isDeleting) event.preventDefault();
        }}
        showCloseButton={!isDeleting}
      >
        <DialogHeader>
          <DialogTitle>删除标签“{tag.name}”</DialogTitle>
          <DialogDescription>
            删除后无法恢复；如果文章或 Feed 默认项仍在引用该标签，本地服务会阻止删除并返回引用数。
          </DialogDescription>
        </DialogHeader>
        {failure === null ? null : (
          <Alert variant="destructive">
            <AlertTitle>标签删除失败</AlertTitle>
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button disabled={isDeleting} onClick={() => setOpen(false)} type="button" variant="outline">
            取消
          </Button>
          <Button disabled={isDeleting} onClick={() => void submit()} type="button" variant="destructive">
            {isDeleting ? <Spinner /> : null}
            确认删除
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
