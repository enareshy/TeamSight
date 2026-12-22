import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Badge, Bars } from './components/ui';
import { NAV } from './components/Shell';

describe('ui', () => {
  it('colours statuses', () => {
    render(<Badge value="partially_paid" />);
    expect(screen.getByText('partially paid')).toHaveClass('warn');
  });
  it('draws bars', () => {
    render(<MemoryRouter><Bars rows={[{ label: 'Website', value: 3 }, { label: 'Ads', value: 1 }]} /></MemoryRouter>);
    expect(screen.getByText('Website')).toBeInTheDocument();
  });
  it('covers every main area in the sidebar', () => {
    expect(NAV.map((n) => n.label)).toEqual(expect.arrayContaining(['Conversations', 'Calendars', 'Contacts', 'Opportunities', 'Payments', 'AI Agents', 'Marketing', 'Automation', 'Sites', 'Memberships', 'Media Storage', 'Reputation', 'Reporting']));
  });
});
