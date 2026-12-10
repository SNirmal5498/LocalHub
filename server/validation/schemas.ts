import { s } from '../utils/schema.js';

export const idParamSchema = s.object({ id: s.id('record ID') });
export const businessIdParamSchema = s.object({ businessId: s.id('business ID') });
export const productIdParamSchema = s.object({ productId: s.id('product ID') });
export const addressIdParamSchema = s.object({ addressId: s.id('address ID') });

export const loginBodySchema = s.object(
  {
    email: s.email('email address'),
    password: s.string({ min: 1, max: 128, trim: false, label: 'Password' }),
  },
  { unknownKeys: 'reject', label: 'Login payload' }
);

export const registerBodySchema = s.object(
  {
    name: s.string({ min: 2, max: 100, label: 'Full name' }),
    email: s.email('email address'),
    phone: s.string({ min: 0, max: 30, allowEmpty: true, label: 'Phone number' }).nullable().optional(),
    password: s.string({ min: 1, max: 200, trim: false, label: 'Password' }),
    confirmPassword: s.string({ min: 0, max: 200, trim: false, allowEmpty: true, label: 'Confirm password' }).optional(),
    role: s.string({ min: 0, max: 40, allowEmpty: true, label: 'Role' }).nullable().optional(),
    profileImage: s.string({ min: 0, max: 6_000_000, trim: false, allowEmpty: true, label: 'Profile image' }).optional(),
    referralCode: s.string({ min: 0, max: 40, allowEmpty: true, label: 'Referral code' }).optional(),
    acceptedPolicies: s.boolean({ label: 'Policy acceptance' }).optional(),
    acceptedTermsVersion: s.string({ min: 0, max: 64, allowEmpty: true, label: 'Terms version' }).optional(),
    acceptedPrivacyVersion: s.string({ min: 0, max: 64, allowEmpty: true, label: 'Privacy version' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Registration payload' }
);

export const acceptPoliciesBodySchema = s.object(
  {
    acceptedTerms: s.boolean({ label: 'Terms acceptance' }),
    acceptedPrivacy: s.boolean({ label: 'Privacy Policy acceptance' }),
    termsVersion: s.string({ min: 0, max: 64, allowEmpty: true, label: 'Terms version' }).optional(),
    privacyVersion: s.string({ min: 0, max: 64, allowEmpty: true, label: 'Privacy version' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Policy consent payload' }
);

export const refreshBodySchema = s.object(
  {
    refreshToken: s.string({ min: 10, max: 4096, label: 'Refresh token' }),
  },
  { unknownKeys: 'reject', label: 'Token refresh payload' }
);

export const forgotPasswordBodySchema = s.object(
  {
    email: s.email('email address'),
  },
  { unknownKeys: 'reject', label: 'Forgot password payload' }
);

export const resetPasswordBodySchema = s.object(
  {
    token: s.string({ min: 1, max: 256, label: 'Reset token' }),
    password: s.string({ min: 1, max: 200, trim: false, label: 'Password' }),
    confirmPassword: s.string({ min: 0, max: 200, trim: false, allowEmpty: true, label: 'Confirm password' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Password reset payload' }
);

export const geocodeQuerySchema = s.object(
  {
    address: s.string({ max: 250, allowEmpty: true, label: 'Address' }).optional(),
    city: s.string({ max: 120, allowEmpty: true, label: 'City' }).optional(),
    state: s.string({ max: 120, allowEmpty: true, label: 'State' }).optional(),
    postalCode: s.string({ max: 24, allowEmpty: true, label: 'Postal code' }).optional(),
    country: s.string({ max: 80, allowEmpty: true, label: 'Country' }).optional(),
  },
  { unknownKeys: 'allow', label: 'Geocode query' }
);

export const businessListQuerySchema = s.object(
  {
    q: s.string({ max: 150, allowEmpty: true, label: 'Search query' }).optional(),
    category: s.string({ max: 120, allowEmpty: true, label: 'Category' }).optional(),
    city: s.string({ max: 120, allowEmpty: true, label: 'City' }).optional(),
    sort: s
      .enum(['distance', 'rating', 'reviews', 'name', 'recent', 'featured', ''], 'sort')
      .optional(),
    lat: s.number({ coerce: true, min: -90, max: 90, label: 'Latitude' }).optional(),
    lng: s.number({ coerce: true, min: -180, max: 180, label: 'Longitude' }).optional(),
    radius: s.number({ coerce: true, min: 0.1, max: 500, label: 'Radius' }).optional(),
  },
  { unknownKeys: 'allow', label: 'Business filter query' }
);

export const offerValidateBodySchema = s.object(
  {
    businessId: s.id('business ID'),
    couponCode: s
      .union(
        [
          s.string({ min: 1, max: 80, allowEmpty: true, label: 'Coupon code' }),
          s.array(s.string({ max: 80, allowEmpty: true, label: 'Coupon code item' }), {
            max: 10,
            label: 'Coupon codes',
          }),
        ],
        { label: 'Coupon code' }
      )
      .nullable()
      .optional(),
    subtotal: s.number({ coerce: true, min: 0, max: 100_000_000, label: 'Subtotal' }).optional(),
    items: s
      .array(
        s.object({
          productId: s.string({ min: 1, max: 120, label: 'Product ID' }).optional(),
          product: s.string({ min: 1, max: 120, label: 'Product ID' }).optional(),
          variantId: s.string({ max: 120, allowEmpty: true, label: 'Variant ID' }).nullable().optional(),
          quantity: s.number({ coerce: true, integer: true, min: 1, max: 1000, label: 'Quantity' }),
        }),
        { min: 0, max: 100, label: 'Cart items' }
      )
      .optional(),
  },
  { unknownKeys: 'allow', label: 'Coupon validation payload' }
);

export const inventoryAdjustBodySchema = s.object(
  {
    action: s.enum(['add', 'reduce', 'set'], 'Inventory action'),
    quantity: s.number({ coerce: true, integer: true, min: 0, max: 1_000_000, label: 'Quantity' }),
    variantId: s.id('variant ID').nullable().optional(),
    expectedStock: s
      .number({ coerce: true, integer: true, min: 0, max: 1_000_000, label: 'Expected stock' })
      .nullable()
      .optional(),
    reason: s.string({ max: 300, allowEmpty: true, label: 'Reason' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Inventory adjustment payload' }
);

export const inventoryThresholdBodySchema = s.object(
  {
    lowStockThreshold: s
      .number({ coerce: true, integer: true, min: 0, max: 100_000, label: 'Low stock threshold' })
      .optional(),
    trackInventory: s.boolean({ label: 'Track inventory' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Inventory threshold payload' }
);

export const paymentSessionBodySchema = s.object(
  {
    idempotencyKey: s.string({ max: 160, allowEmpty: true, label: 'Idempotency key' }).optional(),
    retry: s.boolean({ label: 'Retry flag' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Payment session payload' }
);

export const paymentVerifyBodySchema = s.object(
  {
    providerOrderId: s.string({ max: 160, allowEmpty: true, label: 'Provider order ID' }).optional(),
    providerPaymentId: s.string({ max: 160, allowEmpty: true, label: 'Provider payment ID' }).optional(),
    signature: s.string({ max: 512, allowEmpty: true, label: 'Payment signature' }).optional(),
    razorpay_order_id: s.string({ max: 160, allowEmpty: true, label: 'Razorpay order ID' }).optional(),
    razorpay_payment_id: s.string({ max: 160, allowEmpty: true, label: 'Razorpay payment ID' }).optional(),
    razorpay_signature: s.string({ max: 512, allowEmpty: true, label: 'Razorpay signature' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Payment verification payload' }
);

export const paymentAttemptOutcomeBodySchema = s.object(
  {
    providerOrderId: s.string({ max: 160, allowEmpty: true, label: 'Provider order ID' }).optional(),
    providerPaymentId: s.string({ max: 160, allowEmpty: true, label: 'Provider payment ID' }).optional(),
    status: s.enum(['failed', 'cancelled', 'expired'], 'Payment attempt status'),
    reason: s.string({ max: 400, allowEmpty: true, label: 'Failure reason' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Payment attempt outcome payload' }
);

export const paymentMockCompleteBodySchema = s.object(
  {
    providerOrderId: s.string({ max: 160, allowEmpty: true, label: 'Provider order ID' }).optional(),
    outcome: s.enum(['successful', 'failed', 'cancelled', 'expired'], 'Mock outcome').optional(),
    method: s.string({ max: 30, allowEmpty: true, label: 'Payment method' }).optional(),
    reason: s.string({ max: 400, allowEmpty: true, label: 'Reason' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Mock payment payload' }
);

export const contactSupportBodySchema = s.object(
  {
    name: s.string({ min: 2, max: 120, label: 'Full name' }),
    email: s.email('email address'),
    subject: s.string({ min: 3, max: 200, label: 'Subject' }),
    message: s.string({ min: 10, max: 3000, label: 'Message' }),
    phone: s.string({ max: 30, allowEmpty: true, label: 'Phone number' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Contact support payload' }
);

export const businessInquiryBodySchema = s.object(
  {
    businessId: s.id('business ID'),
    name: s.string({ min: 2, max: 120, label: 'Name' }).optional(),
    email: s.email('email address').optional(),
    subject: s.string({ max: 200, allowEmpty: true, label: 'Subject' }).optional(),
    message: s.string({ min: 2, max: 3000, label: 'Message' }),
    phone: s.string({ max: 30, allowEmpty: true, label: 'Phone' }).optional(),
  },
  { unknownKeys: 'allow', label: 'Business inquiry payload' }
);

export const adminAccountStatusBodySchema = s.object(
  {
    status: s.enum(['active', 'suspended', 'disabled', 'inactive'], 'Account status'),
    reason: s.string({ max: 500, allowEmpty: true, label: 'Reason' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Account status payload' }
);

export const adminBusinessReviewStateBodySchema = s.object(
  {
    action: s.enum(['mark_under_review', 'request_changes', 'reopen'], 'Review state action'),
    reason: s.string({ max: 1000, allowEmpty: true, label: 'Reason' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Review state payload' }
);

export const adminProductModerationBodySchema = s.object(
  {
    action: s.enum(['hide', 'restore', 'approve_review', 'flag_review'], 'Moderation action'),
    reason: s.string({ max: 1000, allowEmpty: true, label: 'Moderation reason' }).optional(),
  },
  { unknownKeys: 'reject', label: 'Product moderation payload' }
);
