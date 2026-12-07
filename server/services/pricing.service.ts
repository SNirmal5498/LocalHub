import { ClientSession } from 'mongoose';
import {
  AuditLog,
  Business,
  Category,
  DeliveryZone,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import { isProductInInactiveCategory } from './productQuery.js';
import {
  buildDeliveryEstimateSummary,
  computeHaversineKm,
  evaluateBusinessDelivery,
  DeliveryEvaluationResult,
  matchAddressAgainstZoneList,
  normalizePostalCode,
  resolveEffectivePlatformDeliveryConfig,
  resolveValidBusinessCoordinates,
} from './deliveryZone.service.js';
import { calculateIsOpenNow, getNextOpeningWindowLabel } from '../db/mongo.js';
import { getActiveDeliveryProviderAdapter } from './deliveryProvider/registry.js';
import {
  buildProviderDropoffAddress,
  buildProviderPickupAddress,
} from './deliveryProvider/helpers.js';
import {
  AppliedOfferSummary,
  EvaluatedCartLine,
  evaluateOfferForCart,
  OfferServiceError,
} from './offer.service.js';
import { formatCurrency, fromPaise, toPaise } from '../utils/currency.js';
import { formatVariantLabel } from '../utils/variantValidation.js';
import { getPaymentProviderConfigStatus } from './paymentProvider/registry.js';

export interface CheckoutPaymentOptionInfo {
  method: 'online' | 'cod' | 'pay_at_store';
  label: string;
  eligible: boolean;
  reasonCode: string | null;
  reason: string;
  dueTiming: string;
  instructions: string;
  maxAmount?: number | null;
}

export interface CheckoutPaymentOptionsMap {
  online: CheckoutPaymentOptionInfo;
  cod: CheckoutPaymentOptionInfo;
  pay_at_store: CheckoutPaymentOptionInfo;
}

export function evaluatePaymentOptionsForCheckout(params: {
  business: any;
  deliveryType: 'delivery' | 'pickup';
  deliveryFulfillmentMode: 'merchant' | 'third_party';
  totalAmount: number;
  platformDeliveryConfig?: {
    platformDeliveryEnabled?: boolean;
    pickupEnabled?: boolean;
    merchantDeliveryEnabled?: boolean;
    thirdPartyDeliveryEnabled?: boolean;
  } | null;
}): CheckoutPaymentOptionsMap {
  const { business, deliveryType, deliveryFulfillmentMode, totalAmount } = params;
  const gwStatus = getPaymentProviderConfigStatus();
  const payCfg = business?.paymentSettings || {};
  const platDelCfg = params.platformDeliveryConfig || {};
  const platformAllowsDelivery =
    platDelCfg.platformDeliveryEnabled !== false &&
    (deliveryFulfillmentMode === 'third_party'
      ? platDelCfg.thirdPartyDeliveryEnabled !== false
      : platDelCfg.merchantDeliveryEnabled !== false);
  const platformAllowsPickup = platDelCfg.pickupEnabled !== false;

  const codEnabled = payCfg.codEnabled !== false;
  const payAtStoreEnabled = payCfg.payAtStoreEnabled !== false;
  const allowCodWithThirdParty = payCfg.allowCodWithThirdParty !== false;
  const rawMaxCod = Number(payCfg.maxCodOrderAmount);
  const hasMaxCod = Number.isFinite(rawMaxCod) && rawMaxCod > 0;
  const maxCodOrderAmount = hasMaxCod ? rawMaxCod : null;

  let codEligible = true;
  let codReasonCode: string | null = null;
  let codReason = 'Pay cash when your order arrives at your delivery address.';

  if (deliveryType !== 'delivery') {
    codEligible = false;
    codReasonCode = 'INVALID_PAYMENT_FULFILMENT_COMBINATION';
    codReason = 'Pickup orders must use Pay at Store or Online Payment instead of Cash on Delivery.';
  } else if (!platformAllowsDelivery) {
    codEligible = false;
    codReasonCode = 'PLATFORM_DELIVERY_DISABLED';
    codReason = 'Cash on Delivery is unavailable because platform delivery is currently disabled.';
  } else if (business?.deliveryAvailable === false) {
    codEligible = false;
    codReasonCode = 'DELIVERY_NOT_AVAILABLE';
    codReason = 'Cash on Delivery is unavailable because delivery is disabled for this store.';
  } else if (!codEnabled) {
    codEligible = false;
    codReasonCode = 'COD_DISABLED_FOR_STORE';
    codReason = 'Cash on Delivery is not offered by this merchant.';
  } else if (deliveryFulfillmentMode === 'third_party' && !allowCodWithThirdParty) {
    codEligible = false;
    codReasonCode = 'COD_UNAVAILABLE_THIRD_PARTY';
    codReason =
      'Cash on Delivery is not available for third-party courier deliveries on this store.';
  } else if (hasMaxCod && totalAmount > rawMaxCod) {
    codEligible = false;
    codReasonCode = 'COD_AMOUNT_LIMIT_EXCEEDED';
    codReason = `Cash on Delivery is available only up to ${formatCurrency(rawMaxCod)} for this store (order total: ${formatCurrency(totalAmount)}).`;
  }

  let pasEligible = true;
  let pasReasonCode: string | null = null;
  let pasReason = 'Pay at the merchant store counter when collecting your order.';

  if (deliveryType !== 'pickup') {
    pasEligible = false;
    pasReasonCode = 'INVALID_PAYMENT_FULFILMENT_COMBINATION';
    pasReason = 'Delivery orders cannot use Pay at Store; choose Cash on Delivery or Online Payment.';
  } else if (!platformAllowsPickup) {
    pasEligible = false;
    pasReasonCode = 'PLATFORM_PICKUP_DISABLED';
    pasReason = 'Pay at Store is unavailable because store pickup is disabled platform-wide.';
  } else if (business?.pickupAvailable === false) {
    pasEligible = false;
    pasReasonCode = 'PICKUP_NOT_AVAILABLE';
    pasReason = 'Pay at Store is unavailable because store pickup is disabled for this store.';
  } else if (!payAtStoreEnabled) {
    pasEligible = false;
    pasReasonCode = 'PAY_AT_STORE_DISABLED';
    pasReason = 'Pay at Store is not offered by this merchant.';
  }

  return {
    online: {
      method: 'online',
      label: 'Online Payment',
      eligible: Boolean(gwStatus.configured),
      reasonCode: gwStatus.configured ? null : 'ONLINE_GATEWAY_NOT_CONFIGURED',
      reason: gwStatus.configured
        ? `Verified checkout via ${gwStatus.providerLabel}.`
        : 'Unsupported payment method "online". No online payment gateway is configured on this server.',
      dueTiming: 'Pay immediately at checkout',
      instructions: gwStatus.configured
        ? 'Your payment is verified immediately online before order dispatch.'
        : 'Online payments are currently offline.',
    },
    cod: {
      method: 'cod',
      label: 'Cash on Delivery (COD)',
      eligible: codEligible,
      reasonCode: codReasonCode,
      reason: codReason,
      dueTiming: 'Pay upon delivery',
      instructions:
        typeof payCfg.codInstructions === 'string' && payCfg.codInstructions.trim()
          ? payCfg.codInstructions.trim()
          : 'Pay the exact order total at your doorstep upon arrival. Payment status stays pending until confirmed by the store or assigned courier.',
      maxAmount: maxCodOrderAmount,
    },
    pay_at_store: {
      method: 'pay_at_store',
      label: 'Pay at Store',
      eligible: pasEligible,
      reasonCode: pasReasonCode,
      reason: pasReason,
      dueTiming: 'Pay at store counter before handover',
      instructions:
        typeof payCfg.payAtStoreInstructions === 'string' && payCfg.payAtStoreInstructions.trim()
          ? payCfg.payAtStoreInstructions.trim()
          : 'Pay directly at the store counter when arriving for pickup. Store staff will confirm payment and verify Pickup OTP before handover.',
    },
  };
}

export const MAX_ITEM_QUANTITY = 100;

export class PricingError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'PRICING_VALIDATION_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'PricingError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface RawCartItemInput {
  productId?: unknown;
  product?: unknown;
  variantId?: unknown;
  name?: unknown;
  quantity?: unknown;
  price?: unknown;
  unitPrice?: unknown;
  variantPrice?: unknown;
  expectedUnitPrice?: unknown;
}

export interface NormalizedPricingItem {
  productId: string;
  variantId: string | null;
  quantity: number;
  expectedUnitPricePaise: number | null;
  submittedUnitPrices: Array<{ field: string; value: unknown; paise: number | null }>;
}

export interface VerifiedPricingLine {
  product: string;
  variantId: string | null;
  variantName: string;
  variantOptions: Record<string, string> | null;
  variantSku: string;
  sku: string;
  name: string;
  category: string;
  categoryId: string | null;
  price: number;
  originalPrice: number;
  lineSubtotal: number;
  quantity: number;
  image: string;
  stock: number;
  trackInventory: boolean;
}

export interface CheckoutMinimumOrderSummary {
  requiredMinimumAmount: number;
  requiredMinimumPaise: number;
  businessMinOrderAmount: number;
  zoneMinOrderAmount: number;
  zoneName: string | null;
  merchandiseSubtotal: number;
  discountAmount: number;
  eligibleMerchandiseSubtotal: number;
  eligibleMerchandisePaise: number;
  deliveryChargeExcluded: number;
  meetsMinOrder: boolean;
  shortfallAmount: number;
  shortfallPaise: number;
  hasMinimumOrder: boolean;
  message: string;
}

export function resolveBusinessMinOrderPaise(business: any): number {
  const rawPaise = Number(business?.minOrderAmountPaise);
  if (Number.isFinite(rawPaise) && rawPaise >= 0 && Number.isInteger(rawPaise)) {
    return rawPaise;
  }
  const rawAmount = Number(business?.minOrderAmount ?? 0);
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    return 0;
  }
  return toPaise(rawAmount);
}

