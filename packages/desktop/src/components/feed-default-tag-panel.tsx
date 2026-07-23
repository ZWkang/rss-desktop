import type { FeedDefaultTagBackfillResponse, FeedDefaultTagItem, Tag } from '@agent-collab/contracts';
import { RotateCcwIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

import {
  commandFeedDefaultTags as commandAction,
  listFeedDefaultTags as listDefaultsAction,
  listTags as listTagsAction,
} from '@/actions/tag';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { FeedDefaultTagBackfillDialog } from '@/components/feed-default-tag-backfill-dialog';
import { TagSelectionList } from '@/components/tag-selection-list';
import { tagErrorMessage } from '@/components/tag-component-utils';

export type FeedDefaultTagPanelProps = {
  feedId: string;
  loadTags?: typeof listTagsAction;
  loadDefaults?: typeof listDefaultsAction;
  commandDefaults?: typeof commandAction;
  onBackfillConfirmed?: (result: FeedDefaultTagBackfillResponse['data']) => void;
};

export function FeedDefaultTagPanel({
  feedId,
  loadTags = listTagsAction,
  loadDefaults = listDefaultsAction,
  commandDefaults = commandAction,
  onBackfillConfirmed,
}: FeedDefaultTagPanelProps): ReactElement {
  const [tags, setTags] = useState<Tag[]>([]);
  const [defaults, setDefaults] = useState<FeedDefaultTagItem[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<'add' | 'remove' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [failureStage, setFailureStage] = useState<'load' | 'mutation' | 'refresh' | null>(null);
  const requestVersionRef = useRef(0);
  const activeFeedIdRef = useRef('');

  const load = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;
    if (activeFeedIdRef.current !== feedId) {
      activeFeedIdRef.current = feedId;
      setTags([]);
      setDefaults([]);
      setSelectedTagIds(new Set());
      setPending(null);
    }
    setLoading(true);
    setFailure(null);
    setFailureStage(null);
    try {
      const [nextTags, nextDefaults] = await Promise.all([loadTags(), loadDefaults(feedId)]);
      if (version !== requestVersionRef.current) return;
      setTags(nextTags);
      setDefaults(nextDefaults);
      setSelectedTagIds(new Set());
    } catch (error) {
      if (version === requestVersionRef.current) {
        setFailure(tagErrorMessage(error));
        setFailureStage('load');
      }
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, [feedId, loadDefaults, loadTags]);

  useEffect(() => {
    void load();
    return () => {
      requestVersionRef.current += 1;
    };
  }, [load]);

  const submit = async (command: 'add' | 'remove'): Promise<void> => {
    if (selectedTagIds.size === 0 || pending !== null) return;
    const version = ++requestVersionRef.current;
    setPending(command);
    setFailure(null);
    setFailureStage(null);
    try {
      await commandDefaults(feedId, { tagIds: [...selectedTagIds], command });
      let confirmed: FeedDefaultTagItem[];
      try {
        confirmed = await loadDefaults(feedId);
      } catch (error) {
        if (version === requestVersionRef.current) {
          setFailure(`默认标签命令已提交，但重新读取失败：${tagErrorMessage(error)}`);
          setFailureStage('refresh');
        }
        return;
      }
      if (version !== requestVersionRef.current) return;
      setDefaults(confirmed);
      setSelectedTagIds(new Set());
    } catch (error) {
      if (version === requestVersionRef.current) {
        setFailure(tagErrorMessage(error));
        setFailureStage('mutation');
      }
    } finally {
      if (version === requestVersionRef.current) setPending(null);
    }
  };

  const defaultTagIds = new Set(defaults.map((item) => item.tag.id));
  const backfillTagIds = [...selectedTagIds].filter((tagId) => defaultTagIds.has(tagId));

  return (
    <section aria-labelledby="feed-default-tags-title" className="grid gap-3">
      <div>
        <h2 className="font-medium" id="feed-default-tags-title">
          Feed 默认标签
        </h2>
        <p className="text-muted-foreground">默认标签只写入未来新增文章；移除默认项不会清理既有文章标签。</p>
      </div>
      <div className="flex min-h-6 min-w-0 flex-wrap gap-1" aria-label="当前默认标签">
        {defaults.length === 0 ? (
          <span className="text-muted-foreground">当前未配置默认标签</span>
        ) : (
          defaults.map((item) => (
            <Badge className="max-w-full" key={item.tag.id} variant="outline">
              <span className="min-w-0 truncate" title={item.tag.name}>
                {item.tag.name}
              </span>
            </Badge>
          ))
        )}
      </div>
      {failure !== null ? (
        <Alert variant="destructive">
          <AlertTitle>
            {failureStage === 'load'
              ? 'Feed 默认标签读取失败'
              : failureStage === 'refresh'
                ? '默认标签已修改，重新读取失败'
                : 'Feed 默认标签修改失败'}
          </AlertTitle>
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
          正在读取默认标签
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
      <div className="flex flex-wrap justify-end gap-2">
        <FeedDefaultTagBackfillDialog
          feedId={feedId}
          onConfirmed={onBackfillConfirmed}
          tagIds={backfillTagIds}
          trigger={
            <Button disabled={backfillTagIds.length === 0 || pending !== null} variant="outline">
              回填所选默认标签
            </Button>
          }
        />
        <Button
          disabled={selectedTagIds.size === 0 || pending !== null}
          onClick={() => void submit('remove')}
          variant="outline"
        >
          {pending === 'remove' ? <Spinner /> : null}
          移除默认
        </Button>
        <Button disabled={selectedTagIds.size === 0 || pending !== null} onClick={() => void submit('add')}>
          {pending === 'add' ? <Spinner /> : null}
          添加默认
        </Button>
      </div>
    </section>
  );
}
