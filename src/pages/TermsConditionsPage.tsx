import React from 'react';
import { Link } from 'react-router-dom';
import { FileText, AlertTriangle, Scale, ArrowRight } from 'lucide-react';
import { usePlatformSettings } from '../context/PlatformSettingsContext.js';
import {
  CURRENT_TERMS_VERSION,
  LEGAL_PLACEHOLDERS,
  LEGAL_POLICIES_EFFECTIVE_DATE,
} from '../config/legalPolicies.js';
import { PolicyConsentBanner } from '../components/common/PolicyConsentBanner.js';

const SECTIONS = [
  { id: 'acceptance', title: '1. Acceptance & Eligibility' },
  { id: 'customer-accounts', title: '2. Customer Accounts & Loyalty Rules' },
  { id: 'merchant-terms', title: '3. Merchant Registration & Storefronts' },
  { id: 'listings-pricing', title: '4. Listings, Descriptions & Pricing Accuracy' },
  { id: 'orders-refunds', title: '5. Orders, Cancellations, Returns & Refunds' },
  { id: 'fulfillment', title: '6. Pickup & Delivery Responsibilities' },
  { id: 'payments', title: '7. Payments & Third-Party Gateways' },
  { id: 'reviews-conduct', title: '8. Reviews, Prohibited Content & Acceptable Use' },
  { id: 'suspension-disputes', title: '9. Suspension, Termination & Disputes' },
  { id: 'liability-law', title: '10. Liability, Governing Law & Updates' },
];