export function evaluateMinimumOrderRequirement(params: {
  business: any;
  deliveryType: 'delivery' | 'pickup';
  deliveryEvaluation: DeliveryEvaluationResult;
  subtotalPaise: number;
  discountPaise: number;
  deliveryFeePaise: number;
}): CheckoutMinimumOrderSummary {
  const businessMinOrderPaise = resolveBusinessMinOrderPaise(params.business);
  const zoneMinOrderPaise =
    params.deliveryType === 'delivery' && params.deliveryEvaluation.matchedZone
      ? Math.max(0, toPaise(params.deliveryEvaluation.matchedZone.minOrderAmount || 0))
      : 0;
  const effectiveDeliveryMinPaise =
    params.deliveryType === 'delivery'
      ? Math.max(0, toPaise(params.deliveryEvaluation.effectiveMinOrder || 0))
      : 0;
  const requiredMinimumPaise = Math.max(
    businessMinOrderPaise,
    zoneMinOrderPaise,
    effectiveDeliveryMinPaise
  );
  const requiredMinimumAmount = fromPaise(requiredMinimumPaise);
  const eligibleMerchandisePaise = Math.max(0, params.subtotalPaise - params.discountPaise);
  const eligibleMerchandiseSubtotal = fromPaise(eligibleMerchandisePaise);
  const meetsMinOrder = requiredMinimumPaise === 0 || eligibleMerchandisePaise >= requiredMinimumPaise;
  const shortfallPaise = meetsMinOrder ? 0 : Math.max(0, requiredMinimumPaise - eligibleMerchandisePaise);
  const shortfallAmount = fromPaise(shortfallPaise);

  const scopeLabel =
    zoneMinOrderPaise > businessMinOrderPaise && params.deliveryEvaluation.matchedZone
      ? `delivery zone "${params.deliveryEvaluation.matchedZone.name}"`
      : String(params.business?.name || 'this store');

  const message = meetsMinOrder
    ? requiredMinimumPaise > 0
      ? `Minimum order requirement of ${formatCurrency(requiredMinimumAmount)} is met.`
      : 'No minimum order requirement for this store.'
    : `Minimum order amount for ${scopeLabel} is ${formatCurrency(requiredMinimumAmount)}. Eligible merchandise subtotal${params.discountPaise > 0 ? ' (after discount)' : ''}: ${formatCurrency(eligibleMerchandiseSubtotal)}. Add ${formatCurrency(shortfallAmount)} more to place order.`;

  return {
    requiredMinimumAmount,
    requiredMinimumPaise,
    businessMinOrderAmount: fromPaise(businessMinOrderPaise),
    zoneMinOrderAmount: fromPaise(zoneMinOrderPaise),
    zoneName: params.deliveryEvaluation.matchedZone?.name || null,
    merchandiseSubtotal: fromPaise(params.subtotalPaise),
    discountAmount: fromPaise(params.discountPaise),
    eligibleMerchandiseSubtotal,
    eligibleMerchandisePaise,
    deliveryChargeExcluded: fromPaise(params.deliveryFeePaise),
    meetsMinOrder,
    shortfallAmount,
    shortfallPaise,
    hasMinimumOrder: requiredMinimumPaise > 0,
    message,
  };
}

export interface AuthoritativePricingBreakdown {
  currency: 'INR';
  subtotal: number;
  discount: number;
  deliveryFee: number;
  taxAmount: number;
  taxConfigured: boolean;
  taxRatePercent: number | null;
  totalAmount: number;
  subtotalPaise: number;
  discountPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  appliedCoupon: string | null;
  appliedOfferId: string | null;
  appliedOfferTitle: string;
  appliedOfferSnapshot: AppliedOfferSummary['snapshot'] | null;
}

export type CartAvailabilityStatus =
  | 'in_stock'
  | 'limited_stock'
  | 'out_of_stock'
  | 'product_unavailable'
  | 'variant_unavailable'
  | 'exceeds_stock'
  | 'not_found';

export function validateStrictQuantity(rawQuantity: unknown, itemLabel: string): number {
  if (rawQuantity === undefined || rawQuantity === null) {
    throw new PricingError(
      400,
      `Invalid quantity for "${itemLabel}". Quantity is required and must be a positive integer.`,
      'INVALID_QUANTITY'
    );
  }
  if (typeof rawQuantity !== 'number' || !Number.isFinite(rawQuantity)) {
    throw new PricingError(
      400,
      `Invalid quantity for "${itemLabel}". Quantity must be a valid finite number.`,
      'INVALID_QUANTITY'
    );
  }
  if (!Number.isInteger(rawQuantity)) {
    throw new PricingError(
      400,
      `Invalid quantity for "${itemLabel}". Quantity must be a whole integer.`,
      'INVALID_QUANTITY'
    );
  }
  if (rawQuantity <= 0) {
    throw new PricingError(
      400,
      `Invalid quantity for "${itemLabel}". Quantity must be greater than zero.`,
      'INVALID_QUANTITY'
    );
  }
  if (rawQuantity > MAX_ITEM_QUANTITY) {
    throw new PricingError(
      400,
      `Invalid quantity for "${itemLabel}". Maximum allowed quantity per product is ${MAX_ITEM_QUANTITY}.`,
      'MAX_QUANTITY_EXCEEDED',
      { maxQuantity: MAX_ITEM_QUANTITY, requestedQuantity: rawQuantity }
    );
  }
  return rawQuantity;
}

function parseOptionalFinitePaise(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return NaN;
  return toPaise(raw);
}

/**
 * Normalizes and aggregates duplicate (productId, variantId) lines deterministically.
 */
export function normalizeAndAggregatePricingItems(rawItems: unknown): NormalizedPricingItem[] {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new PricingError(400, 'Valid businessId and non-empty items array are required.');
  }

  const aggregated = new Map<string, NormalizedPricingItem>();

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new PricingError(400, 'Each order item must be a valid object.');
    }

    const item = entry as RawCartItemInput;
    if (
      typeof item.productId === 'string' &&
      typeof item.product === 'string' &&
      item.productId.trim() &&
      item.product.trim() &&
      item.productId.trim() !== item.product.trim()
    ) {
      throw new PricingError(400, 'Conflicting productId and product fields in order item.');
    }

    const rawId = item.productId ?? item.product;
    if (typeof rawId !== 'string' || !rawId.trim()) {
      throw new PricingError(400, 'Each order item must include a valid productId.');
    }

    const productId = rawId.trim();
    const label = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : productId;

    let variantId: string | null = null;
    if (item.variantId !== undefined && item.variantId !== null && item.variantId !== '') {
      if (typeof item.variantId !== 'string') {
        throw new PricingError(400, `Invalid variantId for "${label}".`);
      }
      variantId = item.variantId.trim() || null;
    }

    const qty = validateStrictQuantity(item.quantity, label);
    const aggKey = variantId ? `${productId}::${variantId}` : productId;

    const currentEntry = aggregated.get(aggKey);
    const combined = (currentEntry?.quantity || 0) + qty;
    if (!Number.isSafeInteger(combined) || combined > MAX_ITEM_QUANTITY) {
      throw new PricingError(
        400,
        `Combined quantity for "${label}" exceeds the maximum allowed limit of ${MAX_ITEM_QUANTITY} per order.`
      );
    }

    const submittedUnitPrices = [...(currentEntry?.submittedUnitPrices || [])];
    if (item.unitPrice !== undefined) {
      const p = parseOptionalFinitePaise(item.unitPrice);
      submittedUnitPrices.push({ field: 'unitPrice', value: item.unitPrice, paise: p });
    }
    if (item.variantPrice !== undefined) {
      const p = parseOptionalFinitePaise(item.variantPrice);
      submittedUnitPrices.push({ field: 'variantPrice', value: item.variantPrice, paise: p });
    }
    if (item.price !== undefined) {
      const p = parseOptionalFinitePaise(item.price);
      submittedUnitPrices.push({ field: 'legacyPrice', value: item.price, paise: p });
    }

    const expPaise =
      item.expectedUnitPrice !== undefined && item.expectedUnitPrice !== null && item.expectedUnitPrice !== ''
        ? toPaise(item.expectedUnitPrice)
        : currentEntry?.expectedUnitPricePaise ?? null;

    aggregated.set(aggKey, {
      productId,
      variantId,
      quantity: combined,
      expectedUnitPricePaise: expPaise,
      submittedUnitPrices,
    });
  }

  return Array.from(aggregated.values());
}

/**
 * Resolves unit original & effective prices strictly from MongoDB product/variant records in paise.
 */
