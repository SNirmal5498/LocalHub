import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/api.js', async () => {
  const m = await import('./helpers/mockApi.js');
  return m.createApiModuleMock();
});

import App from '../../src/App.js';
import { Footer } from '../../src/components/layout/Footer.js';
import { RegisterPage } from '../../src/pages/RegisterPage.js';
import { PolicyConsentBanner } from '../../src/components/common/PolicyConsentBanner.js';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from '../../src/config/legalPolicies.js';
import { mockApi, resetMockApi, seedLocalUserSession } from './helpers/mockApi.js';
import { makeMockJwt } from './helpers/mockApi.js';
import { renderWithProviders } from './helpers/testHarness.js';

describe('Legal Policies, Footer Links, Routes & Explicit Consent', () => {
  beforeEach(() => {
    resetMockApi();
  });

  it('renders dedicated /privacy and /terms routes with placeholders and section navigation', async () => {
    window.history.pushState({}, '', '/privacy');
    const { unmount } = render(<App />);

    expect(
      await screen.findByRole('heading', { name: /LocalHub Privacy Policy/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/\[LEGAL ENTITY NAME/i)).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: /Privacy policy sections/i })
    ).toBeInTheDocument();
    unmount();

    window.history.pushState({}, '', '/terms');
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: /LocalHub Terms & Conditions/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/\[GOVERNING JURISDICTION/i)).toBeInTheDocument();
    expect(
      screen.getByRole('navigation', { name: /Terms and conditions sections/i })
    ).toBeInTheDocument();
  });

  it('links footer Privacy and Terms directly to /privacy and /terms', async () => {
    renderWithProviders(<Footer />);

    const privacyLink = await screen.findByRole('link', { name: 'Privacy Policy' });
    const termsLink = screen.getByRole('link', { name: 'Terms & Conditions' });
    const shortPrivacyLink = screen.getByRole('link', { name: 'Privacy' });
    const shortTermsLink = screen.getByRole('link', { name: 'Terms' });

    expect(privacyLink).toHaveAttribute('href', '/privacy');
    expect(termsLink).toHaveAttribute('href', '/terms');
    expect(shortPrivacyLink).toHaveAttribute('href', '/privacy');
    expect(shortTermsLink).toHaveAttribute('href', '/terms');
  });

  it('enforces unchecked policy acceptance on RegisterPage and submits versions cleanly', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RegisterPage />, { initialEntries: ['/register'] });

    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).not.toBeChecked();

    expect(screen.getByRole('link', { name: 'Terms & Conditions' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');

    await user.type(screen.getByLabelText(/full name/i), 'Kavya Rao');
    await user.type(screen.getByLabelText(/email address/i), 'kavya@example.com');
    await user.type(screen.getByPlaceholderText(/at least 8 chars/i), 'SecurePass1!');
    await user.type(screen.getByPlaceholderText('Re-enter password'), 'SecurePass1!');

    // Submit without checking consent must block
    await user.click(screen.getByRole('button', { name: /create customer account/i }));
    expect(
      await screen.findByText(
        'Please read and accept the Terms & Conditions and Privacy Policy to continue.'
      )
    ).toBeInTheDocument();
    expect(mockApi.register).not.toHaveBeenCalled();

    mockApi.register.mockResolvedValueOnce({
      success: true,
      data: {
        token: makeMockJwt({ id: 'cust-legal-1', role: 'customer' }),
        refreshToken: makeMockJwt({ id: 'cust-legal-1', type: 'refresh' }),
        user: {
          _id: 'cust-legal-1',
          name: 'Kavya Rao',
          email: 'kavya@example.com',
          role: 'customer',
          favorites: [],
        },
      },
    });

    await user.click(checkbox);
    expect(checkbox).toBeChecked();
    await user.click(screen.getByRole('button', { name: /create customer account/i }));

    await waitFor(() => {
      expect(mockApi.register).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'kavya@example.com',
          acceptedPolicies: true,
          acceptedTermsVersion: CURRENT_TERMS_VERSION,
          acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
        })
      );
    });
  });

  it('does not auto-mark existing users as consented and records explicit consent confirmation', async () => {
    const user = userEvent.setup();
    const existingUser = {
      _id: 'cust-legacy-1',
      name: 'Legacy User',
      email: 'legacy@example.com',
      role: 'customer' as const,
      favorites: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    seedLocalUserSession(existingUser);

    mockApi.acceptPolicies.mockResolvedValueOnce({
      success: true,
      data: {
        ...existingUser,
        legalConsent: {
          termsAccepted: true,
          termsVersion: CURRENT_TERMS_VERSION,
          privacyAccepted: true,
          privacyVersion: CURRENT_PRIVACY_VERSION,
          acceptedAt: new Date().toISOString(),
        },
      },
    });

    renderWithProviders(<PolicyConsentBanner />);

    expect(
      await screen.findByText(/Your account does not yet have a recorded acceptance/i)
    ).toBeInTheDocument();

    const confirmCheckbox = screen.getByRole('checkbox');
    const confirmBtn = screen.getByRole('button', { name: /Confirm Acceptance/i });
    expect(confirmCheckbox).not.toBeChecked();
    expect(confirmBtn).toBeDisabled();

    await user.click(confirmCheckbox);
    expect(confirmBtn).toBeEnabled();
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(mockApi.acceptPolicies).toHaveBeenCalledWith({
        acceptedTerms: true,
        acceptedPrivacy: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      });
    });

    expect(await screen.findByText(/Policy acceptance recorded/i)).toBeInTheDocument();
  });
});
