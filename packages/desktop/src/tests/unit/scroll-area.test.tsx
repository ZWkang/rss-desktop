import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import { ScrollArea } from '@/components/ui/scroll-area';

describe('ScrollArea', () => {
  test('forwards viewportRef to internal Radix viewport element', () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <ScrollArea className="h-40" viewportRef={ref}>
        <div>content</div>
      </ScrollArea>,
    );
    expect(ref.current).toBeInstanceOf(HTMLDivElement);
    expect(ref.current?.getAttribute('data-radix-scroll-area-viewport')).toBe('');
  });

  test('renders children without viewportRef prop', () => {
    render(
      <ScrollArea className="h-40">
        <div>hello scroll area</div>
      </ScrollArea>,
    );
    expect(screen.getByText('hello scroll area')).toBeInTheDocument();
  });
});