export function resolveProductOrVariantPricePaise(
  prod: any,
  variantId: string | null
): {
  unitPricePaise: number;
  originalPricePaise: number;
  matchedVariant: any | null;
  availableStock: number;
  trackInventory: boolean;
} {
  const prodHasVariants = Boolean(
    prod.hasVariants && Array.isArray(prod.variants) && prod.variants.length > 0
  );

  if (prodHasVariants) {
    if (!variantId) {
      throw new PricingError(
        400,
        `Please select a valid variant for "${prod.name}" before ordering.`,
        'VARIANT_REQUIRED'
      );
    }

    const matchedVariant = prod.variants.find((v: any) => String(v._id) === variantId);
    if (!matchedVariant) {
      throw new PricingError(
        400,
        `Selected variant for "${prod.name}" no longer exists.`,
        'VARIANT_UNAVAILABLE'
      );
    }
    if (matchedVariant.isActive === false) {
      throw new PricingError(
        400,
        `Selected variant "${matchedVariant.name}" for "${prod.name}" is currently unavailable.`,
        'VARIANT_UNAVAILABLE'
      );
    }

    const originalPricePaise = toPaise(matchedVariant.price);
    const hasSale =
      matchedVariant.discountPrice !== null &&
      matchedVariant.discountPrice !== undefined &&
      Number.isFinite(Number(matchedVariant.discountPrice));
    const unitPricePaise = hasSale ? toPaise(matchedVariant.discountPrice) : originalPricePaise;

    if (
      typeof matchedVariant.price !== 'number' ||
      !Number.isFinite(matchedVariant.price) ||
      unitPricePaise < 0 ||
      originalPricePaise < 0
    ) {
      throw new PricingError(
        400,
        `Invalid pricing configured for "${prod.name}" (${matchedVariant.name}).`
      );
    }

    const availableStock =
      typeof matchedVariant.stock === 'number' && Number.isFinite(matchedVariant.stock)
        ? matchedVariant.stock
        : 0;

    return {
      unitPricePaise,
      originalPricePaise,
      matchedVariant,
      availableStock,
      trackInventory: true,
    };
  }

  if (variantId) {
    throw new PricingError(
      400,
      `Selected variant "${variantId}" does not belong to "${prod.name}".`,
      'VARIANT_UNAVAILABLE'
    );
  }

  const originalPricePaise = toPaise(prod.price);
  const hasSale =
    prod.discountPrice !== null &&
    prod.discountPrice !== undefined &&
    Number.isFinite(Number(prod.discountPrice));
  const unitPricePaise = hasSale ? toPaise(prod.discountPrice) : originalPricePaise;

  if (
    typeof prod.price !== 'number' ||
    !Number.isFinite(prod.price) ||
    unitPricePaise < 0 ||
    originalPricePaise < 0
  ) {
    throw new PricingError(400, `Invalid pricing configured for "${prod.name}".`);
  }

  const tracksInventory = prod.trackInventory !== false;
  const availableStock =
    typeof prod.stock === 'number' && Number.isFinite(prod.stock) ? prod.stock : 0;

  return {
    unitPricePaise,
    originalPricePaise,
    matchedVariant: null,
    availableStock,
    trackInventory: tracksInventory,
  };
}

/**
 * Resolves customer-owned delivery address securely from profile + request fields.
 */
export async function resolveCheckoutDeliveryAddress(params: {
  userId?: string | null;
  deliveryType: 'pickup' | 'delivery';
  deliveryAddressId?: unknown;
  deliveryAddress?: Record<string, any> | null;
  session?: ClientSession;
}) {
  if (params.deliveryType !== 'delivery') return null;

  let rawAddrObj: Record<string, any> | null =
    params.deliveryAddress &&
    typeof params.deliveryAddress === 'object' &&
    !Array.isArray(params.deliveryAddress)
      ? { ...params.deliveryAddress }
      : null;

  let resolvedSavedId: string | null = null;

  if (params.deliveryAddressId !== undefined && params.deliveryAddressId !== null) {
    if (typeof params.deliveryAddressId !== 'string') {
      throw new PricingError(400, 'Invalid deliveryAddressId format.', 'INVALID_DELIVERY_ADDRESS_ID');
    }

    const trimmedAddressId = params.deliveryAddressId.trim();
    if (trimmedAddressId) {
      if (!params.userId) {
        throw new PricingError(
          401,
          'Authentication required to use a saved delivery address.',
          'AUTH_REQUIRED'
        );
      }
      const userQuery = User.findById(params.userId).select('addresses');
      const userDoc = params.session ? await userQuery.session(params.session) : await userQuery;
      const saved = Array.isArray((userDoc as any)?.addresses)
        ? (userDoc as any).addresses.find(
            (a: any) => String(a._id) === trimmedAddressId
          )
        : null;
      if (!saved) {
        throw new PricingError(
          404,
          'Selected saved delivery address was not found in your account.',
          'DELIVERY_ADDRESS_NOT_FOUND'
        );
      }

      // Strictly use saved DB address fields — never allow client-submitted deliveryAddress to override
      resolvedSavedId = String(saved._id);
      rawAddrObj = {
        addressId: resolvedSavedId,
        fullName: saved.fullName || '',
        phone: saved.phone || '',
        addressType: saved.addressType || 'Home',
        label: saved.label || saved.addressType || 'Home',
        houseNumber: saved.houseNumber || '',
        street: [saved.houseNumber, saved.street].filter(Boolean).join(', '),
        area: saved.area || '',
        landmark: saved.landmark || '',
        city: saved.city || '',
        state: saved.state || '',
        postalCode: saved.postalCode || '',
        country: saved.country || 'India',
        latitude: saved.latitude ?? null,
        longitude: saved.longitude ?? null,
      };
    } else if (!rawAddrObj) {
      throw new PricingError(
        400,
        'Delivery address is required for delivery orders.',
        'DELIVERY_ADDRESS_REQUIRED'
      );
    }
  }

  if (!rawAddrObj || typeof rawAddrObj.street !== 'string' || !rawAddrObj.street.trim()) {
    throw new PricingError(
      400,
      'Delivery address is required for delivery orders.',
      'DELIVERY_ADDRESS_REQUIRED'
    );
  }

  let parsedLat: number | null = null;
  let parsedLng: number | null = null;
  if (
    rawAddrObj.latitude !== undefined &&
    rawAddrObj.latitude !== null &&
    rawAddrObj.latitude !== '' &&
    rawAddrObj.longitude !== undefined &&
    rawAddrObj.longitude !== null &&
    rawAddrObj.longitude !== ''
  ) {
    const nLat = Number(rawAddrObj.latitude);
    const nLng = Number(rawAddrObj.longitude);
    if (
      Number.isFinite(nLat) &&
      Number.isFinite(nLng) &&
      nLat >= -90 &&
      nLat <= 90 &&
      nLng >= -180 &&
      nLng <= 180
    ) {
      parsedLat = Number(nLat.toFixed(6));
      parsedLng = Number(nLng.toFixed(6));
    }
  }

  return {
    addressId: resolvedSavedId,
    fullName: typeof rawAddrObj.fullName === 'string' ? rawAddrObj.fullName.trim() : '',
    phone: typeof rawAddrObj.phone === 'string' ? rawAddrObj.phone.trim() : '',
    addressType: typeof rawAddrObj.addressType === 'string' ? rawAddrObj.addressType.trim() : '',
    label: typeof rawAddrObj.label === 'string' ? rawAddrObj.label.trim() : '',
    houseNumber: typeof rawAddrObj.houseNumber === 'string' ? rawAddrObj.houseNumber.trim() : '',
    street: String(rawAddrObj.street || '').trim(),
    area: typeof rawAddrObj.area === 'string' ? rawAddrObj.area.trim() : '',
    landmark: typeof rawAddrObj.landmark === 'string' ? rawAddrObj.landmark.trim() : '',
    city: typeof rawAddrObj.city === 'string' ? rawAddrObj.city.trim() : '',
    state: typeof rawAddrObj.state === 'string' ? rawAddrObj.state.trim() : '',
    postalCode: typeof rawAddrObj.postalCode === 'string' ? rawAddrObj.postalCode.trim() : '',
    country:
      typeof rawAddrObj.country === 'string' && rawAddrObj.country.trim()
        ? rawAddrObj.country.trim()
        : 'India',
    latitude: parsedLat,
    longitude: parsedLng,
  };
}

/**
 * Full authoritative backend checkout pricing calculation.
 * Never trusts client unit prices, subtotals, discounts, delivery fees, tax, or totals.
 */
