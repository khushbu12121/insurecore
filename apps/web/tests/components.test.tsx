import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StatusBadge, ApiErrorAlert, Pagination, EmptyState } from '@/components/ui';
import { BreakdownView } from '@/components/BreakdownView';
import { ApiError } from '@/lib/api';
import { humanize, money } from '@/lib/format';

describe('format helpers', () => {
  it('formats INR with 2 decimals and humanises enums', () => {
    expect(money('16254.5')).toBe('₹16,254.50');
    expect(money(null)).toBe('—');
    expect(humanize('SETTLEMENT_PENDING')).toBe('Settlement Pending');
  });
});

describe('StatusBadge', () => {
  it('renders a readable label with status colour', () => {
    render(<StatusBadge status="UNDER_REVIEW" />);
    const el = screen.getByText('Under Review');
    expect(el.className).toContain('indigo');
  });
});

describe('ApiErrorAlert', () => {
  it('shows message and server-side validation details', () => {
    render(<ApiErrorAlert error={new ApiError(422, 'CLAIM_NOT_ELIGIBLE', 'Claim is not eligible under this policy', ['Incident occurred after the policy expired (2026-05-01)'])} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Claim is not eligible');
    expect(screen.getByText(/after the policy expired/)).toBeInTheDocument();
  });
  it('renders nothing without an error', () => {
    const { container } = render(<ApiErrorAlert error={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('BreakdownView', () => {
  it('shows premium lines, rule version and referral flags', () => {
    render(<BreakdownView b={{ rule_version: '2026.1', base_premium: '14500.00', coverage_loading: '725.00', risk_loading: '0.00', discount: '1450.00', net_premium: '13775.00', tax: '2479.50', gross_premium: '16254.50', factors: { no_claim_discount_pct: '10.00' }, referral_flags: ['HIGH_SUM_INSURED'] }} />);
    expect(screen.getByText('Rule v2026.1')).toBeInTheDocument();
    expect(screen.getByText('₹16,254.50')).toBeInTheDocument();
    expect(screen.getByText('High Sum Insured')).toBeInTheDocument();
    expect(screen.getByText('− ₹1,450.00')).toBeInTheDocument();
  });
});

describe('Pagination & EmptyState', () => {
  it('navigates pages and disables bounds', () => {
    const onPage = vi.fn();
    render(<Pagination meta={{ page: 1, totalPages: 3, total: 45 }} onPage={onPage} />);
    expect(screen.getByText('Previous')).toBeDisabled();
    fireEvent.click(screen.getByText('Next'));
    expect(onPage).toHaveBeenCalledWith(2);
  });
  it('hides pagination for a single page', () => {
    const { container } = render(<Pagination meta={{ page: 1, totalPages: 1, total: 3 }} onPage={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('renders empty state copy', () => {
    render(<EmptyState title="No claims" description="Nothing here" />);
    expect(screen.getByText('No claims')).toBeInTheDocument();
  });
});
