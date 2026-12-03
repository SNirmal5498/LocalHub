import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { Lock, Eye, EyeOff, AlertCircle, CheckCircle2, ArrowRight, ShieldCheck } from 'lucide-react';

export function validatePasswordMatch(password: string, confirmPassword: string): string | null {
  if (!password) return 'Password is required.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password cannot exceed 128 characters.';
  if (!/[A-Za-z]/.test(password) || !/[0-9!@#$%^&*(),.?":{}|<>_\-\\[\]/~`+=;']/.test(password)) {
    return 'Include at least one letter and one number or symbol.';
  }
  if (password !== confirmPassword) {
    return 'Passwords do not match.';
  }
  return null;
}

export const ResetPasswordPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get('token') || '').trim();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const hasMinLen = password.length >= 8;
  const hasLetter = /[A-Za-z]/.test(password);
  const hasNumOrSymbol = /[0-9!@#$%^&*(),.?":{}|<>_\-\\[\]/~`+=;']/.test(password);
  const passwordsMatch = Boolean(password) && password === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || successMsg) return;

    if (!token) {
      setError('Password reset token is missing. Please request a new reset link.');
      return;
    }

    const validationError = validatePasswordMatch(password, confirmPassword);
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);
    setError(null);

    const res = await api.resetPassword({ token, password, confirmPassword });
    setLoading(false);

    if (res.success) {
      setSuccessMsg(
        res.message || 'Your password has been reset successfully. Please sign in with your new password.'
      );
    } else {
      setError(res.message || 'Unable to reset password. The link may be invalid or expired.');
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
            Set New Password
          </h1>
          <p className="text-xs text-neutral-500">
            Choose a strong password to secure your LocalHub account
          </p>
        </div>

        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-5 shadow-xl">
          {!token && !successMsg ? (
            <div className="text-center space-y-4 py-2">
              <div className="w-12 h-12 rounded-2xl bg-red-500/10 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                  Missing Reset Token
                </h2>
                <p className="text-xs text-neutral-600 dark:text-neutral-400">
                  This password reset link is incomplete or invalid. Please request a fresh link.
                </p>
              </div>
              <Link
                to="/forgot-password"
                className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center justify-center gap-1.5"
              >
                Request New Reset Link
              </Link>
            </div>
          ) : successMsg ? (
            <div className="text-center space-y-4 py-2">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                  Password Updated
                </h2>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {successMsg}
                </p>
              </div>
              <Link
                to="/login"
                className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center justify-center gap-1.5"
              >
                Continue to Sign In <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {error && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    disabled={loading}
                    value={password}
                    onChange={e => {
                      setPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="At least 8 characters"
                    className="w-full pl-10 pr-9 py-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 p-1 rounded-md"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    disabled={loading}
                    value={confirmPassword}
                    onChange={e => {
                      setConfirmPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Re-enter your new password"
                    className="w-full pl-10 pr-9 py-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(prev => !prev)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200 p-1 rounded-md"
                  >
                    {showConfirmPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {/* Password Strength Guidance */}
              <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-800 space-y-1 text-[11px]">
                <p className="font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5 mb-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-500" /> Password requirements:
                </p>
                <p className={hasMinLen ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-500'}>
                  {hasMinLen ? '✓' : '•'} Minimum 8 characters
                </p>
                <p className={hasLetter ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-500'}>
                  {hasLetter ? '✓' : '•'} At least one letter
                </p>
                <p className={hasNumOrSymbol ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-500'}>
                  {hasNumOrSymbol ? '✓' : '•'} At least one number or special character
                </p>
                <p className={passwordsMatch ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-500'}>
                  {passwordsMatch ? '✓' : '•'} Passwords match
                </p>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs shadow-md hover:bg-amber-500 hover:text-black dark:hover:bg-amber-400 dark:hover:text-black transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {loading ? 'Updating Password...' : 'Reset Password'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <p className="text-center text-xs text-neutral-500 pt-1">
                Need another link?{' '}
                <Link to="/forgot-password" className="font-bold text-amber-600 dark:text-amber-400 hover:underline">
                  Request again
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