export async function calculateAuthoritativeCheckoutPricing(params: {
  businessId: unknown;
  items: unknown;
  deliveryType?: unknown;
  deliveryFulfillmentMode?: unknown;
  deliveryAddressId?: unknown;
  deliveryAddress?: Record<string, any> | null;
  couponCode?: unknown;
  userId?: string | null;
  strictStock?: boolean;
  enforceMinimumOrder?: boolean;
  session?: ClientSession;
}) {
  if (typeof params.businessId !== 'string' || !params.businessId.trim()) {
    throw new PricingError(400, 'Valid businessId and non-empty items array are required.');
  }
  const businessId = params.businessId.trim();
  const normalizedItems = normalizeAndAggregatePricingItems(params.items);

  const bizQuery = Business.findById(businessId).lean();
  const settingQuery = PlatformSetting.findOne({ key: 'global' }).lean();
  const [business, platformSettingDoc]: [any, any] = await Promise.all([
    params.session ? bizQuery.session(params.session) : bizQuery,
    params.session ? settingQuery.session(params.session) : settingQuery,
  ]);
  if (!business || business.isDeleted) {
    throw new PricingError(404, 'Business not found.');
  }
  if (business.status !== 'active') {
    throw new PricingError(400, 'This business is currently inactive or unavailable.');
  }

  const platformDeliveryCfg = resolveEffectivePlatformDeliveryConfig(platformSettingDoc);
  const deliveryType = params.deliveryType === undefined ? 'pickup' : params.deliveryType;
  if (deliveryType !== 'pickup' && deliveryType !== 'delivery') {
    throw new PricingError(400, 'Invalid deliveryType. Must be "pickup" or "delivery".');
  }

  const pickupSupported = platformDeliveryCfg.pickupEnabled && business.pickupAvailable === true;
  const deliverySupported =
    platformDeliveryCfg.platformDeliveryEnabled && business.deliveryAvailable === true;

  if (deliveryType === 'pickup' && !platformDeliveryCfg.pickupEnabled) {
    throw new PricingError(
      400,
      'In-store pickup is currently disabled platform-wide.',
      'PLATFORM_PICKUP_DISABLED'
    );
  }
  if (deliveryType === 'delivery' && !platformDeliveryCfg.platformDeliveryEnabled) {
    throw new PricingError(
      400,
      `Delivery is currently disabled platform-wide.${pickupSupported ? ' You may select In-Store Pickup instead.' : ''}`,
      'PLATFORM_DELIVERY_DISABLED'
    );
  }

  if (!pickupSupported && !deliverySupported) {
    throw new PricingError(
      400,
      `${business.name} currently has no fulfillment methods (pickup or delivery) available.`
    );
  }
  if (deliveryType === 'pickup') {
    if (business.pickupAvailable !== true) {
      throw new PricingError(400, `In-store pickup is not available for ${business.name}.`);
    }
    if (typeof business.address !== 'string' || !business.address.trim()) {
      throw new PricingError(400, `Pickup location is currently unavailable for ${business.name}.`);
    }
  } else if (business.deliveryAvailable !== true) {
    throw new PricingError(400, `Local delivery is not available for ${business.name}.`);
  }

  const resolvedAddress = await resolveCheckoutDeliveryAddress({
    userId: params.userId,
    deliveryType,
    deliveryAddressId: params.deliveryAddressId,
    deliveryAddress: params.deliveryAddress,
    session: params.session,
  });

  const productIds = Array.from(new Set(normalizedItems.map(i => i.productId)));
  const prodQuery = Product.find({ _id: { $in: productIds } });
  const catQuery = Category.find({ isActive: false }).select('_id name slug');
  const [products, inactiveCategories] = await Promise.all([
    params.session ? prodQuery.session(params.session) : prodQuery,
    params.session ? catQuery.session(params.session).lean() : catQuery.lean(),
  ]);
  const productMap = new Map(products.map(p => [String(p._id), p]));

  const distinctItemBusinesses = new Set<string>();
  for (const item of normalizedItems) {
    const prod = productMap.get(item.productId);
    if (prod && !prod.isDeleted && typeof prod.business === 'string' && prod.business.trim()) {
      distinctItemBusinesses.add(prod.business.trim());
    }
  }
  if (distinctItemBusinesses.size > 1) {
    throw new PricingError(
      400,
      'One merchant per checkout: your order cannot combine products from multiple stores.',
      'CROSS_MERCHANT_CHECKOUT_REJECTED'
    );
  }

  let subtotalPaise = 0;
  const untrackedNonVariantProductIds = new Set<string>();
  const evaluatedCartLines: EvaluatedCartLine[] = [];
  const verifiedItems: VerifiedPricingLine[] = [];
  const priceChanges: Array<{
    productId: string;
    variantId: string | null;
    name: string;
    variantName: string;
    previousUnitPrice: number;
    currentUnitPrice: number;
    quantity: number;
  }> = [];

  for (const item of normalizedItems) {
    const prod = productMap.get(item.productId);
    if (!prod) {
      throw new PricingError(400, `Product "${item.productId}" does not exist.`);
    }
    if (prod.isDeleted) {
      throw new PricingError(400, `Product "${prod.name}" is no longer available.`);
    }
    if (typeof prod.business !== 'string' || !prod.business.trim()) {
      throw new PricingError(
        400,
        `Product "${prod.name}" does not have a valid business association.`
      );
    }
    if (prod.business.trim() !== String(business._id)) {
      throw new PricingError(
        400,
        `Product "${prod.name}" does not belong to the selected business.`,
        'CROSS_MERCHANT_CHECKOUT_REJECTED'
      );
    }
    if (!prod.isAvailable || prod.moderationStatus === 'hidden') {
      throw new PricingError(
        400,
        `Item "${prod.name}" is currently unavailable.`,
        'PRODUCT_UNAVAILABLE'
      );
    }
    if (isProductInInactiveCategory(prod, inactiveCategories)) {
      throw new PricingError(
        400,
        `Category "${prod.category}" for "${prod.name}" is currently inactive, so this item cannot be purchased.`,
        'CATEGORY_INACTIVE'
      );
    }

    const {
      unitPricePaise,
      originalPricePaise,
      matchedVariant,
      availableStock,
      trackInventory,
    } = resolveProductOrVariantPricePaise(prod, item.variantId);

    if (params.strictStock !== false && trackInventory && availableStock < item.quantity) {
      const safeAvailable = Math.max(0, availableStock);
      const errCode = safeAvailable <= 0 ? 'OUT_OF_STOCK' : 'INSUFFICIENT_STOCK';
      if (matchedVariant) {
        throw new PricingError(
          400,
          `Insufficient stock for "${prod.name}" (${matchedVariant.name}). Only ${safeAvailable} remaining.`,
          errCode,
          {
            productId: String(prod._id),
            variantId: String(matchedVariant._id),
            availableStock: safeAvailable,
            requestedQuantity: item.quantity,
          }
        );
      }
      throw new PricingError(
        400,
        `Insufficient stock for "${prod.name}". Only ${safeAvailable} remaining.`,
        errCode,
        {
          productId: String(prod._id),
          variantId: null,
          availableStock: safeAvailable,
          requestedQuantity: item.quantity,
        }
      );
    }

    if (!matchedVariant && !trackInventory) {
      untrackedNonVariantProductIds.add(String(prod._id));
    }

    const lineSubtotalPaise = unitPricePaise * item.quantity;
    subtotalPaise += lineSubtotalPaise;

    const unitPrice = fromPaise(unitPricePaise);
    const originalPrice = fromPaise(originalPricePaise);
    const lineSubtotal = fromPaise(lineSubtotalPaise);
    const variantName = matchedVariant
      ? formatVariantLabel(matchedVariant.options || {}, matchedVariant.name)
      : '';

    if (item.expectedUnitPricePaise !== null && item.expectedUnitPricePaise !== unitPricePaise) {
      priceChanges.push({
        productId: String(prod._id),
        variantId: matchedVariant ? String(matchedVariant._id) : null,
        name: prod.name,
        variantName,
        previousUnitPrice: fromPaise(item.expectedUnitPricePaise),
        currentUnitPrice: unitPrice,
        quantity: item.quantity,
      });
    }

    evaluatedCartLines.push({
      productId: String(prod._id),
      category: String(prod.category || ''),
      categoryId: prod.categoryId ? String(prod.categoryId) : null,
      lineSubtotal,
    });

    verifiedItems.push({
      product: String(prod._id),
      variantId: matchedVariant ? String(matchedVariant._id) : null,
      variantName,
      variantOptions:
        matchedVariant?.options && typeof matchedVariant.options === 'object'
          ? { ...matchedVariant.options }
          : null,
      variantSku: matchedVariant?.sku || '',
      sku: matchedVariant?.sku || prod.sku || '',
      name: prod.name,
      category: String(prod.category || ''),
      categoryId: prod.categoryId ? String(prod.categoryId) : null,
      price: unitPrice,
      originalPrice,
      lineSubtotal,
      quantity: item.quantity,
      image: matchedVariant
        ? (Array.isArray(matchedVariant.images) && matchedVariant.images[0]) ||
          prod.images?.[0] ||
          ''
        : prod.images?.[0] || '',
      stock: availableStock,
      trackInventory,
    });
  }

  const normalizedSubtotal = fromPaise(subtotalPaise);

  // Evaluate discounts/offers first so minimum-order checks validate discounted merchandise subtotal.
  let offerEvaluation: AppliedOfferSummary | null = null;
  try {
    offerEvaluation = await evaluateOfferForCart({
      businessId: String(business._id),
      cartItems: evaluatedCartLines,
      fallbackSubtotal: normalizedSubtotal,
      couponCode: params.couponCode,
      customerId: params.userId || null,
      session: params.session,
    });
  } catch (err: any) {
    if (err instanceof OfferServiceError) {
      throw new PricingError(err.statusCode, err.message, 'OFFER_VALIDATION_ERROR');
    }
    throw err;
  }

  const discountPaise = offerEvaluation
    ? Math.max(0, Math.min(toPaise(offerEvaluation.discount), subtotalPaise))
    : 0;

  const zonesQuery = DeliveryZone.find({
    business: String(business._id),
    scope: { $ne: 'platform' },
  }).lean();
  const platZonesQuery = DeliveryZone.find({ scope: 'platform' }).lean();
  const [businessZones, platformZones] = await Promise.all([
    params.session ? zonesQuery.session(params.session) : zonesQuery,
    params.session ? platZonesQuery.session(params.session) : platZonesQuery,
  ]);

  let resolvedDeliveryMode: 'merchant' | 'third_party' | null = null;
  let thirdPartyQuote: {
    providerKey: string;
    providerLabel: string;
    isMockAdapter: boolean;
    quoteId: string;
    deliveryCharge: number;
    estimatedTimeMin: number | null;
    estimatedTimeMax: number | null;
    estimatedDeliveryTime: string;
    expiresAt: Date;
  } | null = null;

  let deliveryEvaluation: DeliveryEvaluationResult;

  if (deliveryType === 'delivery' && params.deliveryFulfillmentMode !== undefined && params.deliveryFulfillmentMode !== null && params.deliveryFulfillmentMode !== '') {
    if (params.deliveryFulfillmentMode !== 'merchant' && params.deliveryFulfillmentMode !== 'third_party') {
      throw new PricingError(400, 'Invalid deliveryFulfillmentMode. Must be "merchant" or "third_party".');
    }
    resolvedDeliveryMode = params.deliveryFulfillmentMode;
  } else if (deliveryType === 'delivery') {
    resolvedDeliveryMode = 'merchant';
  }

  if (deliveryType === 'delivery' && resolvedDeliveryMode === 'third_party') {
    if (!platformDeliveryCfg.thirdPartyDeliveryEnabled) {
      throw new PricingError(
        400,
        'Third-party courier delivery is disabled platform-wide by administrator settings.',
        'PLATFORM_THIRD_PARTY_DISABLED'
      );
    }
    if (!business.deliveryConfig?.thirdPartyDeliveryEnabled) {
      throw new PricingError(
        400,
        `Third-party delivery partner fulfillment is not enabled by ${business.name}.`,
        'THIRD_PARTY_DELIVERY_DISABLED'
      );
    }

    const storeCoords = resolveValidBusinessCoordinates(business);
    const hasCustCoords =
      typeof resolvedAddress?.latitude === 'number' &&
      typeof resolvedAddress?.longitude === 'number';
    const directDistKm =
      storeCoords && hasCustCoords
        ? computeHaversineKm(
            storeCoords.latitude,
            storeCoords.longitude,
            resolvedAddress!.latitude!,
            resolvedAddress!.longitude!
          )
        : null;

    if (
      platformDeliveryCfg.maxDeliveryDistanceKm !== null &&
      directDistKm !== null &&
      directDistKm > platformDeliveryCfg.maxDeliveryDistanceKm
    ) {
      throw new PricingError(
        400,
        `Your delivery address (${directDistKm} km) exceeds the platform maximum delivery distance (${platformDeliveryCfg.maxDeliveryDistanceKm} km).`,
        'EXCEEDS_PLATFORM_MAX_DISTANCE'
      );
    }

    if (platformDeliveryCfg.enforceGlobalServiceAreas) {
      const tpAreaEval = matchAddressAgainstZoneList({
        zones: platformZones as any,
        business,
        normalizedPin: normalizePostalCode(resolvedAddress?.postalCode),
        localityFields: [
          typeof resolvedAddress?.area === 'string' ? resolvedAddress.area.trim() : '',
          typeof resolvedAddress?.street === 'string' ? resolvedAddress.street.trim() : '',
          typeof resolvedAddress?.landmark === 'string' ? resolvedAddress.landmark.trim() : '',
          typeof resolvedAddress?.city === 'string' ? resolvedAddress.city.trim() : '',
        ].filter(Boolean),
        hasCustomerCoords: hasCustCoords,
        custLat: resolvedAddress?.latitude ?? null,
        custLng: resolvedAddress?.longitude ?? null,
        directDistanceKm: directDistKm,
        subtotal: normalizedSubtotal,
        baseMinOrder: platformDeliveryCfg.minOrderAmountForDelivery,
      });
      if (!tpAreaEval.bestMatch) {
        throw new PricingError(
          400,
          'Your delivery address is outside supported marketplace delivery service areas.',
          'OUTSIDE_PLATFORM_SERVICE_AREA'
        );
      }
    }

    const provider = getActiveDeliveryProviderAdapter();
    if (!provider) {
      throw new PricingError(
        503,
        'Third-party delivery partner is not configured on this server.',
        'PROVIDER_NOT_CONFIGURED'
      );
    }

    const pickupAddr = buildProviderPickupAddress(business);
    const dropoffAddr = buildProviderDropoffAddress(resolvedAddress, '', '');
    const serviceability = await provider.checkServiceability({
      pickup: pickupAddr,
      dropoff: dropoffAddr,
      orderSubtotal: normalizedSubtotal,
    });
    if (!serviceability.serviceable) {
      throw new PricingError(400, serviceability.message, serviceability.reasonCode);
    }

    const itemsCount = verifiedItems.reduce((sum, item) => sum + Number(item.quantity || 1), 0);
    const quote = await provider.getQuote({
      pickup: pickupAddr,
      dropoff: dropoffAddr,
      orderSubtotal: normalizedSubtotal,
      itemsCount,
    });

    const isOpenNow = business.openingHours
      ? calculateIsOpenNow(business.openingHours, business.timezone)
      : true;
    const nextWindow = business.openingHours
      ? getNextOpeningWindowLabel(business.openingHours, business.timezone)
      : null;
    const estSummary = buildDeliveryEstimateSummary(
      quote.estimatedTimeMin,
      quote.estimatedTimeMax,
      isOpenNow,
      nextWindow
    );
    const baseMinPaise = resolveBusinessMinOrderPaise(business);
    const minOrderAmt = fromPaise(
      baseMinPaise > 0 ? baseMinPaise : toPaise(platformDeliveryCfg.minOrderAmountForDelivery)
    );
    const now = new Date();
    const ruleDesc = `${quote.providerLabel}${quote.isMockAdapter ? ' (Test Adapter)' : ''} Quote: ${formatCurrency(quote.deliveryCharge)}`;

    thirdPartyQuote = {
      providerKey: quote.providerKey,
      providerLabel: quote.providerLabel,
      isMockAdapter: quote.isMockAdapter,
      quoteId: quote.quoteId,
      deliveryCharge: quote.deliveryCharge,
      estimatedTimeMin: quote.estimatedTimeMin,
      estimatedTimeMax: quote.estimatedTimeMax,
      estimatedDeliveryTime: quote.estimatedDeliveryTime,
      expiresAt: quote.expiresAt,
    };

    deliveryEvaluation = {
      deliverable: true,
      deliveryType: 'delivery',
      businessId: String(business._id),
      businessName: business.name,
      pickupAvailable: business.pickupAvailable === true,
      deliveryAvailable: business.deliveryAvailable === true,
      isStoreOpenNow: isOpenNow,
      enforceZones: false,
      reasonCode: 'THIRD_PARTY_SERVICEABLE',
      message: serviceability.message,
      requiresCoordinatesHint: false,
      matchedZone: null,
      matchedBy: quote.providerLabel,
      distanceKm: null,
      pricingMode: 'third_party_quote',
      baseDeliveryFee: quote.deliveryCharge,
      additionalFee: 0,
      finalDeliveryFee: quote.deliveryCharge,
      freeDeliveryApplied: false,
      freeDeliveryThreshold: null,
      amountToFreeDelivery: null,
      effectiveMinOrder: minOrderAmt,
      meetsMinOrder: normalizedSubtotal >= minOrderAmt,
      shortfallForMinOrder:
        normalizedSubtotal >= minOrderAmt ? 0 : Math.max(0, Number((minOrderAmt - normalizedSubtotal).toFixed(2))),
      estimatedTimeMin: estSummary.estimatedTimeMin,
      estimatedTimeMax: estSummary.estimatedTimeMax,
      estimatedDeliveryTime: estSummary.estimatedDeliveryTime,
      estimateAvailable: estSummary.estimateAvailable,
      estimateStatus: estSummary.estimateStatus,
      estimateDisplay: estSummary.estimateDisplay,
      estimateDisclaimer: estSummary.estimateDisclaimer,
      nextOperatingWindow: nextWindow,
      ruleDescription: ruleDesc,
      snapshot: {
        fulfillmentMethod: 'delivery',
        pricingMode: 'third_party_quote',
        zoneId: null,
        zoneName: quote.providerLabel,
        zoneType: null,
        matchedBy: quote.providerLabel,
        baseDeliveryFee: quote.deliveryCharge,
        additionalFee: 0,
        finalDeliveryFee: quote.deliveryCharge,
        freeDeliveryApplied: false,
        freeDeliveryThreshold: null,
        minOrderAmount: minOrderAmt,
        distanceKm: null,
        estimatedTimeMin: estSummary.estimatedTimeMin,
        estimatedTimeMax: estSummary.estimatedTimeMax,
        estimatedDeliveryTime: estSummary.estimatedDeliveryTime,
        estimateAvailable: estSummary.estimateAvailable,
        estimateStatus: estSummary.estimateStatus,
        estimateDisplay: estSummary.estimateDisplay,
        estimateDisclaimer: estSummary.estimateDisclaimer,
        isStoreOpenNow: isOpenNow,
        nextOperatingWindow: nextWindow,
        ruleDescription: ruleDesc,
        capturedAt: now,
      },
    };
  } else {
    deliveryEvaluation = evaluateBusinessDelivery({
      business,
      zones: businessZones as any,
      deliveryType,
      address: resolvedAddress,
      subtotal: normalizedSubtotal,
      platformDeliveryConfig: platformDeliveryCfg,
      platformZones: platformZones as any,
    });
  }

  if (!deliveryEvaluation.deliverable) {
    throw new PricingError(400, deliveryEvaluation.message, deliveryEvaluation.reasonCode);
  }

  const deliveryFeePaise = Math.max(0, toPaise(deliveryEvaluation.finalDeliveryFee));
  const minimumOrder = evaluateMinimumOrderRequirement({
    business,
    deliveryType,
    deliveryEvaluation,
    subtotalPaise,
    discountPaise,
    deliveryFeePaise,
  });

  deliveryEvaluation.effectiveMinOrder = minimumOrder.requiredMinimumAmount;
  deliveryEvaluation.meetsMinOrder = minimumOrder.meetsMinOrder;
  deliveryEvaluation.shortfallForMinOrder = minimumOrder.shortfallAmount;

  if (params.enforceMinimumOrder !== false && !minimumOrder.meetsMinOrder) {
    throw new PricingError(400, minimumOrder.message, 'MINIMUM_ORDER_NOT_MET', {
      minimumOrder,
    });
  }
  // No tax rule is configured on Business or PlatformSetting; never invent tax rates.
  const taxPaise = 0;
  const totalPaise = Math.max(0, subtotalPaise - discountPaise + deliveryFeePaise + taxPaise);

  const pricing: AuthoritativePricingBreakdown = {
    currency: 'INR',
    subtotal: fromPaise(subtotalPaise),
    discount: fromPaise(discountPaise),
    deliveryFee: fromPaise(deliveryFeePaise),
    taxAmount: fromPaise(taxPaise),
    taxConfigured: false,
    taxRatePercent: null,
    totalAmount: fromPaise(totalPaise),
    subtotalPaise,
    discountPaise,
    deliveryFeePaise,
    taxPaise,
    totalPaise,
    appliedCoupon: offerEvaluation?.couponCode || null,
    appliedOfferId: offerEvaluation?.offerId || null,
    appliedOfferTitle: offerEvaluation?.title || '',
    appliedOfferSnapshot: offerEvaluation?.snapshot || null,
  };

  const paymentOptions = evaluatePaymentOptionsForCheckout({
    business,
    deliveryType,
    deliveryFulfillmentMode: resolvedDeliveryMode === 'third_party' ? 'third_party' : 'merchant',
    totalAmount: pricing.totalAmount,
    platformDeliveryConfig: platformDeliveryCfg,
  });

  return {
    business,
    deliveryType,
    deliveryFulfillmentMode: resolvedDeliveryMode,
    thirdPartyQuote,
    resolvedDeliveryAddress: resolvedAddress,
    normalizedItems,
    verifiedItems,
    evaluatedCartLines,
    untrackedNonVariantProductIds,
    deliveryEvaluation,
    minimumOrder,
    offerEvaluation,
    pricing,
    paymentOptions,
    priceChanges,
  };
}

