import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/api.js', async () => {
  const m = await import('./helpers/mockApi.js');
  return m.createApiModuleMock();
});

import App from '../../src/App.js';
import { LoginPage } from '../../src/pages/LoginPage.js';
import { RegisterPage } from '../../src/pages/RegisterPage.js';
import {
  makeMockJwt,
  mockApi,
  resetMockApi,
  seedLocalUserSession,
} from './helpers/mockApi.js';
import {
  makeSampleSuperAdminOverview,
  renderWithProviders,
} from './helpers/testHarness.js';

describe('Frontend Authentication Forms, Navigation & Protected Routes', () => {
  beforeEach(() => {
    resetMockApi();
    window.history.pushState({}, '', '/');
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  describe('LoginPage', () => {
    it('shows client-side validation errors for invalid email and empty password', async () => {
      renderWithProviders(<LoginPage />, { initialEntries: ['/login'] });

      const emailInput = screen.getByPlaceholderText('name@example.com');
      const form = emailInput.closest('form')!;

      fireEvent.change(emailInput, { target: { value: 'not-an-email' } });
      fireEvent.submit(form);

      expect(await screen.findByText('Please enter a valid email address.')).toBeInTheDocument();
      expect(mockApi.login).not.toHaveBeenCalled();

      fireEvent.change(emailInput, { target: { value: 'asha@example.com' } });
      fireEvent.submit(form);

      expect(await screen.findByText('Password is required.')).toBeInTheDocument();
      expect(mockApi.login).not.toHaveBeenCalled();
    });

    it('renders server authentication error alerts and logs in valid users', async () => {
      const user = userEvent.setup();

      mockApi.login.mockResolvedValueOnce({
        success: false,
        status: 401,
        message: 'Invalid email or password.',
      });

      renderWithProviders(<LoginPage />, { initialEntries: ['/login'] });

      await user.type(screen.getByPlaceholderText('name@example.com'), 'asha@example.com');
      await user.type(screen.getByPlaceholderText('••••••••'), 'WrongPass1!');
      await user.click(screen.getByRole('button', { name: /sign in/i }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Invalid email or password.');

      mockApi.login.mockResolvedValueOnce({
        success: true,
        data: {
          token: makeMockJwt({ id: 'cust-1', role: 'customer' }),
          refreshToken: makeMockJwt({ id: 'cust-1', type: 'refresh' }),
          user: {
            _id: 'cust-1',
            name: 'Asha Mehta',
            email: 'asha@example.com',
            role: 'customer',
            favorites: [],
          },
        },
      });

      await user.clear(screen.getByPlaceholderText('••••••••'));
      await user.type(screen.getByPlaceholderText('••••••••'), 'Password123!');
      await user.click(screen.getByRole('button', { name: /sign in/i }));

      await waitFor(() => {
        expect(mockApi.login).toHaveBeenCalledTimes(2);
      });
    });
  });

  describe('RegisterPage', () => {
    it('validates customer and merchant required fields, password rules, and mismatch', async () => {
      const user = userEvent.setup();
      renderWithProviders(<RegisterPage />, { initialEntries: ['/register'] });

      await user.click(screen.getByRole('button', { name: /create customer account/i }));

      expect(await screen.findByText('Full name is required.')).toBeInTheDocument();
      expect(screen.getByText('Email address is required.')).toBeInTheDocument();
      expect(screen.getByText('Password is required.')).toBeInTheDocument();
      expect(screen.getByText('Please confirm your password.')).toBeInTheDocument();
      expect(
        screen.getByText('Please read and accept the Terms & Conditions and Privacy Policy to continue.')
      ).toBeInTheDocument();
      expect(screen.getByRole('checkbox')).not.toBeChecked();

      // Switching to Business Owner requires phone
      await user.click(screen.getByRole('button', { name: /business owner/i }));
      expect(screen.getByRole('heading', { name: 'Register Your Storefront' })).toBeInTheDocument();

      await user.type(screen.getByLabelText(/full name/i), 'Rohan Merchant');
      await user.type(screen.getByLabelText(/email address/i), 'rohan@shop.test');
      await user.type(screen.getByPlaceholderText(/at least 8 chars/i), 'Password123!');
      await user.type(screen.getByPlaceholderText('Re-enter password'), 'Different123!');
      await user.click(screen.getByRole('button', { name: /register as merchant & setup store/i }));

      expect(
        await screen.findByText('Phone number is required for merchant storefront contact.')
      ).toBeInTheDocument();
      expect(screen.getByText('Passwords do not match.')).toBeInTheDocument();
      expect(mockApi.register).not.toHaveBeenCalled();
    });

    it('submits valid registration and displays API duplicate/success states', async () => {
      const user = userEvent.setup();
      renderWithProviders(<RegisterPage />, { initialEntries: ['/register'] });

      mockApi.register.mockResolvedValueOnce({
        success: false,
        message: 'An account with this email address already exists.',
      });

      await user.type(screen.getByLabelText(/full name/i), 'Asha Mehta');
      await user.type(screen.getByLabelText(/email address/i), 'asha@example.com');
      await user.type(screen.getByPlaceholderText(/at least 8 chars/i), 'Password123!');
      await user.type(screen.getByPlaceholderText('Re-enter password'), 'Password123!');
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: /create customer account/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'An account with this email address already exists.'
      );

      mockApi.register.mockResolvedValueOnce({
        success: true,
        data: {
          token: makeMockJwt({ id: 'cust-2', role: 'customer' }),
          refreshToken: makeMockJwt({ id: 'cust-2', type: 'refresh' }),
          user: {
            _id: 'cust-2',
            name: 'Asha Mehta',
            email: 'asha.new@example.com',
            role: 'customer',
            favorites: [],
          },
        },
      });

      await user.clear(screen.getByLabelText(/email address/i));
      await user.type(screen.getByLabelText(/email address/i), 'asha.new@example.com');
      await user.click(screen.getByRole('button', { name: /create customer account/i }));

      expect(await screen.findByRole('status')).toHaveTextContent(
        'Account created successfully! Redirecting...'
      );
    });
  });

  describe('Protected Routes & Navigation Guards', () => {
    it('redirects unauthenticated visitors on protected routes to /login', async () => {
      window.history.pushState({}, '', '/customer/orders');
      render(<App />);

      expect(await screen.findByPlaceholderText('name@example.com')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
    });

    it('blocks customer role from merchant and admin routes with UnauthorizedPage', async () => {
      seedLocalUserSession({
        _id: 'cust-1',
        name: 'Customer Viewer',
        email: 'cust@example.com',
        role: 'customer',
      });

      window.history.pushState({}, '', '/business/dashboard');
      const { unmount } = render(<App />);

      expect(await screen.findByText('Permission Required')).toBeInTheDocument();
      expect(screen.getByText(/restricted to verified merchants/i)).toBeInTheDocument();
      unmount();

      window.history.pushState({}, '', '/admin/dashboard');
      render(<App />);

      expect(await screen.findByText('Permission Required')).toBeInTheDocument();
      expect(screen.getByText(/restricted to platform administrators/i)).toBeInTheDocument();
    });

    it('allows SuperAdmin into /admin/dashboard after auth hydration', async () => {
      seedLocalUserSession({
        _id: 'sa-1',
        name: 'Platform SuperAdmin',
        email: 'super@localhub.test',
        role: 'superadmin',
      });
      mockApi.getSuperAdminOverview.mockResolvedValue({
        success: true,
        data: makeSampleSuperAdminOverview({
          kpis: { totalCustomers: 42, allTimeCustomers: 42 },
        }),
      });

      window.history.pushState({}, '', '/admin/dashboard');
      render(<App />);

      expect(await screen.findByText('SuperAdmin Dashboard Overview')).toBeInTheDocument();
      expect(await screen.findByText('Total Registered Customers')).toBeInTheDocument();
    });
  });
});
