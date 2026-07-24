import { CheckCircle2Icon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

import { ScrollArea } from '@/components/ui/scroll-area';

import type { SectionMeta } from './sections';

export type SettingsContentProps = {
  meta: SectionMeta;
  savedAt?: string;
  children: ReactNode;
};

export default function SettingsContent({ meta, savedAt, children }: SettingsContentProps): ReactElement {
  return (
    <section className="flex h-full flex-1 flex-col overflow-hidden bg-background">
      <header className="flex items-end gap-6 border-b border-border px-10 pt-9 pb-6">
        <div className="min-w-0">
          <div className="font-mono text-[10.5px] tracking-[0.18em] text-muted-foreground uppercase">
            {meta.breadcrumb}
          </div>
          <h1 className="mt-2 text-3xl leading-[1.05] font-semibold tracking-tight text-foreground">{meta.title}</h1>
          <p className="mt-2 max-w-[58ch] text-[13.5px] leading-relaxed text-muted-foreground">{meta.description}</p>
        </div>
        {savedAt ? (
          <div className="ml-auto pb-1 text-right">
            <span
              title="所有更改会自动保存"
              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground"
            >
              <CheckCircle2Icon className="size-3.5 text-signal" aria-hidden />
              已保存 <span className="text-muted-foreground/60">{savedAt}</span>
            </span>
            <span className="mt-1 block text-[11px] text-muted-foreground/60">Auto-save</span>
          </div>
        ) : null}
      </header>

      <ScrollArea className="min-h-0 flex-1" type="auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-10 py-8">{children}</div>
      </ScrollArea>
    </section>
  );
}
