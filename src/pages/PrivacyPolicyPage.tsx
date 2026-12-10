import React from 'react';
import { Link } from 'react-router-dom';
import { Shield, Info, Lock, Mail, AlertTriangle, ArrowRight } from 'lucide-react';
import { usePlatformSettings } from '../context/PlatformSettingsContext.js';
import {
  CURRENT_PRIVACY_VERSION,
  LEGAL_PLACEHOLDERS,
  LEGAL_POLICIES_EFFECTIVE_DATE,
} from '../config/legalPolicies.js';
import { PolicyConsentBanner } from '../components/common/PolicyConsentBanner.js';

const SECTIONS = [
  { id: 'overview', title: '1. Overview & Legal Notice' },
  { id: 'registration-profile', title: '2. Registration & Profile Data' },
  { id: 'merchant-customer', title: '3. Customer & Merchant Information' },
  { id: 'orders-payments', title: '4. Orders, Carts, Loyalty & Payments' },
  { id: 'social-support', title: '5. Reviews, Favourites, Messages & Support' },
  { id: 'location-uploads', title: '6. Location Data & Uploaded Files' },
  { id: 'storage-logs', title: '7. Browser Storage, Auth Tokens & Technical Logs' },
  { id: 'third-party', title: '8. Third-Party Services & Deployment State' },
  { id: 'security-retention', title: '9. Security, Sharing, Retention & Deletion' },
  { id: 'rights-contact', title: '10. Your Choices, Rights & Contact Details' },
];