/**
 * Revalidates all cart items against live MongoDB prices, variants, availability, and offers
 * without aborting on individual item unavailability so Cart UI can report clean diagnostics.
 */
export async function validateCartStateAgainstDb(params: {
  businessId: unknown;
  items: unknown;
  couponCode?: unknown;
  userId?: string | null;
}) {
  if (typeof params.businessId !== 'string' || !params.businessId.trim()) {
    throw new PricingError(400, 'Valid businessId and items array are required.');
  }
  const businessId = params.businessId.trim();
  const normalizedItems = normalizeAndAggregatePricingItems(params.items);

  const business = await Business.findById(businessId).lean();
  if (!business || business.isDeleted) {
    throw new PricingError(404, 'Storefront not found.');
  }

  const productIds = Array.from(new Set(normalizedItems.map(i => i.productId)));
  const [products, inactiveCategories] = await Promise.all([
    Product.find({ _id: { $in: productIds } }).lean(),
    Category.find({ isActive: false }).select('_id name slug').lean(),
  ]);
  const productMap = new Map(products.map(p => [String(p._id), p]));

  const distinctStores = new Set<string>();
  for (const item of normalizedItems) {
    const prod = productMap.get(item.productId);
    if (prod && !prod.isDeleted && typeof prod.business === 'string' && prod.business.trim()) {
      distinctStores.add(prod.business.trim());
    }
  }
  if (distinctStores.size > 1) {
    throw new PricingError(
      400,
      'One merchant per cart: cart contains items from multiple stores.',
      'CROSS_MERCHANT_CART_CONFLICT'
    );
  }

  let subtotalPaise = 0;
  const validatedItems: Array<Record<string, any>> = [];
  const evaluatedCartLines: EvaluatedCartLine[] = [];
  const priceChanges: Array<Record<string, any>> = [];
  const unavailableItems: Array<Record<string, any>> = [];

  for (const item of normalizedItems) {
    const key = item.variantId ? `${item.productId}::${item.variantId}` : item.productId;
    const prod = productMap.get(item.productId);

    if (!prod || prod.isDeleted) {
      unavailableItems.push({
        key,
        productId: item.productId,
        variantId: item.variantId,
        reason: 'not_found',
        availabilityStatus: 'not_found',
        message: 'Product is no longer available.',
      });
      validatedItems.push({
        key,
        productId: item.productId,
        variantId: item.variantId,
        name: 'Unavailable Product',
        variantName: '',
        sku: '',
        originalUnitPrice: 0,
        unitPrice: 0,
        previousUnitPrice:
          item.expectedUnitPricePaise !== null ? fromPaise(item.expectedUnitPricePaise) : 0,
        priceChanged: false,
        quantity: item.quantity,
        effectiveQuantity: 0,
        availableStock: 0,
        maxAllowedQuantity: 0,
        trackInventory: true,
        isPurchasable: false,
        stockInsufficient: true,
        availabilityStatus: 'not_found' as CartAvailabilityStatus,
        availabilityMessage: 'Product is no longer available.',
        lineSubtotal: 0,
        productSnapshot: prod || null,
        variantSnapshot: null,
      });
      continue;
    }

    if (String(prod.business || '').trim() !== String(business._id)) {
      throw new PricingError(
        400,
        `Product "${prod.name}" does not belong to this store (${business.name}).`,
        'CROSS_MERCHANT_CART_CONFLICT'
      );
    }

    const catInactive = isProductInInactiveCategory(prod, inactiveCategories);
    if (!prod.isAvailable || prod.moderationStatus === 'hidden' || catInactive) {
      const rawVar =
        item.variantId && Array.isArray(prod.variants)
          ? prod.variants.find((v: any) => String(v._id) === item.variantId) || null
          : null;
      unavailableItems.push({
        key,
        productId: String(prod._id),
        variantId: item.variantId,
        name: prod.name,
        variantName: rawVar ? formatVariantLabel(rawVar.options || {}, rawVar.name) : '',
        reason: catInactive ? 'category_inactive' : 'unavailable',
        availabilityStatus: 'product_unavailable',
        message: catInactive
          ? `Category "${prod.category}" for "${prod.name}" is currently inactive.`
          : `"${prod.name}" is currently unavailable.`,
      });
      validatedItems.push({
        key,
        productId: String(prod._id),
        variantId: item.variantId,
        name: prod.name,
        variantName: rawVar ? formatVariantLabel(rawVar.options || {}, rawVar.name) : '',
        sku: rawVar?.sku || prod.sku || '',
        originalUnitPrice: fromPaise(toPaise(rawVar?.price ?? prod.price ?? 0)),
        unitPrice: fromPaise(
          toPaise(
            rawVar?.discountPrice ?? rawVar?.price ?? prod.discountPrice ?? prod.price ?? 0
          )
        ),
        previousUnitPrice:
          item.expectedUnitPricePaise !== null
            ? fromPaise(item.expectedUnitPricePaise)
            : fromPaise(
                toPaise(
                  rawVar?.discountPrice ?? rawVar?.price ?? prod.discountPrice ?? prod.price ?? 0
                )
              ),
        priceChanged: false,
        quantity: item.quantity,
        effectiveQuantity: 0,
        availableStock: 0,
        maxAllowedQuantity: 0,
        trackInventory: true,
        isPurchasable: false,
        stockInsufficient: true,
        availabilityStatus: 'product_unavailable' as CartAvailabilityStatus,
        availabilityMessage: `"${prod.name}" is currently unavailable.`,
        lineSubtotal: 0,
        productSnapshot: prod,
        variantSnapshot: rawVar,
      });
      continue;
    }

    let resolved: ReturnType<typeof resolveProductOrVariantPricePaise>;
    try {
      resolved = resolveProductOrVariantPricePaise(prod, item.variantId);
    } catch (err: any) {
      const rawVar =
        item.variantId && Array.isArray(prod.variants)
          ? prod.variants.find((v: any) => String(v._id) === item.variantId) || null
          : null;
      const errMsg = err?.message || `Selected variant for "${prod.name}" is unavailable.`;
      unavailableItems.push({
        key,
        productId: String(prod._id),
        variantId: item.variantId,
        name: prod.name,
        variantName: rawVar ? formatVariantLabel(rawVar.options || {}, rawVar.name) : '',
        reason: 'variant_unavailable',
        availabilityStatus: 'variant_unavailable',
        message: errMsg,
      });
      validatedItems.push({
        key,
        productId: String(prod._id),
        variantId: item.variantId,
        name: prod.name,
        variantName: rawVar ? formatVariantLabel(rawVar.options || {}, rawVar.name) : '',
        sku: rawVar?.sku || prod.sku || '',
        originalUnitPrice: fromPaise(toPaise(rawVar?.price ?? prod.price ?? 0)),
        unitPrice: fromPaise(
          toPaise(
            rawVar?.discountPrice ?? rawVar?.price ?? prod.discountPrice ?? prod.price ?? 0
          )
        ),
        previousUnitPrice:
          item.expectedUnitPricePaise !== null
            ? fromPaise(item.expectedUnitPricePaise)
            : fromPaise(
                toPaise(
                  rawVar?.discountPrice ?? rawVar?.price ?? prod.discountPrice ?? prod.price ?? 0
                )
              ),
        priceChanged: false,
        quantity: item.quantity,
        effectiveQuantity: 0,
        availableStock: 0,
        maxAllowedQuantity: 0,
        trackInventory: true,
        isPurchasable: false,
        stockInsufficient: true,
        availabilityStatus: 'variant_unavailable' as CartAvailabilityStatus,
        availabilityMessage: errMsg,
        lineSubtotal: 0,
        productSnapshot: prod,
        variantSnapshot: rawVar,
      });
      continue;
    }

    const lowThreshold =
      typeof prod.lowStockThreshold === 'number' && Number.isInteger(prod.lowStockThreshold)
        ? Math.max(0, prod.lowStockThreshold)
        : 5;
    const safeAvailable = resolved.trackInventory
      ? Math.max(0, resolved.availableStock)
      : MAX_ITEM_QUANTITY;
    const maxAllowedQuantity = resolved.trackInventory
      ? Math.min(MAX_ITEM_QUANTITY, safeAvailable)
      : MAX_ITEM_QUANTITY;
    const stockInsufficient = resolved.trackInventory && safeAvailable < item.quantity;

    let availabilityStatus: CartAvailabilityStatus = 'in_stock';
    let availabilityMessage = resolved.trackInventory ? 'In stock' : 'Available';

    if (resolved.trackInventory) {
      if (safeAvailable <= 0) {
        availabilityStatus = 'out_of_stock';
        availabilityMessage = `"${prod.name}"${resolved.matchedVariant ? ` (${resolved.matchedVariant.name})` : ''} is currently out of stock.`;
      } else if (stockInsufficient) {
        availabilityStatus = 'exceeds_stock';
        availabilityMessage = `Only ${safeAvailable} unit(s) available for "${prod.name}"${resolved.matchedVariant ? ` (${resolved.matchedVariant.name})` : ''}. Reduce quantity from ${item.quantity} to continue.`;
      } else if (safeAvailable <= lowThreshold) {
        availabilityStatus = 'limited_stock';
        availabilityMessage = `Limited stock · Only ${safeAvailable} left`;
      } else {
        availabilityStatus = 'in_stock';
        availabilityMessage = `In stock (${safeAvailable} available)`;
      }
    }

    if (stockInsufficient) {
      unavailableItems.push({
        key,
        productId: String(prod._id),
        variantId: item.variantId,
        name: prod.name,
        variantName: resolved.matchedVariant?.name || '',
        reason: 'insufficient_stock',
        availabilityStatus,
        availableStock: safeAvailable,
        requestedQuantity: item.quantity,
        message: availabilityMessage,
      });
    }

    const effectiveQty = stockInsufficient
      ? Math.max(0, Math.min(item.quantity, safeAvailable))
      : item.quantity;

    const unitPrice = fromPaise(resolved.unitPricePaise);
    const originalUnitPrice = fromPaise(resolved.originalPricePaise);
    const lineSubtotalPaise = resolved.unitPricePaise * effectiveQty;
    const lineSubtotal = fromPaise(lineSubtotalPaise);
    subtotalPaise += lineSubtotalPaise;

    const priceChanged =
      item.expectedUnitPricePaise !== null &&
      item.expectedUnitPricePaise !== resolved.unitPricePaise;
    if (priceChanged) {
      priceChanges.push({
        key,
        productId: String(prod._id),
        variantId: resolved.matchedVariant ? String(resolved.matchedVariant._id) : null,
        name: prod.name,
        variantName: resolved.matchedVariant
          ? formatVariantLabel(resolved.matchedVariant.options || {}, resolved.matchedVariant.name)
          : '',
        previousUnitPrice: fromPaise(item.expectedUnitPricePaise!),
        currentUnitPrice: unitPrice,
        direction: resolved.unitPricePaise > item.expectedUnitPricePaise! ? 'increased' : 'decreased',
        quantity: item.quantity,
      });
    }

    if (effectiveQty > 0) {
      evaluatedCartLines.push({
        productId: String(prod._id),
        category: String(prod.category || ''),
        categoryId: prod.categoryId ? String(prod.categoryId) : null,
        lineSubtotal,
      });
    }

    validatedItems.push({
      key,
      productId: String(prod._id),
      variantId: resolved.matchedVariant ? String(resolved.matchedVariant._id) : null,
      name: prod.name,
      variantName: resolved.matchedVariant
        ? formatVariantLabel(resolved.matchedVariant.options || {}, resolved.matchedVariant.name)
        : '',
      sku: resolved.matchedVariant?.sku || prod.sku || '',
      originalUnitPrice,
      unitPrice,
      previousUnitPrice:
        item.expectedUnitPricePaise !== null ? fromPaise(item.expectedUnitPricePaise) : unitPrice,
      priceChanged,
      quantity: item.quantity,
      effectiveQuantity: effectiveQty,
      availableStock: safeAvailable,
      maxAllowedQuantity,
      trackInventory: resolved.trackInventory,
      isPurchasable: !stockInsufficient,
      stockInsufficient,
      availabilityStatus,
      availabilityMessage,
      lineSubtotal,
      productSnapshot: prod,
      variantSnapshot: resolved.matchedVariant || null,
    });
  }

  const subtotal = fromPaise(subtotalPaise);
  let discountPaise = 0;
  let couponCode: string | null = null;
  let appliedOfferTitle: string | null = null;
  let couponRemovedReason: string | null = null;
  let offerSnapshot: AppliedOfferSummary['snapshot'] | null = null;

  if (evaluatedCartLines.length > 0) {
    try {
      const offerEval = await evaluateOfferForCart({
        businessId: String(business._id),
        cartItems: evaluatedCartLines,
        fallbackSubtotal: subtotal,
        couponCode: params.couponCode,
        customerId: params.userId || null,
      });
      if (offerEval) {
        discountPaise = Math.max(0, Math.min(toPaise(offerEval.discount), subtotalPaise));
        couponCode = offerEval.couponCode || null;
        appliedOfferTitle = offerEval.title || null;
        offerSnapshot = offerEval.snapshot;
      }
    } catch (err: any) {
      couponRemovedReason =
        err?.message || 'Previously applied coupon is no longer valid for this cart.';
      // Fall back to automatic storewide/category/product offers if manual coupon became invalid
      try {
        const autoOffer = await evaluateOfferForCart({
          businessId: String(business._id),
          cartItems: evaluatedCartLines,
          fallbackSubtotal: subtotal,
          couponCode: null,
          customerId: params.userId || null,
        });
        if (autoOffer) {
          discountPaise = Math.max(0, Math.min(toPaise(autoOffer.discount), subtotalPaise));
          appliedOfferTitle = autoOffer.title || null;
          offerSnapshot = autoOffer.snapshot;
        }
      } catch {
        // Ignore auto-offer fallback error
      }
    }
  }

  const taxPaise = 0;
  const totalBeforeDeliveryPaise = Math.max(0, subtotalPaise - discountPaise + taxPaise);

  return {
    businessId: String(business._id),
    businessName: business.name,
    businessActive: business.status === 'active',
    currency: 'INR' as const,
    items: validatedItems,
    priceChanges,
    hasPriceChanges: priceChanges.length > 0,
    unavailableItems,
    hasUnavailableItems: unavailableItems.length > 0,
    subtotal,
    discount: fromPaise(discountPaise),
    couponCode,
    appliedOfferTitle,
    offerSnapshot,
    couponRemovedReason,
    taxAmount: fromPaise(taxPaise),
    taxConfigured: false,
    taxRatePercent: null,
    totalBeforeDelivery: fromPaise(totalBeforeDeliveryPaise),
  };
}

