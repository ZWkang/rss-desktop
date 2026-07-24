import type { AdvancedSearchHit, Feed } from '@agent-collab/contracts';
import { FileTextIcon, RotateCcwIcon, SearchIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement } from 'react';

import { queryEntries as queryEntriesAction, ReadingActionError } from '@/actions/reading';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';

export type EntrySearchSelection = {
  hit: AdvancedSearchHit;
  query: string;
};

export type EntrySearchCommandProps = {
  disabled: boolean;
  feeds: Pick<Feed, 'id' | 'title'>[];
  onSelectResult: (selection: EntrySearchSelection) => void;
  searchEntries?: typeof queryEntriesAction;
  searchDelayMs?: number;
};

type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; hits: AdvancedSearchHit[] }
  | { status: 'error'; title: string; message: string };

export function EntrySearchCommand({
  disabled,
  feeds,
  onSelectResult,
  searchEntries = queryEntriesAction,
  searchDelayMs = 150,
}: EntrySearchCommandProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState>({ status: 'idle' });
  const [retryVersion, setRetryVersion] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const requestVersionRef = useRef(0);
  const feedTitles = new Map(feeds.map((feed) => [feed.id, feed.title]));

  const closeCommand = (): void => {
    requestVersionRef.current += 1;
    setOpen(false);
    setQuery('');
    setState({ status: 'idle' });
    queueMicrotask(() => triggerRef.current?.focus());
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (disabled || event.key.toLowerCase() !== 'k' || (!event.metaKey && !event.ctrlKey)) return;
      event.preventDefault();
      setOpen(true);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [disabled]);

  useEffect(() => {
    if (!disabled) return;
    requestVersionRef.current += 1;
    setOpen(false);
    setQuery('');
    setState({ status: 'idle' });
  }, [disabled]);

  useEffect(() => {
    const normalizedQuery = query.trim();
    const version = ++requestVersionRef.current;
    if (!open || normalizedQuery.length === 0) {
      setState({ status: 'idle' });
      return;
    }

    setState({ status: 'loading' });
    const timer = window.setTimeout(() => {
      void searchEntries({
        queryVersion: 1,
        text: { value: normalizedQuery, retrieval: 'hybrid' },
        filter: null,
        sort: { kind: 'relevance' },
        limit: 50,
      })
        .then((result) => {
          if (version === requestVersionRef.current) {
            setState({ status: 'success', hits: result.hits });
          }
        })
        .catch((error: unknown) => {
          if (version === requestVersionRef.current) {
            setState(searchFailure(error));
          }
        });
    }, searchDelayMs);

    return () => window.clearTimeout(timer);
  }, [open, query, retryVersion, searchDelayMs, searchEntries]);

  return (
    <>
      <Button
        aria-label="搜索全部文章"
        className="h-8 w-full justify-start gap-2 bg-background px-2.5 text-left text-[13px] font-normal text-muted-foreground transition-colors has-data-[icon=inline-start]:pl-2.5 hover:bg-background hover:text-foreground"
        disabled={disabled}
        onClick={() => setOpen(true)}
        ref={triggerRef}
        type="button"
        variant="outline"
      >
        <SearchIcon aria-hidden="true" data-icon="inline-start" />
        <span className="min-w-0 flex-1 truncate">搜索全部文章</span>
        <kbd className="shrink-0 rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
          ⌘K
        </kbd>
      </Button>

      {open ? (
        <CommandDialog
          className="sm:max-w-[520px]"
          description="输入关键词，在全部本地文章中搜索并打开结果。"
          onOpenChange={(nextOpen) => {
            if (nextOpen) {
              if (!disabled) setOpen(true);
            } else {
              closeCommand();
            }
          }}
          open
          title="搜索全部文章"
        >
          <Command
            className="rounded-xl p-0 [&_[data-slot=command-input-wrapper]]:p-0 [&_[data-slot=input-group]]:h-11! [&_[data-slot=input-group]]:rounded-none [&_[data-slot=input-group]]:border-0 [&_[data-slot=input-group]]:border-b [&_[data-slot=input-group]]:bg-transparent [&_[data-slot=input-group]]:shadow-none! [&_[data-slot=input-group]]:ring-0!"
            label="搜索全部文章"
            shouldFilter={false}
          >
            <CommandInput
              aria-label="搜索全部文章"
              autoFocus
              onValueChange={setQuery}
              placeholder="搜索全部文章…"
              value={query}
            />
            <CommandList>
              {state.status === 'idle' ? <CommandEmpty>输入关键词搜索全部文章。</CommandEmpty> : null}
              {state.status === 'loading' ? (
                <CommandGroup heading="搜索结果">
                  <CommandItem disabled value="search:loading">
                    正在搜索全部文章…
                  </CommandItem>
                </CommandGroup>
              ) : null}
              {state.status === 'success' && state.hits.length === 0 ? (
                <CommandEmpty>没有匹配的文章。</CommandEmpty>
              ) : null}
              {state.status === 'success' && state.hits.length > 0 ? (
                <CommandGroup heading="搜索结果">
                  {state.hits.map((hit) => {
                    const entry = hit.entry.entry;
                    return (
                      <CommandItem
                        className="items-center gap-2.5 py-2 data-[selected=false]:bg-transparent"
                        key={entry.id}
                        onSelect={() => {
                          onSelectResult({ hit, query: query.trim() });
                          closeCommand();
                        }}
                        value={`entry:${entry.id}`}
                      >
                        <FileTextIcon
                          aria-hidden="true"
                          className="text-signal!"
                          data-slot="entry-search-result-marker"
                        />
                        <span className="min-w-0 flex-1 truncate font-medium" data-slot="entry-search-result-title">
                          {entry.title}
                        </span>
                        <span
                          className="max-w-[40%] shrink-0 truncate text-right text-muted-foreground"
                          data-slot="entry-search-result-source"
                        >
                          {feedTitles.get(entry.feedId) ?? '未知来源'}
                        </span>
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ) : null}
              {state.status === 'error' ? (
                <CommandGroup heading="搜索结果">
                  <CommandItem onSelect={() => setRetryVersion((current) => current + 1)} value="search:retry">
                    <RotateCcwIcon aria-hidden="true" />
                    <span>
                      <span className="block font-medium">{state.title}</span>
                      <span className="block text-xs text-muted-foreground">{state.message}。重试</span>
                    </span>
                  </CommandItem>
                </CommandGroup>
              ) : null}
            </CommandList>
          </Command>
        </CommandDialog>
      ) : null}
    </>
  );
}

function searchFailure(error: unknown): Extract<SearchState, { status: 'error' }> {
  if (error instanceof ReadingActionError) {
    if (error.code === 'SEARCH_INDEX_BUILDING') {
      return { status: 'error', title: '混合索引构建中', message: error.message };
    }
    if (error.code === 'SEARCH_INDEX_FAILED') {
      return { status: 'error', title: '混合索引构建失败', message: error.message };
    }
    if (error.code === 'SEARCH_HYBRID_UNAVAILABLE') {
      return { status: 'error', title: '混合搜索不可用', message: error.message };
    }
  }
  return {
    status: 'error',
    title: '搜索全部文章失败',
    message: error instanceof Error ? error.message : String(error),
  };
}
