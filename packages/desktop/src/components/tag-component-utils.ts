import { TagActionError } from '@/actions/tag';

export function tagErrorMessage(error: unknown): string {
  if (error instanceof TagActionError) {
    const references =
      error.entryAssignmentCount === undefined || error.feedDefaultCount === undefined
        ? ''
        : `；文章引用 ${error.entryAssignmentCount}，默认标签引用 ${error.feedDefaultCount}，保存搜索引用 ${error.savedSearchReferenceCount ?? 0}，规则引用 ${error.ruleReferenceCount ?? 0}`;
    return `${error.message}${references}（请求 ID：${error.requestId}）`;
  }
  return error instanceof Error ? error.message : String(error);
}

export function sortTagsByName<T extends { id: string; name: string }>(tags: readonly T[]): T[] {
  return [...tags].sort((left, right) => {
    const leftName = left.name.toLowerCase();
    const rightName = right.name.toLowerCase();
    if (leftName !== rightName) return leftName < rightName ? -1 : 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
}
