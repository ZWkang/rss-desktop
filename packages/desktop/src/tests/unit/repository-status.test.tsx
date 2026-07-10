import { render, screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import RepositoryStatus from '@/components/repository-status';

describe('RepositoryStatus', () => {
  test('shows real application metadata and the current capability boundary', () => {
    render(<RepositoryStatus metadata={{ productName: 'Agent Collab', version: '0.1.0', platform: 'darwin' }} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Agent Collab' })).toBeInTheDocument();
    expect(screen.getByTestId('app-version')).toHaveTextContent('0.1.0');
    expect(screen.getByTestId('app-platform')).toHaveTextContent('macOS');
    expect(screen.getByText('协作能力尚未接入')).toBeInTheDocument();
  });

  test('contains no unavailable collaboration controls', () => {
    render(<RepositoryStatus metadata={{ productName: 'Agent Collab', version: '0.1.0', platform: 'linux' }} />);

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTestId('app-platform')).toHaveTextContent('Linux');
  });
});
