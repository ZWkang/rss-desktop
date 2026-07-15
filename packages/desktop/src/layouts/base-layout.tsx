import type { ReactElement, ReactNode } from 'react';

export default function BaseLayout({ children }: { children: ReactNode }): ReactElement {
  return <main className="h-screen overflow-hidden bg-background text-foreground">{children}</main>;
}
