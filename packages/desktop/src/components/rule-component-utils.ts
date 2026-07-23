import { RuleActionError } from '@/actions/rule';
import { SavedSearchActionError } from '@/actions/saved-search';

export function definitionErrorMessage(error: unknown): string {
  if (error instanceof RuleActionError || error instanceof SavedSearchActionError) {
    return `${error.message}（请求 ${error.requestId}）`;
  }
  return error instanceof Error ? error.message : String(error);
}
