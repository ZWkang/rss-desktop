import type { AppMetadata } from '@agent-collab/contracts';
import { BoxesIcon, CircleCheckIcon, MonitorIcon, ServerIcon, TerminalSquareIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

type RepositoryStatusProps = {
  metadata: AppMetadata;
};

const platformLabels: Record<AppMetadata['platform'], string> = {
  aix: 'AIX',
  android: 'Android',
  cygwin: 'Cygwin',
  darwin: 'macOS',
  freebsd: 'FreeBSD',
  haiku: 'Haiku',
  linux: 'Linux',
  netbsd: 'NetBSD',
  openbsd: 'OpenBSD',
  sunos: 'SunOS',
  win32: 'Windows',
};

const layers = [
  { name: 'contracts', detail: '跨边界 Zod 契约', icon: BoxesIcon },
  { name: 'server', detail: 'Hono 与 SQLite 基础层', icon: ServerIcon },
  { name: 'cli', detail: '真实帮助、版本与错误出口', icon: TerminalSquareIcon },
  { name: 'desktop', detail: 'Electron 隔离 IPC 桌面壳', icon: MonitorIcon },
] as const;

export default function RepositoryStatus({ metadata }: RepositoryStatusProps): ReactElement {
  const { t } = useTranslation();

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_330px] overflow-hidden max-[900px]:grid-cols-1 max-[900px]:overflow-y-auto">
      <section className="min-w-0 overflow-y-auto px-10 py-12 [scrollbar-gutter:stable] max-[700px]:px-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-10">
          <header className="flex flex-col gap-5">
            <div className="flex items-center gap-2 font-mono text-[11px] text-primary uppercase tracking-[0.16em]">
              <CircleCheckIcon className="size-3.5" />
              {t('statusReady')}
            </div>
            <div className="flex flex-col gap-3">
              <h1 className="max-w-xl font-semibold text-[clamp(2.3rem,5vw,4.8rem)] text-foreground leading-[0.96] tracking-[-0.055em]">
                {metadata.productName}
              </h1>
              <p className="max-w-2xl text-[15px] text-muted-foreground leading-7">
                一套面向 RSS 阅读器的桌面、服务端、命令行与共享契约骨架。当前页面只陈述已经接通的工程事实。
              </p>
            </div>
          </header>

          <dl className="grid grid-cols-3 border-y border-border max-[620px]:grid-cols-1">
            <MetadataItem label="产品" value={metadata.productName} />
            <MetadataItem label="版本" testId="app-version" value={metadata.version} />
            <MetadataItem label="平台" testId="app-platform" value={platformLabels[metadata.platform]} />
          </dl>

          <section aria-labelledby="architecture-title" className="flex flex-col gap-5">
            <div>
              <p className="font-mono text-[10px] text-muted-foreground uppercase tracking-[0.15em]">
                Workspace layers
              </p>
              <h2 className="mt-1 font-semibold text-xl" id="architecture-title">
                四个包，一条依赖脊柱
              </h2>
            </div>
            <ol className="architecture-spine">
              {layers.map(({ detail, icon: Icon, name }) => (
                <li className="architecture-node" key={name}>
                  <span className="architecture-icon" aria-hidden="true">
                    <Icon className="size-4" />
                  </span>
                  <span className="font-mono text-xs text-foreground">{name}</span>
                  <span className="text-xs text-muted-foreground">{detail}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </section>

      <aside className="flex flex-col justify-between bg-console px-7 py-9 text-console-foreground max-[900px]:min-h-[320px]">
        <div className="flex flex-col gap-8">
          <div className="flex items-center gap-3">
            <div className="grid size-9 place-items-center rounded-md border border-white/15 font-mono text-xs">AC</div>
            <div>
              <div className="font-semibold text-sm">{t('foundation')}</div>
              <div className="font-mono text-[10px] text-console-muted">P0 / repository</div>
            </div>
          </div>

          <div className="border-white/12 border-y py-5">
            <div className="mb-2 font-mono text-[10px] text-console-muted uppercase tracking-[0.14em]">
              Current boundary
            </div>
            <p className="font-medium text-lg leading-snug">{t('statusPending')}</p>
            <p className="mt-3 text-[13px] text-console-muted leading-6">
              Feed 订阅、抓取、文章存储、阅读状态和搜索尚未实现。当前只展示可运行、可验证的 P0 工程骨架。
            </p>
          </div>
        </div>

        <div className="font-mono text-[10px] text-console-muted leading-5" data-testid="foundation-boundary">
          CONTRACTS / LOCAL SERVICE / DESKTOP SHELL
          <br />
          P0 FOUNDATION · RSS FLOW NOT CONNECTED
        </div>
      </aside>
    </div>
  );
}

function MetadataItem({ label, testId, value }: { label: string; testId?: string; value: string }): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-1 border-border border-r px-4 py-4 first:pl-0 last:border-r-0 max-[620px]:border-r-0 max-[620px]:border-b max-[620px]:px-0 max-[620px]:last:border-b-0">
      <dt className="font-mono text-[10px] text-muted-foreground uppercase tracking-[0.12em]">{label}</dt>
      <dd className="truncate font-medium text-sm" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}
