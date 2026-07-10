import type { ComponentProps, ReactElement } from 'react';

import { openExternalLink } from '@/actions/shell';
import { cn } from '@/utils/tailwind';

type ExternalLinkProps = Omit<ComponentProps<'button'>, 'onClick'> & {
  href: string;
};

export default function ExternalLink({ children, className, href, ...props }: ExternalLinkProps): ReactElement {
  const open = (): void => {
    void openExternalLink(href).catch((error: unknown) => {
      console.error('无法打开外部链接：', error);
    });
  };

  return (
    <button className={cn('cursor-pointer underline underline-offset-4', className)} {...props} onClick={open}>
      {children}
    </button>
  );
}
