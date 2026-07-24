import { SearchIcon, ArrowLeftIcon } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import type { ReactElement } from 'react';

import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/utils/tailwind';

import { SECTION_GROUPS, SECTION_META, type SectionId } from './sections';

export type SettingsSidebarProps = {
  activeId: SectionId;
  onSelect: (next: SectionId) => void;
};

export default function SettingsSidebar({ activeId, onSelect }: SettingsSidebarProps): ReactElement {
  return (
    <aside className="flex h-full w-64 shrink-0 flex-col border-r border-border bg-secondary/60">
      <div className="flex items-center gap-2 px-5 pt-6 pb-3">
        <Link
          aria-label="返回主页"
          to="/"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
        </Link>
        <span className="text-lg font-semibold tracking-tight text-foreground">设置</span>
      </div>

      <div className="px-4 pb-3">
        <div className="relative">
          <SearchIcon
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input type="text" placeholder="搜索设置项" aria-label="搜索设置项" className="h-8 pr-10 pl-8 text-xs" />
          <kbd
            aria-hidden
            className="pointer-events-none absolute top-1/2 right-1.5 -translate-y-1/2 rounded-sm border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground/80"
          >
            ⌘K
          </kbd>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1" type="auto">
        <nav className="flex flex-col gap-4 pt-1 pb-6">
          {SECTION_GROUPS.map((group) => (
            <div key={group.id} className="flex flex-col">
              <div className="px-6 pt-2 pb-1 font-mono text-[10px] tracking-[0.16em] text-muted-foreground uppercase">
                {group.label}
              </div>
              <ul className="flex flex-col">
                {group.items.map((id) => {
                  const meta = SECTION_META[id];
                  const active = id === activeId;
                  const Icon = meta.icon;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (!active) onSelect(id);
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={cn(
                          'relative flex w-full items-center gap-2.5 px-6 py-2 text-left text-[13px] transition-colors',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30',
                          active
                            ? 'bg-primary/[0.06] font-medium text-foreground'
                            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                        )}
                      >
                        {active ? (
                          <span aria-hidden className="absolute top-2 bottom-2 left-0 w-0.5 rounded-r bg-primary" />
                        ) : null}
                        <Icon
                          className={cn('size-4 shrink-0', active ? 'text-primary' : 'text-muted-foreground/80')}
                          aria-hidden
                        />
                        <span className="flex-1 truncate">{meta.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </ScrollArea>

      <div className="border-t border-border px-6 py-3 font-mono text-[10.5px] text-muted-foreground/70">
        v0.0.0-preview
      </div>
    </aside>
  );
}
