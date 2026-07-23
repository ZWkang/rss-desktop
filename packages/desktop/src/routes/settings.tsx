import { type AppMetadata, type LocalServiceStatus } from '@agent-collab/contracts';
import { createFileRoute, Link } from '@tanstack/react-router';
import { ArrowLeftIcon } from 'lucide-react';
import type { ReactElement } from 'react';

import { getAppMetadata } from '@/actions/app';
import { getLocalServiceStatus } from '@/actions/feed';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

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

export async function loadSettingsPageData() {
  const [metadata, status] = await Promise.all([getAppMetadata(), getLocalServiceStatus()]);
  return { metadata, status };
}

function statusLabel(status: LocalServiceStatus): string {
  switch (status.status) {
    case 'ready':
      return '已就绪';
    case 'starting':
      return '正在启动';
    case 'failed':
      return '启动失败';
    case 'interrupted':
      return '已中断';
  }
}

function SettingsPage(): ReactElement {
  const { metadata, status } = Route.useLoaderData();
  const platform = platformLabels[metadata.platform];
  return (
    <main aria-label="设置" className="mx-auto flex min-h-0 w-full max-w-2xl flex-col gap-6 px-8 py-10">
      <header className="flex items-center gap-3">
        <Button aria-label="返回" asChild size="icon-sm" variant="ghost">
          <Link to="/">
            <ArrowLeftIcon />
          </Link>
        </Button>
        <h1 className="font-serif text-2xl font-medium tracking-[-0.02em] text-foreground">设置</h1>
      </header>

      <section className="rounded-md border bg-card p-5">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          应用信息
        </h2>
        <dl className="mt-3 grid grid-cols-[6rem_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">产品名称</dt>
          <dd className="text-foreground">{metadata.productName}</dd>
          <dt className="text-muted-foreground">版本</dt>
          <dd className="font-mono text-foreground" data-testid="app-version">
            v{metadata.version}
          </dd>
          <dt className="text-muted-foreground">平台</dt>
          <dd className="text-foreground" data-testid="app-platform">
            {platform}
          </dd>
          <dt className="text-muted-foreground">存储</dt>
          <dd className="font-mono text-foreground">rss.db · 本地 SQLite</dd>
        </dl>
      </section>

      <section className="rounded-md border bg-card p-5">
        <h2 className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          本地服务
        </h2>
        <p className="mt-3 text-sm text-foreground">{statusLabel(status)}</p>
        {status.status === 'failed' || status.status === 'interrupted' ? (
          <>
            <Separator className="my-4" />
            <p className="font-mono text-xs text-muted-foreground">{status.error.message}</p>
          </>
        ) : null}
      </section>

      <section className="rounded-md border border-dashed bg-muted/40 p-5 text-sm text-muted-foreground">
        更多偏好设置即将上线。
      </section>
    </main>
  );
}

export const Route = createFileRoute('/settings')({
  loader: loadSettingsPageData,
  component: SettingsPage,
});