export const TermsConditionsPage: React.FC = () => {
  const { publicSettings } = usePlatformSettings();
  const brandName = publicSettings.platformName || 'LocalHub';

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-8">
      {/* Header */}
      <header className="space-y-4">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-bold">
          <FileText className="w-3.5 h-3.5" />
          <span>Terms & Conditions</span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-black text-neutral-900 dark:text-white tracking-tight">
          {brandName} Terms & Conditions
        </h1>
        <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
          Effective Date: <strong>{LEGAL_POLICIES_EFFECTIVE_DATE}</strong> · Terms Version:{' '}
          <code className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[11px]">
            {CURRENT_TERMS_VERSION}
          </code>
        </p>

        {/* Legal Counsel Review Notice */}
        <div className="rounded-2xl border border-amber-300/80 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/25 p-4 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1 leading-relaxed">
            <p className="font-bold">Draft Terms Pending Legal Counsel & Jurisdiction Review</p>
            <p className="text-[11px] opacity-90">
              These Terms & Conditions align with the actual workflows implemented in {brandName}. Liability caps, commercial settlement terms, consumer-protection notices, governing law, and entity disclosures marked in brackets require review by qualified legal counsel before commercial production operation.
            </p>
          </div>
        </div>
      </header>

      <PolicyConsentBanner />

      {/* Quick Navigation */}
      <nav
        aria-label="Terms and conditions sections"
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

      {/* Sections */}
      <div className="space-y-6 text-xs sm:text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
        <section
          id="acceptance"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            1. Acceptance & Eligibility
          </h2>
          <p className="text-xs">
            By registering an account or placing an order on {brandName}, operated by {LEGAL_PLACEHOLDERS.legalEntityName} ({LEGAL_PLACEHOLDERS.registeredAddress}), you confirm that you are legally able to enter into binding agreements under applicable local laws and agree to these Terms & Conditions and our{' '}
            <Link to="/privacy" className="text-amber-600 dark:text-amber-400 font-semibold underline">
              Privacy Policy
            </Link>
            . Account registration requires explicit, unchecked consent prior to submission.
          </p>
        </section>

        <section
          id="customer-accounts"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            2. Customer Accounts, Security & Loyalty Rules
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Account Security:</strong> Keep your login credentials confidential and notify support promptly if you suspect unauthorized access.</li>
            <li><strong>Loyalty & Referrals:</strong> Loyalty points, tiers, and referral credits (when enabled by platform settings) are promotional platform credits with no cash withdrawal or monetary transfer value. Points may be reversed when qualifying orders are refunded or cancelled, and self-referral or duplicate claim abuse is prohibited.</li>
          </ul>
        </section>

        <section
          id="merchant-terms"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            3. Merchant Registration & Storefront Responsibilities
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Verification:</strong> Storefront applications undergo platform administrator review (`pending` / `under_review` / `active`) before appearing publicly or accepting orders.</li>
            <li><strong>Catalog & Fulfillment:</strong> Merchants are solely responsible for the legality, quality, safety, licensing, inventory accuracy, tax treatment, and timely preparation of products, services, and merchant-specific promotional offers listed under their business.</li>
            <li><strong>No Unauthorized Cross-Access:</strong> Merchants must only manage their own business assets and orders and may not alter platform-wide loyalty balances or commission settings.</li>
          </ul>
        </section>

        <section
          id="listings-pricing"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            4. Listings, Descriptions & Authoritative Pricing
          </h2>
          <p className="text-xs">
            {brandName} validates item availability, coupon eligibility, delivery charges, taxes, and final order totals on the backend at checkout. If a merchant updates pricing while items are in your cart, checkout presents the updated authoritative server total for explicit confirmation before order placement.
          </p>
        </section>

        <section
          id="orders-refunds"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            5. Orders, Cancellations, Returns & Refunds
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Order Lifecycle:</strong> Placed orders await merchant confirmation/acceptance and progress through documented status updates visible in your order history.</li>
            <li><strong>Cancellations, Returns & Refunds:</strong> Eligibility depends on order fulfillment stage, merchant response, and platform review policies. Approved online payment refunds are processed back through the verified payment provider according to gateway settlement timelines; Cash on Delivery orders are reconciled per store/admin review.</li>
          </ul>
        </section>

        <section
          id="fulfillment"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            6. Pickup & Delivery Responsibilities
          </h2>
          <p className="text-xs">
            Customers must provide accurate delivery addresses, contact details, and valid pickup/delivery verification codes (such as pickup OTPs where configured). Delivery availability and fees follow merchant delivery zone rules or configured delivery partner coverage.
          </p>
        </section>

        <section
          id="payments"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            7. Payments & Third-Party Payment Providers
          </h2>
          <p className="text-xs">
            Supported payment methods include Cash on Delivery / Pay at Store and online payments (when enabled via Razorpay). Online payment transactions are additionally governed by the payment processor&apos;s terms, webhook verification rules, and card/banking network policies.
          </p>
        </section>

        <section
          id="reviews-conduct"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            8. Reviews, Prohibited Content & Acceptable Use
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li>Reviews must reflect genuine customer experiences; business owners may not submit self-reviews for their own storefront.</li>
            <li>Users may not upload malicious files, impersonate other roles, attempt injection attacks, bypass API rate limits, scrape private user records, or harass merchants, drivers, or support staff.</li>
          </ul>
        </section>

        <section
          id="suspension-disputes"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white">
            9. Account Suspension, Termination & Disputes
          </h2>
          <p className="text-xs">
            Platform administrators may suspend or disable accounts, listings, or reviews that violate these terms, involve suspected fraud, or pose safety/security risks, with administrative audit logging. Customers and merchants can raise order disputes, returns, and support tickets through their dashboards or the{' '}
            <Link to="/contact" className="text-amber-600 dark:text-amber-400 font-semibold underline">
              Support & Contact
            </Link>{' '}
            page.
          </p>
        </section>

        <section
          id="liability-law"
          className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3"
        >
          <h2 className="text-base sm:text-lg font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Scale className="w-4 h-4 text-amber-500" />
            10. Availability, Limitation of Liability & Governing Provisions
          </h2>
          <ul className="list-disc pl-5 space-y-1.5 text-xs">
            <li><strong>Platform Availability:</strong> {brandName} operates on a best-effort basis and may enter maintenance mode or pause registrations/listings temporarily.</li>
            <li><strong>Marketplace Role & Liability (Legal Review Placeholder):</strong> Independent merchants remain responsible for fulfilling goods and services they sell. Standard statutory disclaimers, consumer rights carve-outs, and aggregate liability limits are subject to legal counsel review under applicable local law.</li>
            <li><strong>Governing Law & Jurisdiction:</strong> {LEGAL_PLACEHOLDERS.governingLaw}</li>
            <li><strong>Contact & Updates:</strong> Questions regarding these terms may be sent to {publicSettings.supportEmail || '[SUPPORT EMAIL NOT SET]'} ({LEGAL_PLACEHOLDERS.privacyOfficerContact}). Updated versions require explicit user confirmation rather than silent retroactive consent.</li>
          </ul>
          <div className="pt-2 flex flex-wrap items-center gap-4 text-xs font-semibold">
            <Link
              to="/privacy"
              className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 hover:underline"
            >
              Read Privacy Policy <ArrowRight className="w-3.5 h-3.5" />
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
