import type { CanonicalEntryQueryV1, Rule, RuleDecision, RuleSetState } from '@agent-collab/contracts';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

import {
  createRule as createRuleAction,
  deleteRule as deleteRuleAction,
  listRules as listRulesAction,
  reorderRules as reorderRulesAction,
  updateRule as updateRuleAction,
} from '@/actions/rule';
import { defaultEntryQuery, EntryQueryEditor, entryQuerySummary } from '@/components/entry-query-editor';
import { definitionErrorMessage } from '@/components/rule-component-utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';

type RuleEditor = { kind: 'create' } | { kind: 'update'; rule: Rule };

export type RuleManagerProps = {
  loadRules?: typeof listRulesAction;
  createRule?: typeof createRuleAction;
  updateRule?: typeof updateRuleAction;
  deleteRule?: typeof deleteRuleAction;
  reorderRules?: typeof reorderRulesAction;
};

export function RuleManager({
  loadRules = listRulesAction,
  createRule = createRuleAction,
  updateRule = updateRuleAction,
  deleteRule = deleteRuleAction,
  reorderRules = reorderRulesAction,
}: RuleManagerProps): ReactElement {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [ruleSet, setRuleSet] = useState<RuleSetState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<string | null>(null);
  const [mutationFailure, setMutationFailure] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [editor, setEditor] = useState<RuleEditor | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Rule | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftPriority, setDraftPriority] = useState(1);
  const [draftEnabled, setDraftEnabled] = useState(true);
  const [draftDecision, setDraftDecision] = useState<RuleDecision>('keep');
  const [draftQuery, setDraftQuery] = useState<CanonicalEntryQueryV1>(() => defaultEntryQuery(true));
  const requestVersionRef = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;
    setLoading(true);
    setLoadFailure(null);
    try {
      const result = await loadRules();
      if (version !== requestVersionRef.current) return;
      setRules(result.rules);
      setRuleSet(result.ruleSet);
    } catch (error) {
      if (version === requestVersionRef.current) setLoadFailure(definitionErrorMessage(error));
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, [loadRules]);

  useEffect(() => {
    void load();
    return () => {
      requestVersionRef.current += 1;
    };
  }, [load]);

  const openCreate = (): void => {
    setDraftName('');
    setDraftPriority((rules?.length ?? 0) + 1);
    setDraftEnabled(true);
    setDraftDecision('keep');
    setDraftQuery(defaultEntryQuery(true));
    setMutationFailure(null);
    setEditor({ kind: 'create' });
  };

  const openUpdate = (rule: Rule): void => {
    setDraftName(rule.name);
    setDraftPriority(rule.priority);
    setDraftEnabled(rule.enabled);
    setDraftDecision(rule.decision);
    setDraftQuery(rule.query);
    setMutationFailure(null);
    setEditor({ kind: 'update', rule });
  };

  const commitResult = (confirmed: { rule: Rule; ruleSet: RuleSetState }, create: boolean): void => {
    setRules((current) =>
      sortRules(
        create
          ? [...(current ?? []), confirmed.rule]
          : (current ?? []).map((item) => (item.id === confirmed.rule.id ? confirmed.rule : item)),
      ),
    );
    setRuleSet(confirmed.ruleSet);
  };

  const submit = async (): Promise<void> => {
    if (editor === null || pending !== null || !canSubmit(draftName, draftPriority, draftQuery)) return;
    requestVersionRef.current += 1;
    setLoading(false);
    setLoadFailure(null);
    setMutationFailure(null);
    setPending(editor.kind);
    try {
      const input = {
        name: draftName,
        priority: draftPriority,
        enabled: draftEnabled,
        decision: draftDecision,
        query: draftQuery,
      };
      const confirmed =
        editor.kind === 'create'
          ? await createRule(input)
          : await updateRule(editor.rule.id, { ...input, expectedVersion: editor.rule.version });
      commitResult(confirmed, editor.kind === 'create');
      setEditor(null);
    } catch (error) {
      setMutationFailure(definitionErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  const toggleEnabled = async (rule: Rule, enabled: boolean): Promise<void> => {
    if (pending !== null) return;
    requestVersionRef.current += 1;
    setLoading(false);
    setLoadFailure(null);
    setMutationFailure(null);
    setPending(`toggle:${rule.id}`);
    try {
      commitResult(
        await updateRule(rule.id, {
          expectedVersion: rule.version,
          name: rule.name,
          priority: rule.priority,
          enabled,
          decision: rule.decision,
          query: rule.query,
        }),
        false,
      );
    } catch (error) {
      setMutationFailure(definitionErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  const move = async (index: number, offset: -1 | 1): Promise<void> => {
    if (rules === null || ruleSet === null || pending !== null) return;
    const target = index + offset;
    if (target < 0 || target >= rules.length) return;
    const next = [...rules];
    [next[index], next[target]] = [next[target]!, next[index]!];
    requestVersionRef.current += 1;
    setLoading(false);
    setLoadFailure(null);
    setMutationFailure(null);
    setPending('reorder');
    try {
      const confirmed = await reorderRules(
        ruleSet.version,
        next.map((rule) => rule.id),
      );
      setRules(confirmed.rules);
      setRuleSet(confirmed.ruleSet);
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
      const nextRuleSet = await deleteRule(deleteTarget.id, deleteTarget.version);
      setRules((current) => sortRules((current ?? []).filter((rule) => rule.id !== deleteTarget.id)));
      setRuleSet(nextRuleSet);
      setDeleteTarget(null);
    } catch (error) {
      setMutationFailure(definitionErrorMessage(error));
    } finally {
      setPending(null);
    }
  };

  return (
    <section aria-labelledby="rule-manager-title" className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-medium" id="rule-manager-title">
            规则
          </h2>
          <p className="text-muted-foreground">按优先级检查启用规则，只采用第一条匹配的保留或排除结论。</p>
        </div>
        <Button disabled={pending !== null} onClick={openCreate}>
          <PlusIcon aria-hidden="true" data-icon="inline-start" />
          新建
        </Button>
      </div>

      {ruleSet === null ? null : <p className="text-muted-foreground">规则集版本 {ruleSet.version}</p>}
      {loadFailure === null ? null : (
        <Alert variant="destructive">
          <AlertTitle>规则读取失败</AlertTitle>
          <AlertDescription>{loadFailure}</AlertDescription>
          <Button className="mt-2" onClick={() => void load()} size="sm" variant="outline">
            <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
            重试
          </Button>
        </Alert>
      )}
      {mutationFailure === null ? null : (
        <Alert variant="destructive">
          <AlertTitle>规则修改失败</AlertTitle>
          <AlertDescription>{mutationFailure}</AlertDescription>
        </Alert>
      )}

      {loading && rules === null ? (
        <div aria-label="正在读取规则" aria-live="polite" className="flex flex-col gap-3" role="status">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : rules?.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldCheckIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>还没有规则</EmptyTitle>
            <EmptyDescription>规则只生成独立决策，不会改动文章阅读状态或标签。</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={openCreate}>创建第一条规则</Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-2">
          {rules?.map((rule, index) => (
            <div className="flex items-center gap-3 rounded-lg border p-3" key={rule.id}>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 break-words font-medium">
                    {rule.priority}. {rule.name}
                  </span>
                  <Badge variant={rule.decision === 'keep' ? 'secondary' : 'destructive'}>
                    {rule.decision === 'keep' ? '保留' : '排除'}
                  </Badge>
                  {rule.enabled ? <Badge variant="outline">已启用</Badge> : <Badge variant="outline">已停用</Badge>}
                </div>
                <p className="truncate text-muted-foreground">{entryQuerySummary(rule.query)}</p>
              </div>
              <Checkbox
                aria-label={`${rule.enabled ? '停用' : '启用'} ${rule.name}`}
                checked={rule.enabled}
                disabled={pending !== null}
                onCheckedChange={(checked) => void toggleEnabled(rule, checked === true)}
              />
              <Button
                aria-label={`上移 ${rule.name}`}
                disabled={pending !== null || index === 0}
                onClick={() => void move(index, -1)}
                size="icon-sm"
                variant="ghost"
              >
                <ArrowUpIcon aria-hidden="true" />
              </Button>
              <Button
                aria-label={`下移 ${rule.name}`}
                disabled={pending !== null || index === (rules?.length ?? 0) - 1}
                onClick={() => void move(index, 1)}
                size="icon-sm"
                variant="ghost"
              >
                <ArrowDownIcon aria-hidden="true" />
              </Button>
              <Button
                aria-label={`编辑 ${rule.name}`}
                disabled={pending !== null}
                onClick={() => openUpdate(rule)}
                size="icon-sm"
                variant="ghost"
              >
                <PencilIcon aria-hidden="true" />
              </Button>
              <Button
                aria-label={`删除 ${rule.name}`}
                disabled={pending !== null}
                onClick={() => {
                  setDeleteTarget(rule);
                  setMutationFailure(null);
                }}
                size="icon-sm"
                variant="ghost"
              >
                <Trash2Icon aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={editor !== null}
        onOpenChange={(openEditor) => {
          if (!openEditor && pending === null) setEditor(null);
        }}
      >
        <DialogContent showCloseButton={pending === null}>
          <DialogHeader>
            <DialogTitle>{editor?.kind === 'update' ? '编辑规则' : '新建规则'}</DialogTitle>
            <DialogDescription>语义、混合查询会在保存边界被明确拒绝。</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={draftName.trim().length === 0}>
              <FieldLabel htmlFor="rule-name">名称</FieldLabel>
              <Input
                aria-invalid={draftName.trim().length === 0}
                autoComplete="off"
                disabled={pending !== null}
                id="rule-name"
                name="rule-name"
                onChange={(event) => setDraftName(event.currentTarget.value)}
                value={draftName}
              />
            </Field>
            <Field data-invalid={!isValidPriority(draftPriority)}>
              <FieldLabel htmlFor="rule-priority">优先级</FieldLabel>
              <Input
                aria-invalid={!isValidPriority(draftPriority)}
                autoComplete="off"
                disabled={pending !== null}
                id="rule-priority"
                inputMode="numeric"
                min={1}
                name="rule-priority"
                onChange={(event) => setDraftPriority(Number(event.currentTarget.value))}
                type="number"
                value={draftPriority}
              />
              <FieldDescription>优先级必须唯一；单条保存不会自动移动其他规则。</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="rule-decision">命中结论</FieldLabel>
              <Select
                disabled={pending !== null}
                onValueChange={(value) => setDraftDecision(value as RuleDecision)}
                value={draftDecision}
              >
                <SelectTrigger id="rule-decision">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="keep">保留</SelectItem>
                    <SelectItem value="exclude">排除</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field orientation="horizontal">
              <Checkbox
                checked={draftEnabled}
                disabled={pending !== null}
                id="rule-enabled"
                onCheckedChange={(checked) => setDraftEnabled(checked === true)}
              />
              <FieldContent>
                <FieldLabel htmlFor="rule-enabled">
                  <FieldTitle>启用规则</FieldTitle>
                </FieldLabel>
                <FieldDescription>停用规则不会出现在实际求值轨迹中。</FieldDescription>
              </FieldContent>
            </Field>
            <EntryQueryEditor disabled={pending !== null} onChange={setDraftQuery} ruleMode value={draftQuery} />
          </FieldGroup>
          {mutationFailure === null ? null : (
            <Alert variant="destructive">
              <AlertTitle>无法保存规则</AlertTitle>
              <AlertDescription>{mutationFailure}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button disabled={pending !== null} onClick={() => setEditor(null)} variant="outline">
              取消
            </Button>
            <Button
              disabled={pending !== null || !canSubmit(draftName, draftPriority, draftQuery)}
              onClick={() => void submit()}
            >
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
            <DialogTitle className="break-words">删除规则“{deleteTarget?.name}”</DialogTitle>
            <DialogDescription>历史审计会保留；当前决策会因规则集版本变化而过期。</DialogDescription>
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

function canSubmit(name: string, priority: number, query: CanonicalEntryQueryV1): boolean {
  return (
    name.trim().length > 0 && isValidPriority(priority) && (query.text === null || query.text.value.trim().length > 0)
  );
}

function isValidPriority(priority: number): boolean {
  return Number.isSafeInteger(priority) && priority >= 1;
}

function sortRules(rules: Rule[]): Rule[] {
  return rules.toSorted((left, right) => left.priority - right.priority || codeUnitCompare(left.id, right.id));
}

function codeUnitCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
