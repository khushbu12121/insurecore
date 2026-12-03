import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }), useSearchParams: () => new URLSearchParams() }));
const login = vi.fn();
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig<typeof import('@/lib/auth')>()), useAuth: () => ({ login }) }));

import LoginPage from '@/app/login/page';

describe('Login page', () => {
  it('validates input client-side before calling the API', async () => {
    render(<LoginPage />);
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it('fills demo credentials and redirects after login', async () => {
    login.mockResolvedValueOnce({ role: 'AGENT' });
    render(<LoginPage />);
    fireEvent.click(screen.getByText('agent@insurecore.test'));
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => expect(login).toHaveBeenCalledWith('agent@insurecore.test', 'Demo@12345'));
    expect(replace).toHaveBeenCalledWith('/dashboard');
  });

  it('shows the server error for bad credentials', async () => {
    const { ApiError } = await import('@/lib/api');
    login.mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED', 'Invalid email or password'));
    render(<LoginPage />);
    fireEvent.change(screen.getByPlaceholderText('you@insurecore.test'), { target: { value: 'x@insurecore.test' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });
});
