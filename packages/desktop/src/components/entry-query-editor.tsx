import type { CanonicalEntryQueryV1, EntryFilterNode, EntrySearchRetrieval, Tag } from '@agent-collab/contracts';
import { RotateCcwIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useState, type ReactElement } from 'react';

import { listTags as listTagsAction, TagActionError } from '@/actions/tag';
import { TagSelectionList } from '@/components/tag-selection-list';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';

type QueryMode = 'filter-only' | EntrySearchRetrieval;
type ScopeKind = 'none' | 'inbox' | 'unread' | 'favorite' | 'later' | 'archive';
type FilterJoin = 'all' | 'any';

export type EntryQueryEditorProps = {
  value: CanonicalEntryQueryV1;
  onChange: (query: CanonicalEntryQueryV1) => void;
  ruleMode?: boolean;
  disabled?: boolean;
  loadTags?: typeof listTagsAction;
};

export function EntryQueryEditor({
  value,
  onChange,
  ruleMode = false,
  disabled = false,
  loadTags = listTagsAction,
}: EntryQueryEditorProps): ReactElement {
  const id = useId();
  const model = queryEditorModel(value);
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [tagFailure, setTagFailure] = useState<string | null>(null);
  const loadAvailableTags = useCallback(async (): Promise<void> => {
    setTags(null);
    setTagFailure(null);
    try {
      setTags(await loadTags());
    } catch (error) {
      setTagFailure(tagLoadFailureMessage(error));
    }
  }, [loadTags]);
  useEffect(() => {
    void loadAvailableTags();
  }, [loadAvailableTags]);
  const update = (next: Partial<typeof model>): void => {
    onChange(buildQuery({ ...model, ...next }, ruleMode));
  };

  return (
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor={`${id}-mode`}>文本检索</FieldLabel>
        <Select disabled={disabled} onValueChange={(next) => update({ mode: next as QueryMode })} value={model.mode}>
          <SelectTrigger id={`${id}-mode`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="filter-only">仅过滤</SelectItem>
              <SelectItem value="lexical">词法</SelectItem>
              {ruleMode ? null : <SelectItem value="semantic">语义</SelectItem>}
              {ruleMode ? null : <SelectItem value="hybrid">混合</SelectItem>}
            </SelectGroup>
          </SelectContent>
        </Select>
        <FieldDescription>
          {ruleMode ? '规则只允许确定性的词法或仅过滤查询。' : '保存搜索可使用完整本地检索能力。'}
        </FieldDescription>
      </Field>
      {model.mode === 'filter-only' ? null : (
        <Field data-invalid={model.text.length === 0}>
          <FieldLabel htmlFor={`${id}-text`}>检索文本</FieldLabel>
          <Input
            aria-invalid={model.text.length === 0}
            autoComplete="off"
            disabled={disabled}
            id={`${id}-text`}
            name="entry-query-text"
            onChange={(event) => update({ text: event.currentTarget.value })}
            placeholder="例如：本地 AI…"
            value={model.text}
          />
        </Field>
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-scope`}>阅读范围</FieldLabel>
        <Select disabled={disabled} onValueChange={(next) => update({ scope: next as ScopeKind })} value={model.scope}>
          <SelectTrigger id={`${id}-scope`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="none">不限</SelectItem>
              <SelectItem value="inbox">收件箱</SelectItem>
              <SelectItem value="unread">未读</SelectItem>
              <SelectItem value="favorite">收藏</SelectItem>
              <SelectItem value="later">稍后读</SelectItem>
              <SelectItem value="archive">归档</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field>
        <FieldLabel>标签</FieldLabel>
        {tagFailure === null ? null : (
          <Alert variant="destructive">
            <AlertTitle>标签读取失败</AlertTitle>
            <AlertDescription>{tagFailure}</AlertDescription>
            <Button
              className="mt-2"
              disabled={disabled}
              onClick={() => void loadAvailableTags()}
              size="sm"
              type="button"
              variant="outline"
            >
              <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
              重试
            </Button>
          </Alert>
        )}
        {tags === null && tagFailure === null ? (
          <div aria-label="正在读取查询标签" aria-live="polite" className="flex h-20 items-center gap-2" role="status">
            <Spinner />
            正在读取标签…
          </div>
        ) : tags === null ? null : (
          <TagSelectionList
            disabled={disabled}
            onToggle={(tagId, selected) => {
              const next = new Set(model.tagIds);
              if (selected) next.add(tagId);
              else next.delete(tagId);
              update({ tagIds: [...next].sort() });
            }}
            selectedTagIds={new Set(model.tagIds)}
            tags={tags}
          />
        )}
        <FieldDescription>多个真实标签在同一标签条件内全部满足；保存时使用稳定 Tag ID。</FieldDescription>
      </Field>
      {model.scope === 'none' || model.tagIds.length === 0 ? null : (
        <Field>
          <FieldLabel htmlFor={`${id}-join`}>条件组合</FieldLabel>
          <Select disabled={disabled} onValueChange={(next) => update({ join: next as FilterJoin })} value={model.join}>
            <SelectTrigger id={`${id}-join`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="all">全部满足</SelectItem>
                <SelectItem value="any">任一满足</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      )}
    </FieldGroup>
  );
}

export function defaultEntryQuery(ruleMode = false): CanonicalEntryQueryV1 {
  return buildQuery(
    {
      mode: ruleMode ? 'filter-only' : 'lexical',
      text: ruleMode ? '' : '本地',
      scope: 'inbox',
      tagIds: [],
      join: 'all',
    },
    ruleMode,
  );
}

export function entryQuerySummary(query: CanonicalEntryQueryV1): string {
  const parts: string[] = [];
  if (query.text !== null) {
    const mode = query.text.retrieval === 'lexical' ? '词法' : query.text.retrieval === 'semantic' ? '语义' : '混合';
    parts.push(`${mode}“${query.text.value}”`);
  }
  appendFilterSummary(query.filter, parts);
  return parts.length === 0 ? '全部文章' : parts.join(' · ');
}

function queryEditorModel(query: CanonicalEntryQueryV1): {
  mode: QueryMode;
  text: string;
  scope: ScopeKind;
  tagIds: string[];
  join: FilterJoin;
} {
  const filters = flattenVisibleFilters(query.filter);
  return {
    mode: query.text?.retrieval ?? 'filter-only',
    text: query.text?.value ?? '',
    scope: filters.scope,
    tagIds: filters.tagIds,
    join: filters.join,
  };
}

function buildQuery(
  model: {
    mode: QueryMode;
    text: string;
    scope: ScopeKind;
    tagIds: string[];
    join: FilterJoin;
  },
  ruleMode: boolean,
): CanonicalEntryQueryV1 {
  const mode = ruleMode && model.mode !== 'filter-only' ? 'lexical' : model.mode;
  const textValue = model.text.trim();
  const clauses: EntryFilterNode[] = [];
  if (model.scope !== 'none') clauses.push({ type: 'scope', scope: { kind: model.scope } });
  if (model.tagIds.length > 0) clauses.push({ type: 'tags-all', tagIds: model.tagIds });
  const filter =
    clauses.length === 0 ? null : clauses.length === 1 ? clauses[0]! : { type: model.join, children: clauses };
  return {
    queryVersion: 1,
    text:
      mode === 'filter-only'
        ? null
        : {
            value: textValue.length === 0 ? ' ' : textValue,
            retrieval: mode,
          },
    filter,
    sort: mode === 'filter-only' ? { kind: 'created-at', direction: 'desc' } : { kind: 'relevance' },
    limit: 50,
  };
}

function flattenVisibleFilters(filter: EntryFilterNode | null): {
  scope: ScopeKind;
  tagIds: string[];
  join: FilterJoin;
} {
  if (filter === null) return { scope: 'none', tagIds: [], join: 'all' };
  if (filter.type === 'scope') {
    return isEditableScope(filter.scope.kind)
      ? { scope: filter.scope.kind, tagIds: [], join: 'all' }
      : { scope: 'none', tagIds: [], join: 'all' };
  }
  if (filter.type === 'tags-all') return { scope: 'none', tagIds: filter.tagIds, join: 'all' };
  if (filter.type === 'all' || filter.type === 'any') {
    const scope = filter.children.find((child) => child.type === 'scope');
    const tags = filter.children.find((child) => child.type === 'tags-all');
    return {
      scope: scope?.type === 'scope' && isEditableScope(scope.scope.kind) ? scope.scope.kind : 'none',
      tagIds: tags?.type === 'tags-all' ? tags.tagIds : [],
      join: filter.type,
    };
  }
  return { scope: 'none', tagIds: [], join: 'all' };
}

function isEditableScope(value: string): value is Exclude<ScopeKind, 'none'> {
  return ['inbox', 'unread', 'favorite', 'later', 'archive'].includes(value);
}

function appendFilterSummary(filter: EntryFilterNode | null, parts: string[]): void {
  if (filter === null) return;
  if (filter.type === 'scope') {
    parts.push(`范围:${filter.scope.kind}`);
    return;
  }
  if (filter.type === 'tags-all') {
    parts.push(`标签:${filter.tagIds.join('+')}`);
    return;
  }
  if (filter.type === 'not') {
    parts.push('包含否定条件');
    return;
  }
  parts.push(filter.type === 'all' ? '全部条件' : '任一条件');
  for (const child of filter.children) appendFilterSummary(child, parts);
}

function tagLoadFailureMessage(error: unknown): string {
  if (error instanceof TagActionError) return `${error.code}: ${error.message}（request ${error.requestId}）`;
  return error instanceof Error ? error.message : String(error);
}
