import React, { useEffect, useState } from 'react';
import {
  CreditCard,
  ShieldCheck,
  XCircle,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Clock,
  X,
} from 'lucide-react';
import { OnlinePaymentSession, Order } from '../../types/index.js';
import { api } from '../../services/api.js';
import { formatCurrency } from '../../utils/currency.js';

interface OnlinePaymentModalProps {
  order: Pick<Order, '_id' | 'orderNumber' | 'businessName' | 'totalAmount' | 'paymentStatus'>;
  session: OnlinePaymentSession | null;
  initialError?: string | null;
  onSuccess: (updatedOrder: Order) => void;
  onAttemptUpdated?: (updatedOrder: Order) => void;
  onClose: () => void;
}

declare global {
  interface Window {
    Razorpay?: any;
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise(resolve => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export const OnlinePaymentModal: React.FC<OnlinePaymentModalProps> = ({
  order,
  session: initialSession,
  initialError = null,
  onSuccess,
  onAttemptUpdated,
  onClose,
}) => {
  const [session, setSession] = useState<OnlinePaymentSession | null>(initialSession);
  const [phase, setPhase] = useState<
    | 'ready'
    | 'processing'
    | 'verifying'
    | 'verification_required'
    | 'success'
    | 'failed'
    | 'cancelled'
    | 'expired'
  >(initialError ? 'failed' : 'ready');
  const [statusMsg, setStatusMsg] = useState<string | null>(initialError);
  const [lastPaymentId, setLastPaymentId] = useState<string | null>(null);
  const [sandboxMethod, setSandboxMethod] = useState<'upi' | 'card' | 'netbanking'>('upi');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSession(initialSession);
    if (initialError) {
      setPhase(/verification|progress|authorized/i.test(initialError) ? 'verification_required' : 'failed');
      setStatusMsg(initialError);
    } else if (initialSession?.expiresAt && new Date(initialSession.expiresAt).getTime() <= Date.now()) {
      setPhase('expired');
      setStatusMsg('This payment session has expired. Please start a fresh payment attempt.');
    } else {
      setPhase('ready');
      setStatusMsg(null);
    }
  }, [initialSession, initialError]);

  useEffect(() => {
    if (phase !== 'ready' || !session?.expiresAt) return;
    const msLeft = new Date(session.expiresAt).getTime() - Date.now();
    if (msLeft <= 0) {
      setPhase('expired');
      setStatusMsg('This payment session timed out before confirmation. Please retry cleanly.');
      return;
    }
    const timer = setTimeout(() => {
      setPhase('expired');
      setStatusMsg('This payment session timed out before confirmation. Please retry cleanly.');
      void api
        .reportPaymentAttemptOutcome(order._id, {
          providerOrderId: session.providerOrderId,
          status: 'expired',
          reason: 'Payment checkout session timed out before customer completed payment',
        })
        .then(res => {
          if (res.data) onAttemptUpdated?.(res.data as Order);
        });
    }, Math.min(msLeft, 60 * 60 * 1000));
    return () => clearTimeout(timer);
  }, [phase, session?.expiresAt, session?.providerOrderId, order._id, onAttemptUpdated]);

  const handleReconcileStatus = async () => {
    setBusy(true);
    setPhase('verifying');
    setStatusMsg('Checking authoritative payment status with gateway...');
    const recRes = await api.reconcileOrderPayment(order._id, lastPaymentId || undefined);
    setBusy(false);

    if (recRes.success && recRes.data) {
      const updatedOrder = recRes.data as Order;
      onAttemptUpdated?.(updatedOrder);
      if (updatedOrder.paymentStatus === 'paid') {
        setPhase('success');
        setStatusMsg('Payment confirmed securely!');
        onSuccess(updatedOrder);
        return;
      }
      if (updatedOrder.paymentStatus === 'failed') {
        setPhase('failed');
        setStatusMsg(recRes.message || 'Payment attempt failed permanently.');
        return;
      }
      const gwSt = updatedOrder.paymentGateway?.status;
      if (gwSt === 'authorized' || gwSt === 'processing' || gwSt === 'verification_required') {
        setPhase('verification_required');
        setStatusMsg(
          recRes.message ||
            'Payment is awaiting bank capture/verification. Refresh again shortly before retrying.'
        );
      } else if (gwSt === 'expired') {
        setPhase('expired');
        setStatusMsg(recRes.message || 'Payment session expired cleanly. You may retry payment.');
      } else if (gwSt === 'failed') {
        setPhase('failed');
        setStatusMsg(recRes.message || 'Payment failed. You can safely retry.');
      } else {
        setPhase('verification_required');
        setStatusMsg(recRes.message || 'No confirmed charge found yet. Refresh shortly or retry safely.');
      }
    } else {
      setPhase('verification_required');
      setStatusMsg(recRes.message || 'Unable to reach gateway right now. Check status from your order page.');
    }
  };

  const handleLaunchRazorpay = async () => {
    if (!session) return;
    setBusy(true);
    setPhase('processing');
    setStatusMsg('Loading secure Razorpay checkout...');

    const loaded = await loadRazorpayScript();
    if (!loaded || !window.Razorpay) {
      setBusy(false);
      setPhase('failed');
      setStatusMsg('Unable to load Razorpay checkout SDK. Check network connection or retry.');
      return;
    }

    const rzp = new window.Razorpay({
      key: session.publicKeyId,
      amount: session.amountPaise,
      currency: session.currency,
      name: session.businessName || 'LocalHub',
      description: `Order #${session.orderNumber}`,
      order_id: session.providerOrderId,
      prefill: {
        name: session.customerName,
        ...(session.customerEmail ? { email: session.customerEmail } : {}),
        ...(session.customerPhone ? { contact: session.customerPhone } : {}),
      },
      handler: async (resp: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }) => {
        setLastPaymentId(resp.razorpay_payment_id || null);
        setPhase('verifying');
        setStatusMsg('Payment verification in progress — confirming cryptographic signature on server...');
        const verifyRes = await api.verifyOnlinePayment(order._id, {
          providerOrderId: resp.razorpay_order_id,
          providerPaymentId: resp.razorpay_payment_id,
          signature: resp.razorpay_signature,
        });
        setBusy(false);

        if (verifyRes.success && verifyRes.verified && verifyRes.data) {
          setPhase('success');
          setStatusMsg('Payment verified securely!');
          onSuccess(verifyRes.data as Order);
        } else if ((verifyRes.processing || verifyRes.authorized) && verifyRes.data) {
          setPhase('verification_required');
          setStatusMsg(
            verifyRes.message ||
              'Payment authorized by your bank; awaiting capture confirmation. Avoid retrying to prevent duplicate charges.'
          );
          onAttemptUpdated?.(verifyRes.data as Order);
        } else if (!verifyRes.status || /network|failed to fetch|timeout/i.test(verifyRes.message || '')) {
          const intRes = await api.reportPaymentAttemptOutcome(order._id, {
            providerOrderId: resp.razorpay_order_id || session.providerOrderId,
            providerPaymentId: resp.razorpay_payment_id,
            status: 'interrupted',
            reason: 'Network interruption occurred while verifying payment with server.',
          });
          setPhase('verification_required');
          setStatusMsg(
            'A network interruption occurred during verification. Refresh status to confirm whether your bank captured the payment before retrying.'
          );
          if (intRes.data) {
            onAttemptUpdated?.(intRes.data as Order);
          }
        } else {
          setPhase('failed');
          setStatusMsg(verifyRes.message || 'Payment verification failed on server.');
        }
      },
      modal: {
        ondismiss: async () => {
          const cancelRes = await api.reportPaymentAttemptOutcome(order._id, {
            providerOrderId: session.providerOrderId,
            status: 'cancelled',
            reason: 'Customer closed checkout popup before completion',
          });
          setBusy(false);
          setPhase('cancelled');
          setStatusMsg('Payment popup was closed before completion. You can safely retry.');
          if (cancelRes.data) {
            onAttemptUpdated?.(cancelRes.data as Order);
          }
        },
      },
    });

    rzp.on('payment.failed', async (errResp: any) => {
      const reason =
        errResp?.error?.description ||
        errResp?.error?.reason ||
        'Payment declined by gateway';
      const failRes = await api.reportPaymentAttemptOutcome(order._id, {
        providerOrderId: session.providerOrderId,
        providerPaymentId: errResp?.error?.metadata?.payment_id,
        status: 'failed',
        reason,
      });
      setBusy(false);
      setPhase('failed');
      setStatusMsg(reason);
      if (failRes.data) {
        onAttemptUpdated?.(failRes.data as Order);
      }
    });

    rzp.open();
  };

  const handleMockAction = async (outcome: 'successful' | 'failed' | 'cancelled') => {
    if (!session) return;
    setBusy(true);
    setPhase(outcome === 'successful' ? 'verifying' : 'processing');
    setStatusMsg(
      outcome === 'successful'
        ? 'Payment verification in progress — validating signature & transaction amount on server...'
        : outcome === 'cancelled'
          ? 'Cancelling payment attempt...'
          : 'Recording simulated gateway failure...'
    );

    const res = await api.completeMockOnlinePayment(order._id, {
      providerOrderId: session.providerOrderId,
      outcome,
      method: sandboxMethod,
      reason:
        outcome === 'failed'
          ? 'Simulated bank/card decline (sandbox test)'
          : outcome === 'cancelled'
            ? 'Customer cancelled sandbox payment modal'
            : undefined,
    });
    setBusy(false);

    if (res.success && res.verified && res.data) {
      setPhase('success');
      setStatusMsg('Online payment verified and confirmed!');
      onSuccess(res.data as Order);
      return;
    }

    if (res.data) {
      onAttemptUpdated?.(res.data as Order);
    }

    if (outcome === 'cancelled') {
      setPhase('cancelled');
      setStatusMsg('Payment attempt cancelled. Your order awaits payment and you may retry cleanly.');
    } else {
      setPhase('failed');
      setStatusMsg(res.message || 'Simulated payment failed. You can safely retry.');
    }
  };

  const handleRetrySession = async () => {
    setBusy(true);
    setPhase('processing');
    setStatusMsg('Creating a fresh payment session on server...');
    const res = await api.createPaymentSession(order._id, { retry: true });
    setBusy(false);

    if (res.success && res.data) {
      setSession(res.data as OnlinePaymentSession);
      setPhase('ready');
      setStatusMsg(null);
    } else {
      setPhase('failed');
      setStatusMsg(res.message || 'Could not initialize a new payment attempt.');
    }
  };

  const isMock = session?.checkoutMode === 'mock_modal';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-neutral-100 dark:border-neutral-800">
          <div className="space-y-0.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              {session?.providerLabel || 'Secure Online Payment'}
            </span>
            <h3 className="text-base font-black text-neutral-900 dark:text-white">
              Complete Payment · #{order.orderNumber}
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close payment modal"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Authoritative Server Payable Amount */}
        <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/80 dark:border-neutral-700/60 space-y-1.5 text-xs">
          <div className="flex justify-between text-neutral-500">
            <span>Store</span>
            <span className="font-semibold text-neutral-900 dark:text-white">{order.businessName}</span>
          </div>
          {session && (
            <>
              <div className="flex justify-between text-neutral-500">
                <span>Receipt Ref</span>
                <span className="font-mono text-[11px] text-neutral-800 dark:text-neutral-200">
                  {session.receiptReference}
                </span>
              </div>
              <div className="flex justify-between text-neutral-500">
                <span>Attempt</span>
                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                  {session.attemptNumber} / {session.maxAttempts}
                </span>
              </div>
            </>
          )}
          <div className="flex justify-between items-baseline pt-2 border-t border-neutral-200 dark:border-neutral-700">
            <span className="font-bold text-neutral-700 dark:text-neutral-300">Server Payable Total</span>
            <span className="text-lg font-black text-neutral-900 dark:text-white tabular-nums">
              {formatCurrency(session?.amount ?? order.totalAmount)}
            </span>
          </div>
        </div>

        {statusMsg && (
          <div
            className={`p-3 rounded-xl text-xs flex items-start gap-2 ${
              phase === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/50'
                : phase === 'processing' || phase === 'verifying'
                  ? 'bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-900/50'
                  : phase === 'cancelled' || phase === 'expired' || phase === 'verification_required'
                    ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-900/50'
                    : 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/50'
            }`}
          >
            {phase === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : phase === 'processing' || phase === 'verifying' ? (
              <Clock className="w-4 h-4 shrink-0 mt-0.5 animate-pulse" />
            ) : phase === 'cancelled' || phase === 'expired' || phase === 'verification_required' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{statusMsg}</span>
          </div>
        )}

        {phase === 'ready' && session && (
          isMock ? (
            <div className="space-y-4">
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/40 text-[11px] text-amber-900 dark:text-amber-200">
                <strong>Sandbox Test Gateway:</strong> Simulates real cryptographic verification without charging real money or collecting card details.
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 block">
                  Simulated Payment Mode
                </label>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  {(
                    [
                      { id: 'upi', label: 'UPI' },
                      { id: 'card', label: 'Test Card' },
                      { id: 'netbanking', label: 'NetBanking' },
                    ] as const
                  ).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSandboxMethod(opt.id)}
                      className={`py-2 px-2.5 rounded-xl border font-semibold transition-colors ${
                        sandboxMethod === opt.id
                          ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200'
                          : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleMockAction('successful')}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <CreditCard className="w-4 h-4" />
                  Pay {formatCurrency(session.amount)} (Sandbox Success)
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleMockAction('failed')}
                    className="py-2 px-3 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 font-semibold text-xs hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                  >
                    Simulate Failure
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleMockAction('cancelled')}
                    className="py-2 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 font-semibold text-xs hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50"
                  >
                    Cancel Payment
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleLaunchRazorpay()}
              className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <CreditCard className="w-4 h-4" />
              Proceed to {session.providerLabel} Checkout ({formatCurrency(session.amount)})
            </button>
          )
        )}

        {(phase === 'failed' || phase === 'cancelled' || phase === 'expired' || phase === 'verification_required') && (
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300"
            >
              View Order Details
            </button>
            {phase === 'verification_required' ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReconcileStatus()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Check Payment Status
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRetrySession()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Payment
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
