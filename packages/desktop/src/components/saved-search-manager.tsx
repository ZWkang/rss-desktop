import type { CanonicalEntryQueryV1, SavedSearch } from '@agent-collab/contracts';
import { CheckIcon, PencilIcon, PlayIcon, PlusIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

import {
  createSavedSearch as createSavedSearchAction,
  deleteSavedSearch as deleteSavedSearchAction,
  executeSavedSearch as executeSavedSearchAction,
  listSavedSearches as listSavedSearchesAction,
  updateSavedSearch as updateSavedSearchAction,
} from '@/actions/saved-search';
import { defaultEntryQuery, EntryQueryEditor, entryQuerySummary } from '@/components/entry-query-editor';
import { definitionErrorMessage } from '@/components/rule-component-utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';

type EditorState = { kind: 'create' } | { kind: 'update'; savedSearch: SavedSearch };

export type SavedSearchManagerProps = {
  initialQuery?: CanonicalEntryQueryV1;
  loadSavedSearches?: typeof listSavedSearchesAction;
  createSavedSearch?: typeof createSavedSearchAction;
  updateSavedSearch?: typeof updateSavedSearchAction;
  deleteSavedSearch?: typeof deleteSavedSearchAction;
  openSavedSearch?: (savedSearch: SavedSearch) => Promise<void>;
};

export function SavedSearchManager({
  initialQuery = defaultEntryQuery(),
  loadSavedSearches = listSavedSearchesAction,
  createSavedSearch = createSavedSearchAction,
  updateSavedSearch = updateSavedSearchAction,
  deleteSavedSearch = deleteSavedSearchAction,
  openSavedSearch = async (savedSearch) => {
    await executeSavedSearchAction(savedSearch, { limit: savedSearch.query.limit });
  },
}: SavedSearchManagerProps): ReactElement {
  const [savedSearches, setSavedSearches] = useState<SavedSearch[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<string | null>(null);
  const [mutationFailure, setMutationFailure] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftQuery, setDraftQuery] = useState<CanonicalEntryQueryV1>(initialQuery);
  const [pending, setPending] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SavedSearch | null>(null);
  const requestVersionRef = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;
    setLoading(true);
    setLoadFailure(null);
    try {
      const items = await loadSavedSearches();
      if (version === requestVersionRef.current) setSavedSearches(items);
    } catch (error) {
      if (version === requestVersionRef.current) setLoadFailure(definitionErrorMessage(error));
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, [loadSavedSearches]);

  useEffect(() => {
    void load();
    return () => {
      requestVersionRef.current += 1;
    };
  }, [load]);

  const openCreate = (): void => {
    setDraftName('');
    setDraftQuery(initialQuery);
    setMutationFailure(null);
    setEditor({ kind: 'create' });
  };

  const openUpdate = (savedSearch: SavedSearch): void => {
    setDraftName(savedSearch.name);
    setDraftQuery(savedSearch.query);
    setMutationFailure(null);
    setEditor({ kind: 'update', savedSearch });
  };

  const submit = async (): Promise<void> => {
    if (editor === null || pending !== null || !canSubmit(draftName, draftQuery)) return;
    requestVersionRef.current += 1;
    setLoading(false);
    setLoadFailure(null);
    setMutationFailure(null);
    setPending(editor.kind);
    try {
      const confirmed =
        editor.kind === 'create'
          ? await createSavedSearch({ name: draftName, query: draftQuery })
          : await updateSavedSearch(editor.savedSearch.id, {
              expectedVersion: editor.savedSearch.version,
              name: draftName,
              query: draftQuery,
            });
      setSavedSearches((current) =>
        sortSavedSearches(
          editor.kind === 'create'
            ? [...(current ?? []), confirmed]
            : (current ?? []).map((item) => (item.id === confirmed.id ? confirmed : item)),
        ),
      );
      setEditor(null);
    } catch (error) {
      setMutationFailure(definitionErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  const remove = async (): Promise<void> => {
    if (deleteTarget === null || pending !== null) return;
    requestVersionRef.current += 1;
    setLoading(false);
    setLoadFailure(null);
    setMutationFailure(null);
    setPending(`delete:${deleteTarget.id}`);
    try {
      await deleteSavedSearch(deleteTarget.id, deleteTarget.version);
      setSavedSearches((current) => (current ?? []).filter((item) => item.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (error) {
      setMutationFailure(definitionErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  const open = async (savedSearch: SavedSearch): Promise<void> => {
    if (pending !== null) return;
    setPending(`open:${savedSearch.id}`);
    setMutationFailure(null);
    try {
      await openSavedSearch(savedSearch);
    } catch (error) {
      setMutationFailure(definitionErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  return (
    <section aria-labelledby="saved-search-manager-title" className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium" id="saved-search-manager-title">
            保存搜索
          </h2>
          <p className="text-muted-foreground">保存完整查询；打开时始终读取当前本地事实。</p>
        </div>
        <Button disabled={pending !== null} onClick={openCreate}>
          <PlusIcon aria-hidden="true" data-icon="inline-start" />
          新建
        </Button>
      </div>

      {loadFailure === null ? null : (
        <Alert variant="destructive">
          <AlertTitle>保存搜索读取失败</AlertTitle>
          <AlertDescription>{loadFailure}</AlertDescription>
          <Button className="mt-2" onClick={() => void load()} size="sm" variant="outline">
            <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
            重试
          </Button>
        </Alert>
      )}
      {mutationFailure === null ? null : (
        <Alert variant="destructive">
          <AlertTitle>保存搜索操作失败</AlertTitle>
          <AlertDescription>{mutationFailure}</AlertDescription>
        </Alert>
      )}

      {loading && savedSearches === null ? (
        <div aria-label="正在读取保存搜索" aria-live="polite" className="flex flex-col gap-3" role="status">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : savedSearches?.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <PlayIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>还没有保存搜索</EmptyTitle>
            <EmptyDescription>把常用的文本与过滤条件保存下来，之后可直接重新执行。</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={openCreate}>创建第一个保存搜索</Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="grid gap-3">
          {savedSearches?.map((savedSearch) => (
            <Card key={savedSearch.id}>
              <CardHeader>
                <CardTitle className="break-words">{savedSearch.name}</CardTitle>
                <CardDescription className="break-words">{entryQuerySummary(savedSearch.query)}</CardDescription>
                <CardAction className="flex gap-1">
                  <Button
                    aria-label={`编辑 ${savedSearch.name}`}
                    disabled={pending !== null}
                    onClick={() => openUpdate(savedSearch)}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <PencilIcon aria-hidden="true" />
                  </Button>
                  <Button
                    aria-label={`删除 ${savedSearch.name}`}
                    disabled={pending !== null}
                    onClick={() => {
                      setDeleteTarget(savedSearch);
                      setMutationFailure(null);
                    }}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <Trash2Icon aria-hidden="true" />
                  </Button>
                </CardAction>
              </CardHeader>
              <CardContent>
                <p className="text-muted-foreground">版本 {savedSearch.version}</p>
              </CardContent>
              <CardFooter>
                <Button disabled={pending !== null} onClick={() => void open(savedSearch)} variant="outline">
                  {pending === `open:${savedSearch.id}` ? (
                    <Spinner data-icon="inline-start" />
                  ) : (
                    <PlayIcon aria-hidden="true" data-icon="inline-start" />
                  )}
                  打开结果
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={editor !== null}
        onOpenChange={(openEditor) => {
          if (!openEditor && pending === null) setEditor(null);
        }}
      >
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
            <DialogTitle>{editor?.kind === 'update' ? '编辑保存搜索' : '新建保存搜索'}</DialogTitle>
            <DialogDescription>查询在确认时按严格 EntryQuery 合约保存。</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={draftName.trim().length === 0}>
              <FieldLabel htmlFor="saved-search-name">名称</FieldLabel>
              <Input
                aria-invalid={draftName.trim().length === 0}
                autoComplete="off"
                disabled={pending !== null}
                id="saved-search-name"
                name="saved-search-name"
                onChange={(event) => setDraftName(event.currentTarget.value)}
                value={draftName}
              />
            </Field>
            <EntryQueryEditor disabled={pending !== null} onChange={setDraftQuery} value={draftQuery} />
          </FieldGroup>
          {mutationFailure === null ? null : (
            <Alert variant="destructive">
              <AlertTitle>无法保存</AlertTitle>
              <AlertDescription>{mutationFailure}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button disabled={pending !== null} onClick={() => setEditor(null)} variant="outline">
              取消
            </Button>
            <Button disabled={pending !== null || !canSubmit(draftName, draftQuery)} onClick={() => void submit()}>
              {pending === 'create' || pending === 'update' ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <CheckIcon aria-hidden="true" data-icon="inline-start" />
              )}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(openDelete) => {
          if (!openDelete && pending === null) setDeleteTarget(null);
        }}
      >
        <DialogContent showCloseButton={pending === null}>
          <DialogHeader>
            <DialogTitle className="break-words">删除保存搜索“{deleteTarget?.name}”</DialogTitle>
            <DialogDescription>只删除定义，不会修改或删除任何文章。</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button disabled={pending !== null} onClick={() => setDeleteTarget(null)} variant="outline">
              取消
            </Button>
            <Button disabled={pending !== null} onClick={() => void remove()} variant="destructive">
              {pending?.startsWith('delete:') ? <Spinner data-icon="inline-start" /> : null}
              确认删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function canSubmit(name: string, query: CanonicalEntryQueryV1): boolean {
  return name.trim().length > 0 && (query.text === null || query.text.value.trim().length > 0);
}

function sortSavedSearches(items: SavedSearch[]): SavedSearch[] {
  return items.toSorted(
    (left, right) =>
      codeUnitCompare(left.name.toLowerCase(), right.name.toLowerCase()) || codeUnitCompare(left.id, right.id),
  );
}

function codeUnitCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
