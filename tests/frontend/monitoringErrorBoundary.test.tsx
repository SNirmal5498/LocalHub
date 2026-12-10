import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/common/ErrorBoundary.js';
import { redactClientSensitiveString } from '../../src/utils/errorMonitoring.js';

function ThrowingView(): React.ReactElement {
  throw new Error('Unexpected UI crash with Bearer test_secret_bearer_token_123');
}

describe('Frontend ErrorBoundary & Client Telemetry Sanitization', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('redacts sensitive tokens and query params from browser error strings', () => {
    const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ1MSJ9', 'fakeSigXYZ12345678'].join('.');
    const clean = redactClientSensitiveString(
      `Fetch error on /reset?token=secretReset123 Authorization: Bearer ${fakeJwt}`
    );
    expect(clean).not.toContain('secretReset123');
    expect(clean).not.toContain(fakeJwt);
    expect(clean).toContain('token=[REDACTED]');
    expect(clean).toContain('Bearer [REDACTED]');
  });

  it('catches rendering crashes cleanly, hides raw errors from users, and reports sanitized context', async () => {
    const consoleErrSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 202 }));

    render(
      <ErrorBoundary>
        <ThrowingView />
      </ErrorBoundary>
    );

    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.queryByText(/test_secret_bearer_token_123/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try Again/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Return Home/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/monitoring/client-error');
    const body = JSON.parse(String(init?.body || '{}'));
    expect(body.source).toBe('error_boundary');
    expect(body.message).toContain('Bearer [REDACTED]');
    expect(body.message).not.toContain('test_secret_bearer_token_123');

    consoleErrSpy.mockRestore();
  });
});