export const PrivacyPolicyPage: React.FC = () => {
  const { publicSettings } = usePlatformSettings();
  const brandName = publicSettings.platformName || 'LocalHub';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-8">
      {/* Header */}
      <header className="space-y-4">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-bold">
          <Shield className="w-3.5 h-3.5" />
          <span>Privacy Policy</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-black text-neutral-900 dark:text-white tracking-tight">
          {brandName} Privacy Policy
        </h1>
        <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
          Effective Date: <strong>{LEGAL_POLICIES_EFFECTIVE_DATE}</strong> · Policy Version:{' '}
          <code className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[11px]">
            {CURRENT_PRIVACY_VERSION}
          </code>
        </p>

        {/* Legal Counsel Review Notice */}
        <div className="rounded-2xl border border-amber-300/80 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/25 p-4 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1 leading-relaxed">
            <p className="font-bold">Draft Document Requiring Operator Completion & Legal Review</p>
            <p className="text-[11px] opacity-90">
              This policy accurately describes how the {brandName} application currently processes data, and uses bracketed placeholders where legal entity details, statutory retention timelines, and regional regulatory disclosures must be completed and reviewed by a qualified legal professional prior to commercial launch.
            </p>
          </div>
        </div>
      </header>

      <PolicyConsentBanner />

      {/* Quick Jump Links */}
      <nav
        aria-label="Privacy policy sections"
        className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5"
      >
        <h2 className="text-xs font-black uppercase tracking-wider text-neutral-500 mb-3">
          Quick Navigation
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          {SECTIONS.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className="text-neutral-700 dark:text-neutral-300 hover:text-amber-600 dark:hover:text-amber-400 font-medium transition-colors"
            >
              {s.title}
            </a>
          ))}
        </div>
      </nav>

      {/* Content Sections */}
      <div className="space-y-6 text-xs sm:text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
        <section
          id="overview"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            1. Overview & Operator Details
          </h2>
          <p>
            {brandName} is a local multi-vendor storefront and neighborhood commerce platform connecting local customers with independent businesses.
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Platform Operator:</strong> {LEGAL_PLACEHOLDERS.legalEntityName}</li>
            <li><strong>Registration Identifier:</strong> {LEGAL_PLACEHOLDERS.registrationNumber}</li>
            <li><strong>Registered Business Address:</strong> {LEGAL_PLACEHOLDERS.registeredAddress}</li>
            <li>
              <strong>Support Contact:</strong> {publicSettings.supportEmail || '[SUPPORT EMAIL NOT SET]'}
              {publicSettings.supportPhone ? ` · ${publicSettings.supportPhone}` : ''}
            </li>
          </ul>
        </section>

        <section
          id="registration-profile"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            2. Information Collected During Registration & Profile Management
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Account Credentials & Identity:</strong> Full name, email address, optional customer phone number (required for business owners), role selection (customer or business owner), bcrypt-hashed password, and optional referral code used at sign-up.</li>
            <li><strong>Profile & Addresses:</strong> Optional profile image, saved delivery addresses (recipient name, phone, house/street/area/city/state/postal code/country, landmark, address type, and optional map coordinates), and last login timestamp.</li>
            <li><strong>Notification & Legal Preferences:</strong> Your notification channel preferences (in-app alerts, optional SMS/WhatsApp transactional or promotional opt-ins) and explicit acceptance records (`termsAccepted`, `privacyAccepted`, version, and timestamp) when submitted.</li>
          </ul>
        </section>

        <section
          id="merchant-customer"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            3. Customer vs. Business Owner Information
          </h2>
          <p className="text-xs">
            In addition to personal account credentials, merchants provide public storefront information (business name, category, store address, public store email and phone, opening hours, store logo/cover photos, product/service catalogs, pricing, delivery zones, and promotional offers) plus verification/onboarding documents reviewed by platform administrators. Delivery personnel accounts (when assigned) view minimized delivery/pickup details required to complete an order.
          </p>
        </section>

        <section
          id="orders-payments"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            4. Orders, Carts, Loyalty Points & Payment Records
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Cart & Order Records:</strong> Shopping cart selections, ordered items, server-calculated subtotals, discounts, delivery fees, taxes, fulfillment type (pickup or delivery), pickup verification OTPs where applicable, status history, cancellations, refunds, and generated PDF invoices/receipts.</li>
            <li><strong>Payments:</strong> Cash on Delivery / Pay at Store selections and online payment session metadata (payment status, gateway order/payment IDs, refund records). <strong>{brandName} does not collect or store raw debit/credit card numbers or CVV codes on its own servers</strong>—online payment instruments are handled directly by the configured third-party payment gateway.</li>
            <li><strong>Loyalty & Referrals:</strong> Customer loyalty point balances, tier status, immutable earn/redeem/expiry ledger entries, and referral invitation attribution/verification records.</li>
          </ul>
        </section>

        <section
          id="social-support"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            5. Reviews, Favourites, Messages & Support Requests
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Reviews:</strong> Storefront and product ratings, written review comments, and review moderation statuses displayed publicly with reviewer attribution.</li>
            <li><strong>Favourites, Wishlists & Recently Viewed:</strong> Kept private per authenticated account (guests browsing without signing in store local lists only inside their browser).</li>
            <li><strong>Messaging & Support:</strong> Inquiries sent through store messaging, the public Contact form, order-specific chat streams, return requests, disputes, and support tickets (including optional evidence attachments).</li>
          </ul>
        </section>

        <section
          id="location-uploads"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            6. Location Data & Uploaded Files
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Location & Maps:</strong> Customer delivery coordinates and storefront coordinates are used to compute distance, display interactive store maps, and evaluate merchant delivery zone serviceability.</li>
            <li><strong>Uploaded Media & Documents:</strong> Profile images, product photos, business logos, and support/return evidence (JPEG, PNG, WebP images and supported PDF documents) undergo file extension, MIME type, magic-byte, and file-size validation on the server. Support and return evidence is handled with owner-restricted access.</li>
          </ul>
        </section>

        <section
          id="storage-logs"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            7. Browser Storage, Authentication & Technical Logs
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Authentication & Browser Storage:</strong> Signed-in sessions use Bearer JWT access tokens and refresh tokens stored in browser <code className="px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800">localStorage</code> (<code className="px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800">localhub_token</code>, <code className="px-1 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800">localhub_refresh_token</code>) along with UI theme and guest cart state—rather than advertising tracking cookies. If your hosting proxy introduces session cookies, inspect the operator&apos;s cookie notice.</li>
            <li><strong>Technical & Audit Logs:</strong> Backend server logs record timestamps, HTTP methods, normalized route paths, status codes, durations, correlation IDs, and administrative audit trails. Passwords, JWTs, API keys, database URIs, cookies, and payment signatures are automatically redacted from operational and error logs.</li>
            <li><strong>Client Crash Capture:</strong> Unexpected UI rendering crashes are caught by an ErrorBoundary and transmitted without local session tokens or raw form values.</li>
          </ul>
        </section>

        <section
          id="third-party"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            8. Third-Party Services & Deployment Configuration Status
          </h2>
          <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 p-3.5 text-xs flex items-start gap-2.5">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <p>
              <strong>Important Distinction:</strong> The integrations below are supported in code, but are only active when configured by the deployment operator using environment credentials:
            </p>
          </div>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Database Hosting:</strong> MongoDB / MongoDB Atlas (<code className="px-1 rounded bg-neutral-100 dark:bg-neutral-800">MONGO_URI</code>).</li>
            <li><strong>Media Storage (Optional):</strong> Cloudinary for hosted product, business, profile, and evidence files.</li>
            <li><strong>Payments (Optional):</strong> Razorpay for online checkout and refunds when <code className="px-1 rounded bg-neutral-100 dark:bg-neutral-800">PAYMENT_GATEWAY_MODE=razorpay</code>.</li>
            <li><strong>Communications (Optional):</strong> SMTP or Resend for transactional emails; Twilio or MSG91 for SMS; Meta Cloud API for WhatsApp; external delivery partner webhooks when enabled.</li>
            <li><strong>Maps & Error Tracking:</strong> OpenStreetMap / Leaflet map tiles for storefront/checkout maps; optional Sentry DSN and critical alert webhooks for error monitoring.</li>
          </ul>
        </section>

        <section
          id="security-retention"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-500" />
            9. Security Practices, Sharing & Retention
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Sharing:</strong> Customer order and fulfillment details are shared only with the fulfilled storefront merchant (and assigned delivery contact where applicable) and configured infrastructure providers strictly necessary to deliver your order or operate the platform. LocalHub does not sell personal information.</li>
            <li><strong>Security Controls Implemented:</strong> Passwords are hashed using bcrypt, access relies on short-lived JWTs and revocable refresh-token families, endpoints enforce role-based access control, rate limiting, CORS origin restrictions, NoSQL injection filtering, schema validation, HTTPS transport headers in production, and log credential redaction. No internet system can guarantee absolute security.</li>
            <li><strong>Data Retention & Backups:</strong> {LEGAL_PLACEHOLDERS.retentionSchedule} Encrypted backup snapshots follow configured backup retention cycles before automatic pruning.</li>
          </ul>
        </section>

        <section
          id="rights-contact"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Mail className="w-4 h-4 text-amber-500" />
            10. Your Rights, Deletion Requests & Updates
          </h2>
          <p className="text-xs">
            You may update your profile details, saved delivery addresses, and SMS/WhatsApp/promotional opt-in preferences anytime from your{' '}
            <Link to="/profile" className="text-amber-600 dark:text-amber-400 font-semibold underline">
              Profile Settings
            </Link>
            . To request data export, correction of account records, or account deletion/anonymization, please contact platform support or use the{' '}
            <Link to="/contact" className="text-amber-600 dark:text-amber-400 font-semibold underline">
              Support & Contact
            </Link>{' '}
            page. Self-service automated account deletion and statutory export workflows require legal/operational verification prior to activation.
          </p>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Privacy / Grievance Contact:</strong> {LEGAL_PLACEHOLDERS.privacyOfficerContact}</li>
            <li><strong>Platform Support Email:</strong> {publicSettings.supportEmail || '[SUPPORT EMAIL NOT SET]'}</li>
            <li><strong>Policy Updates:</strong> Material updates increment the policy version identifier. Existing users are never silently marked as having accepted updated versions.</li>
          </ul>
          <div className="pt-2 flex flex-wrap items-center gap-4 text-xs font-semibold">
            <Link
              to="/terms"
              className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 hover:underline"
            >
              Read Terms & Conditions <ArrowRight className="w-3.5 h-3.5" />
            </Link>
            <Link to="/contact" className="text-neutral-600 dark:text-neutral-400 hover:underline">
              Contact Support
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
};
