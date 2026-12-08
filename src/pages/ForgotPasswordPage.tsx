import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { Mail, ArrowLeft, ArrowRight, AlertCircle, CheckCircle2, KeyRound } from 'lucide-react';

export const ForgotPasswordPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const t = setTimeout(() => setCooldownSeconds(c => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSeconds]);

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || cooldownSeconds > 0) return;

    const cleanEmail = email.trim();
    if (!cleanEmail || !emailRegex.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    setLoading(true);
    setError(null);

    const res = await api.forgotPassword(cleanEmail.toLowerCase());
    setLoading(false);

    if (res.success) {
      setSubmittedMessage(
        res.message ||
          'If an account with that email address exists, password reset instructions have been sent.'
      );
    } else {
      if ((res as any).status === 429) {
        const wait = Math.max(5, Math.min(120, Number((res as any).retryAfterSeconds || 15)));
        setCooldownSeconds(wait);
      }
      setError(res.message || 'Unable to process request right now. Please try again.');
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-2xl font-black text-neutral-900 dark:text-white"
          >
            <span className="w-8 h-8 rounded-lg bg-amber-500 text-neutral-950 font-black flex items-center justify-center text-lg">
              L
            </span>
            <span>LocalHub</span>
          </Link>
          <h1 className="text-xl font-bold text-neutral-900 dark:text-white">
            Forgot Your Password?
          </h1>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Enter your account email address and we will send secure reset instructions if an account exists.
          </p>
        </div>

        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-5 shadow-xl">
          {submittedMessage ? (
            <div className="space-y-4 text-center py-2">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                  Check Your Email
                </h2>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {submittedMessage}
                </p>
              </div>
              <div className="pt-2 flex flex-col gap-2">
                <Link
                  to="/login"
                  className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Return to Sign In
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setSubmittedMessage(null);
                    setEmail('');
                  }}
                  className="text-[11px] font-semibold text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                >
                  Try another email address
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {error && (
                <div
                  role="alert"
                  className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
                    cooldownSeconds > 0
                      ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-300/60 dark:border-amber-800'
                      : 'bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>
                    {error}
                    {cooldownSeconds > 0 ? ` Retry available in ${cooldownSeconds}s.` : ''}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="email"
                    required
                    disabled={loading}
                    value={email}
                    onChange={e => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="name@example.com"
                    className="w-full pl-10 pr-4 py-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 disabled:opacity-60"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || cooldownSeconds > 0}
                className="w-full py-2.5 px-4 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs shadow-md hover:bg-amber-500 hover:text-black dark:hover:bg-amber-400 dark:hover:text-black transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {loading
                  ? 'Sending Reset Link...'
                  : cooldownSeconds > 0
                    ? `Try Again in ${cooldownSeconds}s`
                    : 'Send Reset Instructions'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <p className="text-center text-xs text-neutral-500 pt-2">
                Remembered your password?{' '}
                <Link to="/login" className="font-bold text-amber-600 dark:text-amber-400 hover:underline">
                  Back to Sign In
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
