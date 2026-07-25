import { ClockIcon } from 'lucide-react';
import type { ReactElement } from 'react';

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';

import SettingsCard from '../settings-card';

export default function ComingSoonSection({ label }: { label: string }): ReactElement {
  return (
    <SettingsCard title={label} hint="即将上线">
      <Empty className="mt-2 border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ClockIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>正在设计中</EmptyTitle>
          <EmptyDescription>此分区的具体控件与文案还在打磨；骨架已落地，字段将随后续任务陆续填入。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </SettingsCard>
  );
}
