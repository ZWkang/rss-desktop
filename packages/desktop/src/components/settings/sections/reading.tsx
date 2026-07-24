import type { ReactElement } from 'react';

import { RuleEvaluationHistoryDialog } from '@/components/rule-evaluation-history-dialog';
import { RuleEvaluationPreviewDialog } from '@/components/rule-evaluation-preview-dialog';
import { RuleManager } from '@/components/rule-manager';
import { SavedSearchManager } from '@/components/saved-search-manager';
import SettingsCard from '@/components/settings/settings-card';
import { TagManager } from '@/components/tag-manager';
import { Separator } from '@/components/ui/separator';

export default function ReadingSettingsSection(): ReactElement {
  return (
    <SettingsCard hint="本地管理" title="信息管理">
      <div className="py-5">
        <SavedSearchManager />
      </div>
      <Separator />
      <div className="py-5">
        <TagManager />
      </div>
      <Separator />
      <section aria-labelledby="content-rules-title" className="flex flex-col gap-4 py-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-medium" id="content-rules-title">
              内容规则
            </h2>
            <p className="text-muted-foreground">管理规则定义，并检查全部历史文章的评估与审计记录。</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <RuleEvaluationPreviewDialog target={{ kind: 'all-entries' }} triggerLabel="预览全部历史规则" />
            <RuleEvaluationHistoryDialog />
          </div>
        </div>
        <RuleManager />
      </section>
    </SettingsCard>
  );
}