/**
 * Inspects client payload for untrusted / tampered financial fields, logs suspicious attempts
 * without recording sensitive personal/payment secrets, and enforces strict rejection where configured.
 */
export async function enforceClientPriceTamperProtection(params: {
  rawBody: Record<string, any> | undefined;
  normalizedItems: NormalizedPricingItem[];
  verifiedItems: VerifiedPricingLine[];
  pricing: AuthoritativePricingBreakdown;
  userId?: string | null;
  businessId: string;
  route: string;
}) {
  const body = params.rawBody && typeof params.rawBody === 'object' ? params.rawBody : {};
  const tamperedFields: Array<{ field: string; submitted: unknown; authoritative: unknown }> = [];
  const strictConflicts: string[] = [];

  // 1. Check strict item-level unitPrice / variantPrice and legacy item price
  for (let idx = 0; idx < params.normalizedItems.length; idx++) {
    const norm = params.normalizedItems[idx];
    const verified = params.verifiedItems.find(
      v =>
        String(v.product) === norm.productId &&
        String(v.variantId || '') === String(norm.variantId || '')
    );
    if (!verified) continue;
    const authPaise = toPaise(verified.price);

    for (const sub of norm.submittedUnitPrices) {
      if (sub.paise === null) continue;
      if (Number.isNaN(sub.paise) || sub.paise < 0) {
        tamperedFields.push({ field: `items[].${sub.field}`, submitted: sub.value, authoritative: verified.price });
        if (sub.field !== 'legacyPrice') {
          strictConflicts.push(`Invalid ${sub.field} value for "${verified.name}".`);
        }
      } else if (sub.paise !== authPaise) {
        tamperedFields.push({
          field: `items[${norm.productId}].${sub.field}`,
          submitted: sub.value,
          authoritative: verified.price,
        });
        if (sub.field !== 'legacyPrice' || body.strictPricing === true) {
          strictConflicts.push(
            `Submitted ${sub.field} (₹${fromPaise(sub.paise).toFixed(2)}) for "${verified.name}" does not match current catalog price (₹${verified.price.toFixed(2)}).`
          );
        }
      }
    }
  }

  // 2. Check strict top-level untrusted financial fields (must reject if invalid or conflicting)
  const strictTopLevelChecks: Array<{ key: string; authPaise: number; label: string }> = [
    { key: 'discountAmount', authPaise: params.pricing.discountPaise, label: 'discount amount' },
    { key: 'taxAmount', authPaise: params.pricing.taxPaise, label: 'tax amount' },
    { key: 'tax', authPaise: params.pricing.taxPaise, label: 'tax value' },
    { key: 'cartTotal', authPaise: params.pricing.totalPaise, label: 'cart total' },
    { key: 'finalTotal', authPaise: params.pricing.totalPaise, label: 'final total' },
    { key: 'payableAmount', authPaise: params.pricing.totalPaise, label: 'payable amount' },
  ];

  for (const chk of strictTopLevelChecks) {
    if (body[chk.key] !== undefined && body[chk.key] !== null && body[chk.key] !== '') {
      const subP = parseOptionalFinitePaise(body[chk.key]);
      if (subP === null || Number.isNaN(subP) || subP < 0 || subP !== chk.authPaise) {
        tamperedFields.push({
          field: chk.key,
          submitted: body[chk.key],
          authoritative: fromPaise(chk.authPaise),
        });
        strictConflicts.push(
          `Untrusted ${chk.label} "${String(body[chk.key])}" conflicts with server calculation (₹${fromPaise(chk.authPaise).toFixed(2)}).`
        );
      }
    }
  }

  // Also check top-level unitPrice / variantPrice
  for (const key of ['unitPrice', 'variantPrice']) {
    if (body[key] !== undefined && body[key] !== null && body[key] !== '') {
      tamperedFields.push({ field: key, submitted: body[key], authoritative: null });
      strictConflicts.push(`Client-submitted "${key}" is not allowed during checkout.`);
    }
  }

  // 3. Log suspicious legacy fields when they diverge (or reject if strictPricing === true)
  const legacyTopLevelChecks: Array<{ key: string; authPaise: number; label: string }> = [
    { key: 'subtotal', authPaise: params.pricing.subtotalPaise, label: 'subtotal' },
    { key: 'discount', authPaise: params.pricing.discountPaise, label: 'discount' },
    { key: 'deliveryFee', authPaise: params.pricing.deliveryFeePaise, label: 'deliveryFee' },
    { key: 'deliveryCharge', authPaise: params.pricing.deliveryFeePaise, label: 'deliveryCharge' },
    { key: 'fulfillmentFee', authPaise: params.pricing.deliveryFeePaise, label: 'fulfillmentFee' },
    { key: 'totalAmount', authPaise: params.pricing.totalPaise, label: 'totalAmount' },
  ];

  for (const chk of legacyTopLevelChecks) {
    if (body[chk.key] !== undefined && body[chk.key] !== null && body[chk.key] !== '') {
      const subP = parseOptionalFinitePaise(body[chk.key]);
      if (subP !== authPaiseOrNull(chk.authPaise)) {
        tamperedFields.push({
          field: chk.key,
          submitted: body[chk.key],
          authoritative: fromPaise(chk.authPaise),
        });
        if (body.strictPricing === true) {
          strictConflicts.push(
            `Submitted ${chk.label} conflicts with server calculation (₹${fromPaise(chk.authPaise).toFixed(2)}).`
          );
        }
      }
    }
  }

  // 4. Customer price-change confirmation check (`expectedTotal` / `confirmedTotal` / `expectedPricing`)
  const quoteMismatches: Array<{ field: string; confirmed: number; current: number }> = [];
  const expPricing =
    body.expectedPricing && typeof body.expectedPricing === 'object' && !Array.isArray(body.expectedPricing)
      ? body.expectedPricing
      : null;

  const singleExpectedTotalRaw = body.expectedTotal ?? body.confirmedTotal;
  if (singleExpectedTotalRaw !== undefined && singleExpectedTotalRaw !== null && singleExpectedTotalRaw !== '') {
    const expTotalP = parseOptionalFinitePaise(singleExpectedTotalRaw);
    if (Number.isNaN(expTotalP) || expTotalP === null || expTotalP !== params.pricing.totalPaise) {
      quoteMismatches.push({
        field: 'totalAmount',
        confirmed: Number(singleExpectedTotalRaw) || 0,
        current: params.pricing.totalAmount,
      });
    }
  }

  if (expPricing) {
    const pairs: Array<{ k: string; authPaise: number }> = [
      { k: 'subtotal', authPaise: params.pricing.subtotalPaise },
      { k: 'discount', authPaise: params.pricing.discountPaise },
      { k: 'deliveryFee', authPaise: params.pricing.deliveryFeePaise },
      { k: 'taxAmount', authPaise: params.pricing.taxPaise },
      { k: 'totalAmount', authPaise: params.pricing.totalPaise },
    ];
    for (const pair of pairs) {
      if (expPricing[pair.k] !== undefined && expPricing[pair.k] !== null && expPricing[pair.k] !== '') {
        const expP = parseOptionalFinitePaise(expPricing[pair.k]);
        if (expP === null || Number.isNaN(expP) || expP !== pair.authPaise) {
          quoteMismatches.push({
            field: pair.k,
            confirmed: Number(expPricing[pair.k]) || 0,
            current: fromPaise(pair.authPaise),
          });
        }
      }
    }
  }

  if (tamperedFields.length > 0 || quoteMismatches.length > 0) {
    console.warn('[SECURITY Price Validation Alert]', {
      route: params.route,
      businessId: params.businessId,
      userId: params.userId || 'anonymous',
      tamperedFields,
      quoteMismatches,
    });
    if (tamperedFields.length > 0 && params.userId) {
      try {
        await AuditLog.create({
          actor: params.userId,
          actorRole: 'customer',
          action: 'security.price_tamper_attempt',
          targetType: 'business',
          targetId: params.businessId,
          details: {
            route: params.route,
            tamperedFields: tamperedFields.slice(0, 10),
          },
        });
      } catch {
        // Never break request flow on auxiliary audit write failure
      }
    }
  }

  if (strictConflicts.length > 0) {
    throw new PricingError(400, strictConflicts[0], 'CLIENT_PRICE_TAMPER_REJECTED', {
      updatedPricing: {
        subtotal: params.pricing.subtotal,
        discount: params.pricing.discount,
        deliveryFee: params.pricing.deliveryFee,
        taxAmount: params.pricing.taxAmount,
        totalAmount: params.pricing.totalAmount,
      },
    });
  }

  if (quoteMismatches.length > 0) {
    throw new PricingError(
      409,
      `Order pricing changed since your last confirmation. Updated total is ${formatCurrency(params.pricing.totalAmount)}. Please confirm the updated total to place your order.`,
      'PRICE_CHANGE_CONFIRMATION_REQUIRED',
      {
        changes: quoteMismatches,
        updatedPricing: {
          subtotal: params.pricing.subtotal,
          discount: params.pricing.discount,
          deliveryFee: params.pricing.deliveryFee,
          taxAmount: params.pricing.taxAmount,
          taxConfigured: params.pricing.taxConfigured,
          totalAmount: params.pricing.totalAmount,
          appliedCoupon: params.pricing.appliedCoupon,
          appliedOfferTitle: params.pricing.appliedOfferTitle,
        },
        items: params.verifiedItems.map(v => ({
          productId: v.product,
          variantId: v.variantId,
          name: v.name,
          variantName: v.variantName,
          unitPrice: v.price,
          quantity: v.quantity,
          lineSubtotal: v.lineSubtotal,
        })),
      }
    );
  }
}

function authPaiseOrNull(p: number): number {
  return p;
}
