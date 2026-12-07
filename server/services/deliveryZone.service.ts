import { calculateIsOpenNow, getNextOpeningWindowLabel } from '../db/mongo.js';
import {
  DeliveryPricingType,
  DeliveryZoneType,
  IDeliveryZone,
} from '../models/DeliveryZone.js';
import { IOrderDeliverySnapshot } from '../models/Order.js';
import { IPlatformDeliveryConfig } from '../models/PlatformSetting.js';
import { formatCurrency } from '../utils/currency.js';
import { isSanFranciscoPlaceholder, isValidCoordinate } from '../utils/geocoder.js';

export class DeliveryZoneError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'DELIVERY_ZONE_ERROR') {
    super(message);
    this.name = 'DeliveryZoneError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const VALID_ZONE_TYPES: readonly DeliveryZoneType[] = ['pincode', 'locality', 'radius'];
export const VALID_PRICING_TYPES: readonly DeliveryPricingType[] = ['fixed', 'distance_based'];

export const DEFAULT_PLATFORM_DELIVERY_CONFIG: IPlatformDeliveryConfig = {
  platformDeliveryEnabled: true,
  pickupEnabled: true,
  merchantDeliveryEnabled: true,
  thirdPartyDeliveryEnabled: true,
  enforceGlobalServiceAreas: false,
  defaultDeliveryCharge: null,
  minOrderAmountForDelivery: 0,
  freeDeliveryThreshold: null,
  defaultEstimatedTimeMin: null,
  defaultEstimatedTimeMax: null,
  maxDeliveryDistanceKm: null,
  currency: 'INR',
};

export function resolveEffectivePlatformDeliveryConfig(
  platformSettingDoc?: { deliveryConfig?: Partial<IPlatformDeliveryConfig> | null } | null
): IPlatformDeliveryConfig {
  const raw = platformSettingDoc?.deliveryConfig || {};
  return {
    platformDeliveryEnabled: raw.platformDeliveryEnabled !== false,
    pickupEnabled: raw.pickupEnabled !== false,
    merchantDeliveryEnabled: raw.merchantDeliveryEnabled !== false,
    thirdPartyDeliveryEnabled: raw.thirdPartyDeliveryEnabled !== false,
    enforceGlobalServiceAreas: Boolean(raw.enforceGlobalServiceAreas),
    defaultDeliveryCharge:
      typeof raw.defaultDeliveryCharge === 'number' && Number.isFinite(raw.defaultDeliveryCharge) && raw.defaultDeliveryCharge >= 0
        ? roundMoney(raw.defaultDeliveryCharge)
        : null,
    minOrderAmountForDelivery:
      typeof raw.minOrderAmountForDelivery === 'number' && Number.isFinite(raw.minOrderAmountForDelivery) && raw.minOrderAmountForDelivery >= 0
        ? roundMoney(raw.minOrderAmountForDelivery)
        : 0,
    freeDeliveryThreshold:
      typeof raw.freeDeliveryThreshold === 'number' && Number.isFinite(raw.freeDeliveryThreshold) && raw.freeDeliveryThreshold >= 0
        ? roundMoney(raw.freeDeliveryThreshold)
        : null,
    defaultEstimatedTimeMin:
      typeof raw.defaultEstimatedTimeMin === 'number' && Number.isInteger(raw.defaultEstimatedTimeMin)
        ? raw.defaultEstimatedTimeMin
        : null,
    defaultEstimatedTimeMax:
      typeof raw.defaultEstimatedTimeMax === 'number' && Number.isInteger(raw.defaultEstimatedTimeMax)
        ? raw.defaultEstimatedTimeMax
        : null,
    maxDeliveryDistanceKm:
      typeof raw.maxDeliveryDistanceKm === 'number' && Number.isFinite(raw.maxDeliveryDistanceKm) && raw.maxDeliveryDistanceKm > 0
        ? Number(raw.maxDeliveryDistanceKm.toFixed(2))
        : null,
    currency: 'INR',
    updatedBy: raw.updatedBy || '',
    updatedAt: raw.updatedAt ?? null,
  };
}

const ZONE_SPECIFICITY_RANK: Record<DeliveryZoneType, number> = {
  pincode: 3,
  locality: 2,
  radius: 1,
};

const DEFAULT_PRIORITY_BY_TYPE: Record<DeliveryZoneType, number> = {
  pincode: 300,
  locality: 200,
  radius: 100,
};

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizePostalCode(raw: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  return String(raw).trim().replace(/\s+/g, '').toUpperCase();
}

export function normalizeLocalityToken(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ');
}

export function parsePostalCodesInput(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\n,;]+/)
      : [];

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const clean = normalizePostalCode(item);
    if (!clean) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

export function parseLocalitiesInput(raw: unknown): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\n,;]+/)
      : [];

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const clean = normalizeLocalityToken(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

/**
 * Great-circle Haversine distance in kilometers (rounded to 2 decimals for billing precision).
 */
export function computeHaversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

export type DeliveryEstimateStatus = 'configured' | 'outside_operating_hours' | 'unconfigured';

export interface DeliveryEstimateSummary {
  estimateAvailable: boolean;
  estimateStatus: DeliveryEstimateStatus;
  estimatedTimeMin: number | null;
  estimatedTimeMax: number | null;
  estimatedDeliveryTime: string;
  estimateDisplay: string;
  estimateDisclaimer: string;
}

export function isValidEstimatePair(minRaw: unknown, maxRaw: unknown): boolean {
  if (
    minRaw === null ||
    minRaw === undefined ||
    minRaw === '' ||
    maxRaw === null ||
    maxRaw === undefined ||
    maxRaw === ''
  ) {
    return false;
  }
  const minVal = typeof minRaw === 'number' ? minRaw : Number(minRaw);
  const maxVal = typeof maxRaw === 'number' ? maxRaw : Number(maxRaw);
  return (
    Number.isInteger(minVal) &&
    Number.isInteger(maxVal) &&
    minVal >= 5 &&
    maxVal <= 1440 &&
    minVal <= maxVal
  );
}

export function formatEstimatedTimeWindow(minMins?: number | null, maxMins?: number | null): string {
  if (!isValidEstimatePair(minMins, maxMins)) {
    return '';
  }
  const minVal = Number(minMins);
  const maxVal = Number(maxMins);
  if (minVal === maxVal) {
    return `${minVal} mins`;
  }
  return `${minVal}-${maxVal} mins`;
}

export function buildDeliveryEstimateSummary(
  minRaw: unknown,
  maxRaw: unknown,
  isStoreOpenNow: boolean,
  nextOperatingWindow: string | null = null
): DeliveryEstimateSummary {
  if (!isValidEstimatePair(minRaw, maxRaw)) {
    return {
      estimateAvailable: false,
      estimateStatus: 'unconfigured',
      estimatedTimeMin: null,
      estimatedTimeMax: null,
      estimatedDeliveryTime: '',
      estimateDisplay: 'Delivery time estimate not configured',
      estimateDisclaimer:
        'The merchant has not configured an estimated delivery time for this delivery option.',
    };
  }

  const minVal = Number(minRaw);
  const maxVal = Number(maxRaw);
  const estimatedDeliveryTime = minVal === maxVal ? `${minVal} mins` : `${minVal}-${maxVal} mins`;
  const rangeLabel = minVal === maxVal ? `${minVal} minutes` : `${minVal}–${maxVal} minutes`;
  const estimateDisplay = `Estimated delivery: ${rangeLabel} (approximate)`;

  if (!isStoreOpenNow) {
    return {
      estimateAvailable: true,
      estimateStatus: 'outside_operating_hours',
      estimatedTimeMin: minVal,
      estimatedTimeMax: maxVal,
      estimatedDeliveryTime,
      estimateDisplay,
      estimateDisclaimer: nextOperatingWindow
        ? `Store is currently outside operating hours (opens ${nextOperatingWindow}). Approximate ${rangeLabel} window applies once operating hours resume.`
        : `Store is currently outside operating hours. Approximate ${rangeLabel} window applies once operating hours resume.`,
    };
  }

  return {
    estimateAvailable: true,
    estimateStatus: 'configured',
    estimatedTimeMin: minVal,
    estimatedTimeMax: maxVal,
    estimatedDeliveryTime,
    estimateDisplay,
    estimateDisclaimer:
      'Approximate window configured by the merchant; exact arrival times are not guaranteed.',
  };
}

export function resolveValidBusinessCoordinates(business: any): { latitude: number; longitude: number } | null {
  if (
    typeof business?.latitude === 'number' &&
    typeof business?.longitude === 'number' &&
    isValidCoordinate(business.latitude, business.longitude) &&
    !isSanFranciscoPlaceholder(business.latitude, business.longitude, business?.city)
  ) {
    return {
      latitude: Number(business.latitude),
      longitude: Number(business.longitude),
    };
  }
  return null;
}

export function resolveZoneCenterCoordinates(
  zone: Partial<IDeliveryZone> | Record<string, any>,
  business: any
): { latitude: number; longitude: number } | null {
  if (
    typeof zone?.centerLatitude === 'number' &&
    typeof zone?.centerLongitude === 'number' &&
    isValidCoordinate(zone.centerLatitude, zone.centerLongitude)
  ) {
    return {
      latitude: Number(zone.centerLatitude),
      longitude: Number(zone.centerLongitude),
    };
  }
  return resolveValidBusinessCoordinates(business);
}

export interface NormalizedDeliveryZonePayload {
  name: string;
  description: string;
  zoneType: DeliveryZoneType;
  postalCodes: string[];
  localities: string[];
  minRadiusKm: number;
  radiusKm: number | null;
  centerLatitude: number | null;
  centerLongitude: number | null;
  maxDistanceKm: number | null;
  priority: number;
  pricingType: DeliveryPricingType;
  deliveryFee: number;
  baseFee: number;
  baseDistanceKm: number;
  perKmFee: number;
  additionalFee: number;
  minOrderAmount: number;
  freeDeliveryThreshold: number | null;
  estimatedTimeMin: number | null;
  estimatedTimeMax: number | null;
  color: string;
  isActive: boolean;
}

export function validateAndNormalizeDeliveryZonePayload(
  rawBody: unknown,
  business: any,
  existingZone?: Partial<IDeliveryZone> | null
): NormalizedDeliveryZonePayload {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new DeliveryZoneError(400, 'Invalid delivery zone payload.');
  }

  const body = rawBody as Record<string, unknown>;
  const base = existingZone || {};

  const rawName = body.name !== undefined ? body.name : base.name;
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (name.length < 2 || name.length > 80) {
    throw new DeliveryZoneError(400, 'Zone name must be between 2 and 80 characters.');
  }

  const rawDesc = body.description !== undefined ? body.description : base.description;
  const description = typeof rawDesc === 'string' ? rawDesc.trim().slice(0, 300) : '';

  const rawType = body.zoneType !== undefined ? body.zoneType : base.zoneType;
  if (typeof rawType !== 'string' || !VALID_ZONE_TYPES.includes(rawType as DeliveryZoneType)) {
    throw new DeliveryZoneError(400, 'zoneType must be one of: pincode, locality, or radius.');
  }
  const zoneType = rawType as DeliveryZoneType;

  // Coverage definitions
  let postalCodes =
    body.postalCodes !== undefined
      ? parsePostalCodesInput(body.postalCodes)
      : Array.isArray(base.postalCodes)
        ? parsePostalCodesInput(base.postalCodes)
        : [];
  let localities =
    body.localities !== undefined
      ? parseLocalitiesInput(body.localities)
      : Array.isArray(base.localities)
        ? parseLocalitiesInput(base.localities)
        : [];

  let minRadiusKm = 0;
  const rawMinRad = body.minRadiusKm !== undefined ? body.minRadiusKm : base.minRadiusKm ?? 0;
  if (rawMinRad !== null && rawMinRad !== '') {
    const numMinRad = Number(rawMinRad);
    if (!Number.isFinite(numMinRad) || numMinRad < 0 || numMinRad > 150) {
      throw new DeliveryZoneError(400, 'Minimum radius must be a non-negative number up to 150 km.');
    }
    minRadiusKm = Number(numMinRad.toFixed(2));
  }

  let radiusKm: number | null = null;
  const rawRadius = body.radiusKm !== undefined ? body.radiusKm : base.radiusKm;
  if (rawRadius !== undefined && rawRadius !== null && rawRadius !== '') {
    const numRad = Number(rawRadius);
    if (!Number.isFinite(numRad) || numRad <= 0 || numRad > 200) {
      throw new DeliveryZoneError(400, 'Delivery radius must be greater than 0 and up to 200 km.');
    }
    radiusKm = Number(numRad.toFixed(2));
  }

  if (zoneType === 'pincode') {
    if (postalCodes.length === 0) {
      throw new DeliveryZoneError(400, 'At least one PIN or postal code is required for a PIN-code zone.');
    }
    for (const pin of postalCodes) {
      if (!/^[A-Z0-9][A-Z0-9-]{1,10}[A-Z0-9]$|^[0-9]{3,10}$/.test(pin)) {
        throw new DeliveryZoneError(400, `Invalid PIN/postal code format: "${pin}".`);
      }
    }
    localities = [];
    radiusKm = null;
    minRadiusKm = 0;
  } else if (zoneType === 'locality') {
    if (localities.length === 0) {
      throw new DeliveryZoneError(400, 'At least one locality or neighbourhood name is required for a locality zone.');
    }
    for (const loc of localities) {
      if (loc.length < 2 || loc.length > 60) {
        throw new DeliveryZoneError(400, `Locality "${loc}" must be between 2 and 60 characters.`);
      }
    }
    postalCodes = [];
    radiusKm = null;
    minRadiusKm = 0;
  } else {
    // radius zone
    if (radiusKm === null) {
      throw new DeliveryZoneError(400, 'A positive delivery radius (km) is required for a radius zone.');
    }
    if (minRadiusKm >= radiusKm) {
      throw new DeliveryZoneError(400, 'Minimum ring distance must be strictly less than the outer delivery radius.');
    }
    postalCodes = [];
    localities = [];
  }

  // Optional zone center coordinates
  let centerLatitude: number | null =
    typeof base.centerLatitude === 'number' ? base.centerLatitude : null;
  let centerLongitude: number | null =
    typeof base.centerLongitude === 'number' ? base.centerLongitude : null;

  const hasCenterLat = body.centerLatitude !== undefined;
  const hasCenterLng = body.centerLongitude !== undefined;
  if (hasCenterLat || hasCenterLng) {
    const rawLat = hasCenterLat ? body.centerLatitude : centerLatitude;
    const rawLng = hasCenterLng ? body.centerLongitude : centerLongitude;
    if (
      (rawLat === null || rawLat === '') &&
      (rawLng === null || rawLng === '')
    ) {
      centerLatitude = null;
      centerLongitude = null;
    } else if (
      rawLat === null ||
      rawLat === '' ||
      rawLng === null ||
      rawLng === ''
    ) {
      throw new DeliveryZoneError(400, 'Both center latitude and center longitude must be supplied together.');
    } else {
      const parsedLat = Number(rawLat);
      const parsedLng = Number(rawLng);
      if (!isValidCoordinate(parsedLat, parsedLng)) {
        throw new DeliveryZoneError(400, 'Zone center coordinates are outside valid latitude/longitude bounds.');
      }
      centerLatitude = Number(parsedLat.toFixed(6));
      centerLongitude = Number(parsedLng.toFixed(6));
    }
  }

  // Optional max distance cap (e.g. for pincode/locality zones)
  let maxDistanceKm: number | null = null;
  const rawMaxDist = body.maxDistanceKm !== undefined ? body.maxDistanceKm : base.maxDistanceKm;
  if (rawMaxDist !== undefined && rawMaxDist !== null && rawMaxDist !== '') {
    const numMaxDist = Number(rawMaxDist);
    if (!Number.isFinite(numMaxDist) || numMaxDist <= 0 || numMaxDist > 200) {
      throw new DeliveryZoneError(400, 'Maximum delivery distance must be greater than 0 and up to 200 km.');
    }
    maxDistanceKm = Number(numMaxDist.toFixed(2));
  }

  // Pricing configuration
  const rawPricingType =
    body.pricingType !== undefined ? body.pricingType : base.pricingType || 'fixed';
  if (
    typeof rawPricingType !== 'string' ||
    !VALID_PRICING_TYPES.includes(rawPricingType as DeliveryPricingType)
  ) {
    throw new DeliveryZoneError(400, 'pricingType must be either fixed or distance_based.');
  }
  const pricingType = rawPricingType as DeliveryPricingType;

  const parseNonNegativeNumber = (val: unknown, fallback: number, label: string): number => {
    const raw = val !== undefined ? val : fallback;
    const num = Number(raw);
    if (raw === '' || raw === null || !Number.isFinite(num) || num < 0) {
      throw new DeliveryZoneError(400, `${label} must be a non-negative number.`);
    }
    return roundMoney(num);
  };

  let deliveryFee = 0;
  let baseFee = 0;
  let baseDistanceKm = 0;
  let perKmFee = 0;

  if (pricingType === 'fixed') {
    deliveryFee = parseNonNegativeNumber(body.deliveryFee, base.deliveryFee ?? 0, 'Delivery fee');
  } else {
    baseFee = parseNonNegativeNumber(body.baseFee, base.baseFee ?? 0, 'Base delivery fee');
    baseDistanceKm = parseNonNegativeNumber(
      body.baseDistanceKm,
      base.baseDistanceKm ?? 0,
      'Included base distance (km)'
    );
    perKmFee = parseNonNegativeNumber(body.perKmFee, base.perKmFee ?? 0, 'Per-kilometer fee');
    deliveryFee = baseFee;
  }

  const additionalFee = parseNonNegativeNumber(
    body.additionalFee,
    base.additionalFee ?? 0,
    'Additional surcharge'
  );
  const minOrderAmount = parseNonNegativeNumber(
    body.minOrderAmount,
    base.minOrderAmount ?? 0,
    'Minimum order amount'
  );

  let freeDeliveryThreshold: number | null = null;
  const rawFreeThreshold =
    body.freeDeliveryThreshold !== undefined
      ? body.freeDeliveryThreshold
      : base.freeDeliveryThreshold;
  if (rawFreeThreshold !== undefined && rawFreeThreshold !== null && rawFreeThreshold !== '') {
    const numThreshold = Number(rawFreeThreshold);
    if (!Number.isFinite(numThreshold) || numThreshold < 0) {
      throw new DeliveryZoneError(400, 'Free delivery threshold must be a non-negative number.');
    }
    freeDeliveryThreshold = roundMoney(numThreshold);
  }

  // Delivery time range (minutes) — nullable when intentionally unconfigured (never invented)
  const rawTimeMin =
    body.estimatedTimeMin !== undefined ? body.estimatedTimeMin : base.estimatedTimeMin ?? null;
  const rawTimeMax =
    body.estimatedTimeMax !== undefined ? body.estimatedTimeMax : base.estimatedTimeMax ?? null;
  const hasMinInput = rawTimeMin !== undefined && rawTimeMin !== null && rawTimeMin !== '';
  const hasMaxInput = rawTimeMax !== undefined && rawTimeMax !== null && rawTimeMax !== '';

  let estimatedTimeMin: number | null = null;
  let estimatedTimeMax: number | null = null;

  if (hasMinInput !== hasMaxInput) {
    throw new DeliveryZoneError(
      400,
      'Both minimum and maximum delivery time estimates must be specified together, or leave both blank.'
    );
  }

  if (hasMinInput && hasMaxInput) {
    estimatedTimeMin = Number(rawTimeMin);
    estimatedTimeMax = Number(rawTimeMax);
    if (
      !Number.isInteger(estimatedTimeMin) ||
      !Number.isInteger(estimatedTimeMax) ||
      estimatedTimeMin < 5 ||
      estimatedTimeMax > 1440 ||
      estimatedTimeMin > estimatedTimeMax
    ) {
      throw new DeliveryZoneError(
        400,
        'Estimated delivery time range must use whole minutes between 5 and 1440, with min <= max.'
      );
    }
  }

  // Priority (explicit or smart default per zone type)
  const rawPriority =
    body.priority !== undefined
      ? body.priority
      : base.priority !== undefined && base.zoneType === zoneType
        ? base.priority
        : DEFAULT_PRIORITY_BY_TYPE[zoneType];
  const priority = Number(rawPriority);
  if (!Number.isInteger(priority) || priority < 0 || priority > 1000) {
    throw new DeliveryZoneError(400, 'Priority must be a whole integer between 0 and 1000.');
  }

  const rawIsActive = body.isActive !== undefined ? body.isActive : base.isActive ?? true;
  if (typeof rawIsActive !== 'boolean') {
    throw new DeliveryZoneError(400, 'isActive must be a boolean.');
  }

  const rawColor = body.color !== undefined ? body.color : base.color || '#f59e0b';
  const color =
    typeof rawColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(rawColor.trim())
      ? rawColor.trim()
      : '#f59e0b';

  // Ensure reliable center coordinates exist when radius coverage or distance-based pricing is active
  if (zoneType === 'radius' || pricingType === 'distance_based' || maxDistanceKm !== null) {
    const resolvedCenter = resolveZoneCenterCoordinates(
      { centerLatitude, centerLongitude },
      business
    );
    if (!resolvedCenter) {
      throw new DeliveryZoneError(
        400,
        'Valid store or zone center coordinates (latitude & longitude) are required for radius coverage, max distance, or distance-based pricing.',
        'MISSING_COORDINATES'
      );
    }
  }

  return {
    name,
    description,
    zoneType,
    postalCodes,
    localities,
    minRadiusKm,
    radiusKm,
    centerLatitude,
    centerLongitude,
    maxDistanceKm,
    priority,
    pricingType,
    deliveryFee,
    baseFee,
    baseDistanceKm,
    perKmFee,
    additionalFee,
    minOrderAmount,
    freeDeliveryThreshold,
    estimatedTimeMin,
    estimatedTimeMax,
    color,
    isActive: rawIsActive,
  };
}

/**
 * Prevents ambiguous / conflicting delivery zones within the same business.
 */
export function ensureNoZoneConflicts(
  candidate: NormalizedDeliveryZonePayload,
  existingZones: IDeliveryZone[],
  ignoreZoneId?: string
): void {
  const others = existingZones.filter(z => String(z._id) !== String(ignoreZoneId || ''));

  const nameLower = candidate.name.toLowerCase();
  const duplicateName = others.find(z => String(z.name || '').trim().toLowerCase() === nameLower);
  if (duplicateName) {
    throw new DeliveryZoneError(
      400,
      `A delivery zone named "${duplicateName.name}" already exists in this scope.`,
      'DUPLICATE_ZONE_NAME'
    );
  }

  // Overlap checks apply to active zones so merchants can safely maintain inactive drafts/archives
  if (!candidate.isActive) return;

  const activeOthers = others.filter(z => z.isActive);

  if (candidate.zoneType === 'pincode') {
    const pinSet = new Set(candidate.postalCodes);
    for (const other of activeOthers) {
      if (other.zoneType !== 'pincode') continue;
      for (const existingPin of other.postalCodes || []) {
        const normalizedExisting = normalizePostalCode(existingPin);
        if (pinSet.has(normalizedExisting)) {
          throw new DeliveryZoneError(
            400,
            `PIN/Postal code ${normalizedExisting} is already covered by active zone "${other.name}".`,
            'CONFLICTING_PIN_COVERAGE'
          );
        }
      }
    }
  } else if (candidate.zoneType === 'locality') {
    const locSet = new Set(candidate.localities.map(l => l.toLowerCase()));
    for (const other of activeOthers) {
      if (other.zoneType !== 'locality') continue;
      for (const existingLoc of other.localities || []) {
        const lower = normalizeLocalityToken(existingLoc).toLowerCase();
        if (locSet.has(lower)) {
          throw new DeliveryZoneError(
            400,
            `Locality "${existingLoc}" is already covered by active zone "${other.name}".`,
            'CONFLICTING_LOCALITY_COVERAGE'
          );
        }
      }
    }
  } else if (candidate.zoneType === 'radius') {
    for (const other of activeOthers) {
      if (other.zoneType !== 'radius') continue;
      const sameOuter = Number(other.radiusKm || 0) === Number(candidate.radiusKm || 0);
      const sameInner = Number(other.minRadiusKm || 0) === Number(candidate.minRadiusKm || 0);
      if (sameOuter && sameInner && other.priority === candidate.priority) {
        throw new DeliveryZoneError(
          400,
          `An active radius zone "${other.name}" already covers the identical ${candidate.minRadiusKm}-${candidate.radiusKm} km range at priority ${candidate.priority}. Adjust range or priority.`,
          'CONFLICTING_RADIUS_COVERAGE'
        );
      }
    }
  }
}

export interface DeliveryCheckAddressInput {
  houseNumber?: unknown;
  street?: unknown;
  area?: unknown;
  landmark?: unknown;
  city?: unknown;
  state?: unknown;
  postalCode?: unknown;
  country?: unknown;
  latitude?: unknown;
  longitude?: unknown;
}

export interface DeliveryEvaluationResult {
  deliverable: boolean;
  deliveryType: 'delivery' | 'pickup';
  businessId: string;
  businessName: string;
  pickupAvailable: boolean;
  deliveryAvailable: boolean;
  isStoreOpenNow: boolean;
  enforceZones: boolean;
  reasonCode: string;
  message: string;
  requiresCoordinatesHint: boolean;
  matchedZone: {
    _id: string;
    name: string;
    zoneType: DeliveryZoneType;
    pricingType: DeliveryPricingType;
    priority: number;
    estimatedDeliveryTime: string;
    estimateAvailable: boolean;
    estimateStatus: DeliveryEstimateStatus;
    estimateDisplay: string;
    minOrderAmount: number;
    freeDeliveryThreshold: number | null;
  } | null;
  matchedBy: string;
  distanceKm: number | null;
  pricingMode: IOrderDeliverySnapshot['pricingMode'];
  baseDeliveryFee: number;
  additionalFee: number;
  finalDeliveryFee: number;
  freeDeliveryApplied: boolean;
  freeDeliveryThreshold: number | null;
  amountToFreeDelivery: number | null;
  effectiveMinOrder: number;
  meetsMinOrder: boolean;
  shortfallForMinOrder: number;
  estimatedTimeMin: number | null;
  estimatedTimeMax: number | null;
  estimatedDeliveryTime: string;
  estimateAvailable: boolean;
  estimateStatus: DeliveryEstimateStatus;
  estimateDisplay: string;
  estimateDisclaimer: string;
  nextOperatingWindow: string | null;
  ruleDescription: string;
  snapshot: IOrderDeliverySnapshot;
}

function localityMatchesAddressFields(
  locality: string,
  fields: string[]
): boolean {
  const target = normalizeLocalityToken(locality).toLowerCase();
  if (!target) return false;
  const pattern = new RegExp(
    `(^|[\\s,./()\\-|])${escapeRegex(target)}([\\s,./()\\-|]|$)`,
    'i'
  );
  return fields.some(field => field && pattern.test(field));
}

function buildZonePricingOutcome(
  zone: IDeliveryZone,
  subtotal: number,
  distanceKm: number | null,
  businessMinOrder: number,
  matchedBy: string
): {
  pricingMode: IOrderDeliverySnapshot['pricingMode'];
  baseFee: number;
  additionalFee: number;
  finalFee: number;
  freeDeliveryApplied: boolean;
  effectiveMinOrder: number;
  ruleDescription: string;
} {
  let baseFee = 0;
  let pricingMode: IOrderDeliverySnapshot['pricingMode'] = 'zone_fixed';
  let baseRuleText = '';

  if (zone.pricingType === 'distance_based') {
    pricingMode = 'zone_distance';
    const dKm = distanceKm ?? 0;
    const freeKm = Number(zone.baseDistanceKm || 0);
    const extraKm = Math.max(0, Number((dKm - freeKm).toFixed(2)));
    baseFee = roundMoney(Number(zone.baseFee || 0) + extraKm * Number(zone.perKmFee || 0));
    baseRuleText =
      freeKm > 0
        ? `${formatCurrency(zone.baseFee)} up to ${freeKm} km + ${formatCurrency(zone.perKmFee)}/km`
        : `${formatCurrency(zone.baseFee)} base + ${formatCurrency(zone.perKmFee)}/km`;
  } else {
    pricingMode = 'zone_fixed';
    baseFee = roundMoney(Number(zone.deliveryFee || 0));
    baseRuleText =
      baseFee === 0 ? 'Free zone delivery' : `${formatCurrency(baseFee)} fixed fee`;
  }

  const additionalFee = roundMoney(Number(zone.additionalFee || 0));
  const rawCombinedFee = roundMoney(baseFee + additionalFee);
  const threshold =
    zone.freeDeliveryThreshold !== null && zone.freeDeliveryThreshold !== undefined
      ? roundMoney(Number(zone.freeDeliveryThreshold))
      : null;

  const freeDeliveryApplied = threshold !== null && subtotal >= threshold;
  const finalFee = freeDeliveryApplied ? 0 : rawCombinedFee;
  const effectiveMinOrder = roundMoney(
    Math.max(Number(businessMinOrder || 0), Number(zone.minOrderAmount || 0))
  );

  const surchargeNote = additionalFee > 0 ? ` + ${formatCurrency(additionalFee)} surcharge` : '';
  const freeNote =
    threshold !== null
      ? freeDeliveryApplied
        ? ` (Free delivery unlocked >= ${formatCurrency(threshold)})`
        : ` (Free >= ${formatCurrency(threshold)})`
      : '';

  const ruleDescription = `${zone.name} (${matchedBy}): ${baseRuleText}${surchargeNote}${freeNote}`;

  return {
    pricingMode,
    baseFee,
    additionalFee,
    finalFee,
    freeDeliveryApplied,
    effectiveMinOrder,
    ruleDescription,
  };
}

export function matchAddressAgainstZoneList(params: {
  zones: IDeliveryZone[];
  business: any;
  normalizedPin: string;
  localityFields: string[];
  hasCustomerCoords: boolean;
  custLat: number | null;
  custLng: number | null;
  directDistanceKm: number | null;
  subtotal: number;
  baseMinOrder: number;
}): {
  bestMatch: {
    zone: IDeliveryZone;
    matchedBy: string;
    distanceKm: number | null;
    pricing: ReturnType<typeof buildZonePricingOutcome>;
  } | null;
  inactiveMatch: IDeliveryZone | null;
  blockedByMissingCoords: boolean;
  blockedByMaxDistance: boolean;
} {
  const {
    zones,
    business,
    normalizedPin,
    localityFields,
    hasCustomerCoords,
    custLat,
    custLng,
    directDistanceKm,
    subtotal,
    baseMinOrder,
  } = params;

  const activeZones = zones.filter((z) => z.isActive);
  const matches: Array<{
    zone: IDeliveryZone;
    matchedBy: string;
    distanceKm: number | null;
    pricing: ReturnType<typeof buildZonePricingOutcome>;
  }> = [];

  let blockedByMissingCoords = false;
  let blockedByMaxDistance = false;

  for (const zone of activeZones) {
    const zoneCenter = resolveZoneCenterCoordinates(zone, business);
    const zoneDistanceKm =
      hasCustomerCoords && zoneCenter
        ? computeHaversineKm(zoneCenter.latitude, zoneCenter.longitude, custLat!, custLng!)
        : directDistanceKm;

    let isMatch = false;
    let matchedBy = '';

    if (zone.zoneType === 'pincode') {
      if (
        normalizedPin &&
        (zone.postalCodes || []).some((p) => normalizePostalCode(p) === normalizedPin)
      ) {
        isMatch = true;
        matchedBy = `PIN ${normalizedPin}`;
      }
    } else if (zone.zoneType === 'locality') {
      const matchedLoc = (zone.localities || []).find((loc) =>
        localityMatchesAddressFields(loc, localityFields)
      );
      if (matchedLoc) {
        isMatch = true;
        matchedBy = `Locality ${matchedLoc}`;
      }
    } else if (zone.zoneType === 'radius') {
      if (!hasCustomerCoords || !zoneCenter || zoneDistanceKm === null) {
        blockedByMissingCoords = true;
        continue;
      }
      const minR = Number(zone.minRadiusKm || 0);
      const maxR = Number(zone.radiusKm || 0);
      if (zoneDistanceKm >= minR && zoneDistanceKm <= maxR) {
        isMatch = true;
        matchedBy = `Within ${zoneDistanceKm} km (≤ ${maxR} km)`;
      }
    }

    if (!isMatch) continue;

    if (zone.maxDistanceKm !== null && zone.maxDistanceKm !== undefined) {
      if (zoneDistanceKm === null) {
        blockedByMissingCoords = true;
        continue;
      }
      if (zoneDistanceKm > zone.maxDistanceKm) {
        blockedByMaxDistance = true;
        continue;
      }
    }

    if (zone.pricingType === 'distance_based' && zoneDistanceKm === null) {
      blockedByMissingCoords = true;
      continue;
    }

    const pricing = buildZonePricingOutcome(
      zone,
      subtotal,
      zoneDistanceKm ?? directDistanceKm,
      baseMinOrder,
      matchedBy
    );

    matches.push({
      zone,
      matchedBy,
      distanceKm: zoneDistanceKm ?? directDistanceKm,
      pricing,
    });
  }

  if (matches.length > 0) {
    matches.sort((a, b) => {
      if (a.zone.priority !== b.zone.priority) {
        return b.zone.priority - a.zone.priority;
      }
      const specDiff = ZONE_SPECIFICITY_RANK[b.zone.zoneType] - ZONE_SPECIFICITY_RANK[a.zone.zoneType];
      if (specDiff !== 0) return specDiff;
      if (a.zone.zoneType === 'radius' && b.zone.zoneType === 'radius') {
        const rA = Number(a.zone.radiusKm || Number.MAX_SAFE_INTEGER);
        const rB = Number(b.zone.radiusKm || Number.MAX_SAFE_INTEGER);
        if (rA !== rB) return rA - rB;
      }
      if (a.pricing.finalFee !== b.pricing.finalFee) {
        return a.pricing.finalFee - b.pricing.finalFee;
      }
      return String(a.zone._id).localeCompare(String(b.zone._id));
    });
    return {
      bestMatch: matches[0],
      inactiveMatch: null,
      blockedByMissingCoords,
      blockedByMaxDistance,
    };
  }

  const inactiveMatch =
    zones
      .filter((z) => !z.isActive)
      .find((z) => {
        if (z.zoneType === 'pincode' && normalizedPin) {
          return (z.postalCodes || []).some((p) => normalizePostalCode(p) === normalizedPin);
        }
        if (z.zoneType === 'locality') {
          return (z.localities || []).some((loc) =>
            localityMatchesAddressFields(loc, localityFields)
          );
        }
        if (z.zoneType === 'radius' && hasCustomerCoords) {
          const zCenter = resolveZoneCenterCoordinates(z, business);
          if (!zCenter) return false;
          const dist = computeHaversineKm(zCenter.latitude, zCenter.longitude, custLat!, custLng!);
          return dist >= Number(z.minRadiusKm || 0) && dist <= Number(z.radiusKm || 0);
        }
        return false;
      }) || null;

  return {
    bestMatch: null,
    inactiveMatch,
    blockedByMissingCoords,
    blockedByMaxDistance,
  };
}

/**
 * Deterministic backend delivery coverage & fee engine.
 * Used by both checkout preview (`POST /api/delivery-zones/check`) and atomic order creation (`order.service.ts`).
 */
export function evaluateBusinessDelivery(params: {
  business: any;
  zones: IDeliveryZone[];
  deliveryType: 'delivery' | 'pickup';
  address?: DeliveryCheckAddressInput | null;
  subtotal?: number;
  platformDeliveryConfig?: Partial<IPlatformDeliveryConfig> | null;
  platformZones?: IDeliveryZone[];
}): DeliveryEvaluationResult {
  const { business, zones, deliveryType, address } = params;
  const platformCfg = resolveEffectivePlatformDeliveryConfig({
    deliveryConfig: params.platformDeliveryConfig || undefined,
  });
  const platformZones = Array.isArray(params.platformZones) ? params.platformZones : [];
  const subtotal =
    typeof params.subtotal === 'number' && Number.isFinite(params.subtotal) && params.subtotal >= 0
      ? roundMoney(params.subtotal)
      : 0;

  const pickupAvailable = platformCfg.pickupEnabled && business.pickupAvailable === true;
  const deliveryAvailable =
    platformCfg.platformDeliveryEnabled &&
    platformCfg.merchantDeliveryEnabled &&
    business.deliveryAvailable === true;
  const isStoreOpenNow = business.openingHours
    ? calculateIsOpenNow(business.openingHours, business.timezone)
    : true;
  const nextOperatingWindow = business.openingHours
    ? getNextOpeningWindowLabel(business.openingHours, business.timezone)
    : null;
  const businessMinOrder = roundMoney(Number(business.minOrderAmount || 0));
  const enforceZones =
    Boolean(business.deliveryConfig?.enforceZones) || (Array.isArray(zones) && zones.length > 0);
  const now = new Date();

  const buildUnavailableResult = (
    reasonCode: string,
    message: string,
    extra: Partial<DeliveryEvaluationResult> = {}
  ): DeliveryEvaluationResult => ({
    deliverable: false,
    deliveryType,
    businessId: String(business._id),
    businessName: business.name,
    pickupAvailable,
    deliveryAvailable,
    isStoreOpenNow,
    enforceZones,
    reasonCode,
    message,
    requiresCoordinatesHint: Boolean(extra.requiresCoordinatesHint),
    matchedZone: null,
    matchedBy: '',
    distanceKm: extra.distanceKm ?? null,
    pricingMode: deliveryType === 'pickup' ? 'pickup_free' : 'store_default_free',
    baseDeliveryFee: 0,
    additionalFee: 0,
    finalDeliveryFee: 0,
    freeDeliveryApplied: false,
    freeDeliveryThreshold: null,
    amountToFreeDelivery: null,
    effectiveMinOrder: businessMinOrder,
    meetsMinOrder: subtotal >= businessMinOrder,
    shortfallForMinOrder:
      subtotal >= businessMinOrder ? 0 : roundMoney(businessMinOrder - subtotal),
    estimatedTimeMin: null,
    estimatedTimeMax: null,
    estimatedDeliveryTime: '',
    estimateAvailable: false,
    estimateStatus: 'unconfigured',
    estimateDisplay: 'Delivery time estimate unavailable',
    estimateDisclaimer: message,
    nextOperatingWindow,
    ruleDescription: message,
    snapshot: {
      fulfillmentMethod: deliveryType,
      pricingMode: deliveryType === 'pickup' ? 'pickup_free' : 'store_default_free',
      zoneId: null,
      zoneName: '',
      zoneType: null,
      matchedBy: '',
      baseDeliveryFee: 0,
      additionalFee: 0,
      finalDeliveryFee: 0,
      freeDeliveryApplied: false,
      freeDeliveryThreshold: null,
      minOrderAmount: businessMinOrder,
      distanceKm: null,
      estimatedTimeMin: null,
      estimatedTimeMax: null,
      estimatedDeliveryTime: '',
      estimateAvailable: false,
      estimateStatus: 'unconfigured',
      estimateDisplay: 'Delivery time estimate unavailable',
      estimateDisclaimer: message,
      isStoreOpenNow,
      nextOperatingWindow,
      ruleDescription: message,
      capturedAt: now,
    },
  });

  if (business.status !== 'active' || business.isDeleted) {
    return buildUnavailableResult(
      'BUSINESS_INACTIVE',
      `${business.name} is currently not accepting online orders.`
    );
  }

  // Pickup flow: always zero delivery fee, no zone restrictions
  if (deliveryType === 'pickup') {
    if (!platformCfg.pickupEnabled) {
      return buildUnavailableResult(
        'PLATFORM_PICKUP_DISABLED',
        'In-store pickup is currently disabled across the marketplace.'
      );
    }
    if (business.pickupAvailable !== true) {
      return buildUnavailableResult(
        'PICKUP_DISABLED',
        'In-store pickup is not available for this business.'
      );
    }

    const meetsMinOrder = subtotal >= businessMinOrder;
    const shortfall = meetsMinOrder ? 0 : roundMoney(businessMinOrder - subtotal);
    const snapshot: IOrderDeliverySnapshot = {
      fulfillmentMethod: 'pickup',
      pricingMode: 'pickup_free',
      zoneId: null,
      zoneName: 'In-Store Pickup',
      zoneType: null,
      matchedBy: 'pickup',
      baseDeliveryFee: 0,
      additionalFee: 0,
      finalDeliveryFee: 0,
      freeDeliveryApplied: true,
      freeDeliveryThreshold: null,
      minOrderAmount: businessMinOrder,
      distanceKm: null,
      estimatedTimeMin: 15,
      estimatedTimeMax: 30,
      estimatedDeliveryTime: '15-30 mins (Counter Pickup)',
      estimateAvailable: true,
      estimateStatus: isStoreOpenNow ? 'configured' : 'outside_operating_hours',
      estimateDisplay: 'Ready for pickup in ~15–30 minutes (approximate)',
      estimateDisclaimer: !isStoreOpenNow && nextOperatingWindow
        ? `Store is currently outside operating hours (opens ${nextOperatingWindow}).`
        : 'Counter pickup preparation time is approximate.',
      isStoreOpenNow,
      nextOperatingWindow,
      ruleDescription: 'In-store counter pickup (No delivery charge)',
      capturedAt: now,
    };

    return {
      deliverable: true,
      deliveryType: 'pickup',
      businessId: String(business._id),
      businessName: business.name,
      pickupAvailable,
      deliveryAvailable,
      isStoreOpenNow,
      enforceZones,
      reasonCode: 'PICKUP_AVAILABLE',
      message: 'In-store pickup is available at zero delivery charge.',
      requiresCoordinatesHint: false,
      matchedZone: null,
      matchedBy: 'pickup',
      distanceKm: null,
      pricingMode: 'pickup_free',
      baseDeliveryFee: 0,
      additionalFee: 0,
      finalDeliveryFee: 0,
      freeDeliveryApplied: true,
      freeDeliveryThreshold: null,
      amountToFreeDelivery: null,
      effectiveMinOrder: businessMinOrder,
      meetsMinOrder,
      shortfallForMinOrder: shortfall,
      estimatedTimeMin: 15,
      estimatedTimeMax: 30,
      estimatedDeliveryTime: '15-30 mins (Counter Pickup)',
      estimateAvailable: true,
      estimateStatus: isStoreOpenNow ? 'configured' : 'outside_operating_hours',
      estimateDisplay: 'Ready for pickup in ~15–30 minutes (approximate)',
      estimateDisclaimer: snapshot.estimateDisclaimer || '',
      nextOperatingWindow,
      ruleDescription: snapshot.ruleDescription,
      snapshot,
    };
  }

  // Delivery flow
  if (!platformCfg.platformDeliveryEnabled) {
    return buildUnavailableResult(
      'PLATFORM_DELIVERY_DISABLED',
      `Delivery is currently disabled platform-wide.${pickupAvailable ? ' You may select In-Store Pickup.' : ''}`
    );
  }
  if (!platformCfg.merchantDeliveryEnabled) {
    return buildUnavailableResult(
      'MERCHANT_DELIVERY_DISABLED',
      `Merchant-managed delivery is currently disabled platform-wide.${pickupAvailable ? ' You may select In-Store Pickup.' : ''}`
    );
  }
  if (business.deliveryAvailable !== true) {
    return buildUnavailableResult(
      'DELIVERY_DISABLED',
      'Local delivery is not available for this business.'
    );
  }

  const normalizedPin = normalizePostalCode(address?.postalCode);
  const localityFields = [
    typeof address?.area === 'string' ? address.area.trim() : '',
    typeof address?.street === 'string' ? address.street.trim() : '',
    typeof address?.landmark === 'string' ? address.landmark.trim() : '',
    typeof address?.city === 'string' ? address.city.trim() : '',
  ].filter(Boolean);

  let custLat: number | null = null;
  let custLng: number | null = null;
  if (
    address?.latitude !== undefined &&
    address?.latitude !== null &&
    address?.latitude !== '' &&
    address?.longitude !== undefined &&
    address?.longitude !== null &&
    address?.longitude !== ''
  ) {
    const pLat = Number(address.latitude);
    const pLng = Number(address.longitude);
    if (isValidCoordinate(pLat, pLng)) {
      custLat = pLat;
      custLng = pLng;
    }
  }
  const hasCustomerCoords = custLat !== null && custLng !== null;
  const businessCenter = resolveValidBusinessCoordinates(business);
  const directDistanceKm =
    hasCustomerCoords && businessCenter
      ? computeHaversineKm(businessCenter.latitude, businessCenter.longitude, custLat!, custLng!)
      : null;

  if (
    platformCfg.maxDeliveryDistanceKm !== null &&
    directDistanceKm !== null &&
    directDistanceKm > platformCfg.maxDeliveryDistanceKm
  ) {
    return buildUnavailableResult(
      'EXCEEDS_PLATFORM_MAX_DISTANCE',
      `Your delivery address (${directDistanceKm} km) exceeds the platform maximum delivery distance (${platformCfg.maxDeliveryDistanceKm} km).${pickupAvailable ? ' In-Store Pickup is still available.' : ''}`,
      { distanceKm: directDistanceKm }
    );
  }

  const platformZoneEval =
    platformZones.length > 0
      ? matchAddressAgainstZoneList({
          zones: platformZones,
          business,
          normalizedPin,
          localityFields,
          hasCustomerCoords,
          custLat,
          custLng,
          directDistanceKm,
          subtotal,
          baseMinOrder: businessMinOrder > 0 ? businessMinOrder : platformCfg.minOrderAmountForDelivery,
        })
      : { bestMatch: null, inactiveMatch: null, blockedByMissingCoords: false, blockedByMaxDistance: false };

  if (platformCfg.enforceGlobalServiceAreas) {
    if (!platformZoneEval.bestMatch) {
      if (platformZoneEval.inactiveMatch) {
        return buildUnavailableResult(
          'PLATFORM_ZONE_INACTIVE',
          `Delivery to service area "${platformZoneEval.inactiveMatch.name}" is currently disabled.${pickupAvailable ? ' You may choose In-Store Pickup instead.' : ''}`,
          { distanceKm: directDistanceKm }
        );
      }
      return buildUnavailableResult(
        'OUTSIDE_PLATFORM_SERVICE_AREA',
        `Your delivery address is outside supported marketplace delivery service areas.${pickupAvailable ? ' You may switch to In-Store Pickup.' : ''}`,
        {
          distanceKm: directDistanceKm,
          requiresCoordinatesHint: platformZoneEval.blockedByMissingCoords,
        }
      );
    }
  }

  // Storewide fallback mode (zero business zones configured and zone restriction not enabled)
  if (!enforceZones) {
    const config = business.deliveryConfig;
    const explicitUsePlatformDefaults = Boolean(config?.usePlatformDefaults);
    const rawDefaultFee = config?.defaultDeliveryFee;
    const hasMerchantFee =
      !explicitUsePlatformDefaults &&
      config &&
      rawDefaultFee !== null &&
      rawDefaultFee !== undefined &&
      Number.isFinite(Number(rawDefaultFee)) &&
      Number(rawDefaultFee) >= 0;

    // Tier 3 precedence: Matched active Platform Zone (when store delegates to platform defaults or has no custom store fee)
    if (!hasMerchantFee && platformZoneEval.bestMatch) {
      const best = platformZoneEval.bestMatch;
      const z = best.zone;
      const p = best.pricing;
      const effMin = z.estimatedTimeMin ?? platformCfg.defaultEstimatedTimeMin;
      const effMax = z.estimatedTimeMax ?? platformCfg.defaultEstimatedTimeMax;
      const zoneEstimate = buildDeliveryEstimateSummary(effMin, effMax, isStoreOpenNow, nextOperatingWindow);
      const meetsMinOrder = subtotal >= p.effectiveMinOrder;
      const shortfall = meetsMinOrder ? 0 : roundMoney(p.effectiveMinOrder - subtotal);
      const threshold =
        z.freeDeliveryThreshold !== null && z.freeDeliveryThreshold !== undefined
          ? roundMoney(Number(z.freeDeliveryThreshold))
          : platformCfg.freeDeliveryThreshold;
      const freeApplied = threshold !== null && subtotal >= threshold;
      const finalFee = freeApplied ? 0 : p.finalFee;
      const amountToFree =
        threshold !== null && !freeApplied && subtotal < threshold
          ? roundMoney(threshold - subtotal)
          : null;

      const snapshot: IOrderDeliverySnapshot = {
        fulfillmentMethod: 'delivery',
        pricingMode: p.pricingMode,
        zoneId: String(z._id),
        zoneName: `${z.name} (Platform Area)`,
        zoneType: z.zoneType,
        matchedBy: best.matchedBy,
        baseDeliveryFee: p.baseFee,
        additionalFee: p.additionalFee,
        finalDeliveryFee: finalFee,
        freeDeliveryApplied: freeApplied,
        freeDeliveryThreshold: threshold,
        minOrderAmount: p.effectiveMinOrder,
        distanceKm: best.distanceKm,
        estimatedTimeMin: zoneEstimate.estimatedTimeMin,
        estimatedTimeMax: zoneEstimate.estimatedTimeMax,
        estimatedDeliveryTime: zoneEstimate.estimatedDeliveryTime,
        estimateAvailable: zoneEstimate.estimateAvailable,
        estimateStatus: zoneEstimate.estimateStatus,
        estimateDisplay: zoneEstimate.estimateDisplay,
        estimateDisclaimer: zoneEstimate.estimateDisclaimer,
        isStoreOpenNow,
        nextOperatingWindow,
        ruleDescription: p.ruleDescription,
        capturedAt: now,
      };

      return {
        deliverable: true,
        deliveryType: 'delivery',
        businessId: String(business._id),
        businessName: business.name,
        pickupAvailable,
        deliveryAvailable,
        isStoreOpenNow,
        enforceZones: false,
        reasonCode: 'PLATFORM_ZONE_MATCHED',
        message: p.ruleDescription,
        requiresCoordinatesHint: false,
        matchedZone: {
          _id: String(z._id),
          name: z.name,
          zoneType: z.zoneType,
          pricingType: z.pricingType,
          priority: z.priority,
          estimatedDeliveryTime: zoneEstimate.estimatedDeliveryTime,
          estimateAvailable: zoneEstimate.estimateAvailable,
          estimateStatus: zoneEstimate.estimateStatus,
          estimateDisplay: zoneEstimate.estimateDisplay,
          minOrderAmount: p.effectiveMinOrder,
          freeDeliveryThreshold: threshold,
        },
        matchedBy: best.matchedBy,
        distanceKm: best.distanceKm,
        pricingMode: p.pricingMode,
        baseDeliveryFee: p.baseFee,
        additionalFee: p.additionalFee,
        finalDeliveryFee: finalFee,
        freeDeliveryApplied: freeApplied,
        freeDeliveryThreshold: threshold,
        amountToFreeDelivery: amountToFree,
        effectiveMinOrder: p.effectiveMinOrder,
        meetsMinOrder,
        shortfallForMinOrder: shortfall,
        estimatedTimeMin: zoneEstimate.estimatedTimeMin,
        estimatedTimeMax: zoneEstimate.estimatedTimeMax,
        estimatedDeliveryTime: zoneEstimate.estimatedDeliveryTime,
        estimateAvailable: zoneEstimate.estimateAvailable,
        estimateStatus: zoneEstimate.estimateStatus,
        estimateDisplay: zoneEstimate.estimateDisplay,
        estimateDisclaimer: zoneEstimate.estimateDisclaimer,
        nextOperatingWindow,
        ruleDescription: p.ruleDescription,
        snapshot,
      };
    }

    // Tier 2 (merchant storewide) or Tier 4 (Platform Global Default fallback)
    const resolvedFeeSource = hasMerchantFee
      ? Number(rawDefaultFee)
      : platformCfg.defaultDeliveryCharge;

    if (
      resolvedFeeSource === null ||
      resolvedFeeSource === undefined ||
      !Number.isFinite(Number(resolvedFeeSource)) ||
      Number(resolvedFeeSource) < 0
    ) {
      return buildUnavailableResult(
        'DELIVERY_FEE_UNCONFIGURED',
        `Delivery pricing is not configured for ${business.name}. Please choose In-Store Pickup or contact the store.`
      );
    }

    const defaultFee = roundMoney(Math.max(0, Number(resolvedFeeSource)));
    const freeThresholdRaw = hasMerchantFee
      ? config.freeDeliveryThreshold
      : platformCfg.freeDeliveryThreshold;
    const freeThreshold =
      freeThresholdRaw !== null && freeThresholdRaw !== undefined
        ? roundMoney(Math.max(0, Number(freeThresholdRaw)))
        : null;
    const freeApplied = freeThreshold !== null && subtotal >= freeThreshold;
    const finalFee = freeApplied ? 0 : defaultFee;

    const effectiveEstMin =
      hasMerchantFee && config.estimatedTimeMin != null
        ? config.estimatedTimeMin
        : !hasMerchantFee
          ? platformCfg.defaultEstimatedTimeMin
          : config.estimatedTimeMin;
    const effectiveEstMax =
      hasMerchantFee && config.estimatedTimeMax != null
        ? config.estimatedTimeMax
        : !hasMerchantFee
          ? platformCfg.defaultEstimatedTimeMax
          : config.estimatedTimeMax;

    const storeEstimate = buildDeliveryEstimateSummary(
      effectiveEstMin,
      effectiveEstMax,
      isStoreOpenNow,
      nextOperatingWindow
    );
    const pricingMode: IOrderDeliverySnapshot['pricingMode'] =
      finalFee === 0 ? 'store_default_free' : 'store_default_fixed';
    const effectiveMinOrder =
      businessMinOrder > 0 ? businessMinOrder : platformCfg.minOrderAmountForDelivery;
    const meetsMinOrder = subtotal >= effectiveMinOrder;
    const shortfall = meetsMinOrder ? 0 : roundMoney(effectiveMinOrder - subtotal);
    const amountToFree =
      freeThreshold !== null && !freeApplied && subtotal < freeThreshold
        ? roundMoney(freeThreshold - subtotal)
        : null;
    const scopeLabel = hasMerchantFee ? 'local delivery' : 'platform default delivery';
    const ruleDesc =
      finalFee === 0 && freeThreshold !== null && freeApplied
        ? `Free ${scopeLabel} unlocked (>= ${formatCurrency(freeThreshold)})`
        : finalFee === 0
          ? `Free ${scopeLabel}`
          : freeThreshold !== null
            ? `Standard ${scopeLabel}: ${formatCurrency(defaultFee)} (Free >= ${formatCurrency(freeThreshold)})`
            : `Standard ${scopeLabel}: ${formatCurrency(defaultFee)}`;

    const snapshot: IOrderDeliverySnapshot = {
      fulfillmentMethod: 'delivery',
      pricingMode,
      zoneId: null,
      zoneName: hasMerchantFee ? 'Storewide Local Delivery' : 'Platform Default Delivery',
      zoneType: null,
      matchedBy: hasMerchantFee ? 'store_default' : 'platform_default',
      baseDeliveryFee: defaultFee,
      additionalFee: 0,
      finalDeliveryFee: finalFee,
      freeDeliveryApplied: freeApplied,
      freeDeliveryThreshold: freeThreshold,
      minOrderAmount: effectiveMinOrder,
      distanceKm: directDistanceKm,
      estimatedTimeMin: storeEstimate.estimatedTimeMin,
      estimatedTimeMax: storeEstimate.estimatedTimeMax,
      estimatedDeliveryTime: storeEstimate.estimatedDeliveryTime,
      estimateAvailable: storeEstimate.estimateAvailable,
      estimateStatus: storeEstimate.estimateStatus,
      estimateDisplay: storeEstimate.estimateDisplay,
      estimateDisclaimer: storeEstimate.estimateDisclaimer,
      isStoreOpenNow,
      nextOperatingWindow,
      ruleDescription: ruleDesc,
      capturedAt: now,
    };

    return {
      deliverable: true,
      deliveryType: 'delivery',
      businessId: String(business._id),
      businessName: business.name,
      pickupAvailable,
      deliveryAvailable,
      isStoreOpenNow,
      enforceZones,
      reasonCode: hasMerchantFee ? 'STORE_DEFAULT_DELIVERY' : 'PLATFORM_DEFAULT_DELIVERY',
      message: ruleDesc,
      requiresCoordinatesHint: false,
      matchedZone: null,
      matchedBy: hasMerchantFee ? 'store_default' : 'platform_default',
      distanceKm: directDistanceKm,
      pricingMode,
      baseDeliveryFee: defaultFee,
      additionalFee: 0,
      finalDeliveryFee: finalFee,
      freeDeliveryApplied: freeApplied,
      freeDeliveryThreshold: freeThreshold,
      amountToFreeDelivery: amountToFree,
      effectiveMinOrder,
      meetsMinOrder,
      shortfallForMinOrder: shortfall,
      estimatedTimeMin: storeEstimate.estimatedTimeMin,
      estimatedTimeMax: storeEstimate.estimatedTimeMax,
      estimatedDeliveryTime: storeEstimate.estimatedDeliveryTime,
      estimateAvailable: storeEstimate.estimateAvailable,
      estimateStatus: storeEstimate.estimateStatus,
      estimateDisplay: storeEstimate.estimateDisplay,
      estimateDisclaimer: storeEstimate.estimateDisclaimer,
      nextOperatingWindow,
      ruleDescription: ruleDesc,
      snapshot,
    };
  }

  // Zone-restricted delivery mode
  const activeZones = zones.filter(z => z.isActive);
  if (activeZones.length === 0) {
    return buildUnavailableResult(
      'NO_ACTIVE_ZONES',
      `${business.name} currently has no active delivery zones accepting orders.${pickupAvailable ? ' You may switch to In-Store Pickup.' : ''}`,
      { distanceKm: directDistanceKm }
    );
  }

  interface CandidateMatch {
    zone: IDeliveryZone;
    matchedBy: string;
    distanceKm: number | null;
    pricing: ReturnType<typeof buildZonePricingOutcome>;
  }

  const matches: CandidateMatch[] = [];
  let blockedByMissingCoords = false;
  let blockedByMaxDistance = false;

  for (const zone of activeZones) {
    const zoneCenter = resolveZoneCenterCoordinates(zone, business);
    const zoneDistanceKm =
      hasCustomerCoords && zoneCenter
        ? computeHaversineKm(zoneCenter.latitude, zoneCenter.longitude, custLat!, custLng!)
        : null;

    let isMatch = false;
    let matchedBy = '';

    if (zone.zoneType === 'pincode') {
      if (normalizedPin && (zone.postalCodes || []).some(p => normalizePostalCode(p) === normalizedPin)) {
        isMatch = true;
        matchedBy = `PIN ${normalizedPin}`;
      }
    } else if (zone.zoneType === 'locality') {
      const matchedLoc = (zone.localities || []).find(loc =>
        localityMatchesAddressFields(loc, localityFields)
      );
      if (matchedLoc) {
        isMatch = true;
        matchedBy = `Locality ${matchedLoc}`;
      }
    } else if (zone.zoneType === 'radius') {
      if (!hasCustomerCoords || !zoneCenter || zoneDistanceKm === null) {
        blockedByMissingCoords = true;
        continue;
      }
      const minR = Number(zone.minRadiusKm || 0);
      const maxR = Number(zone.radiusKm || 0);
      if (zoneDistanceKm >= minR && zoneDistanceKm <= maxR) {
        isMatch = true;
        matchedBy = `Within ${zoneDistanceKm} km (≤ ${maxR} km)`;
      }
    }

    if (!isMatch) continue;

    // Optional maximum distance cap on PIN/locality zones
    if (zone.maxDistanceKm !== null && zone.maxDistanceKm !== undefined) {
      if (zoneDistanceKm === null) {
        blockedByMissingCoords = true;
        continue;
      }
      if (zoneDistanceKm > zone.maxDistanceKm) {
        blockedByMaxDistance = true;
        continue;
      }
    }

    // Distance-based pricing requires verified distance
    if (zone.pricingType === 'distance_based' && zoneDistanceKm === null) {
      blockedByMissingCoords = true;
      continue;
    }

    const pricing = buildZonePricingOutcome(
      zone,
      subtotal,
      zoneDistanceKm ?? directDistanceKm,
      businessMinOrder,
      matchedBy
    );

    matches.push({
      zone,
      matchedBy,
      distanceKm: zoneDistanceKm ?? directDistanceKm,
      pricing,
    });
  }

  if (matches.length === 0) {
    if (blockedByMaxDistance) {
      return buildUnavailableResult(
        'OUTSIDE_MAX_DISTANCE',
        `Your address exceeds this store's maximum delivery distance (${directDistanceKm ?? ''} km).${pickupAvailable ? ' In-Store Pickup is still available.' : ''}`,
        { distanceKm: directDistanceKm }
      );
    }

    // Check if an inactive zone matched first so paused zone guidance isn't masked by unpinned radius zones
    const inactiveMatch = zones
      .filter(z => !z.isActive)
      .find(z => {
        if (z.zoneType === 'pincode' && normalizedPin) {
          return (z.postalCodes || []).some(p => normalizePostalCode(p) === normalizedPin);
        }
        if (z.zoneType === 'locality') {
          return (z.localities || []).some(loc => localityMatchesAddressFields(loc, localityFields));
        }
        if (z.zoneType === 'radius' && hasCustomerCoords) {
          const zCenter = resolveZoneCenterCoordinates(z, business);
          if (!zCenter) return false;
          const dist = computeHaversineKm(zCenter.latitude, zCenter.longitude, custLat!, custLng!);
          return dist >= Number(z.minRadiusKm || 0) && dist <= Number(z.radiusKm || 0);
        }
        return false;
      });

    if (inactiveMatch) {
      return buildUnavailableResult(
        'ZONE_INACTIVE',
        `Delivery to "${inactiveMatch.name}" is temporarily paused by ${business.name}.${pickupAvailable ? ' You can choose In-Store Pickup instead.' : ''}`,
        { distanceKm: directDistanceKm }
      );
    }

    if (blockedByMissingCoords) {
      return buildUnavailableResult(
        'COORDINATES_REQUIRED',
        'Please pin your delivery location on the map (or select a saved address with coordinates) to verify radius coverage and calculate distance-based delivery fees.',
        { requiresCoordinatesHint: true, distanceKm: directDistanceKm }
      );
    }

    return buildUnavailableResult(
      'DELIVERY_OUTSIDE_COVERAGE',
      `Your delivery address is outside ${business.name}'s active delivery coverage zones.${pickupAvailable ? ' You may switch to In-Store Pickup.' : ''}`,
      { distanceKm: directDistanceKm }
    );
  }

  // Deterministic precedence sort:
  // 1) Explicit zone priority DESC (defaults: pincode=300, locality=200, radius=100)
  // 2) Zone specificity rank DESC (pincode > locality > radius)
  // 3) For concentric radius zones, smallest radiusKm ASC
  // 4) Lowest final delivery fee ASC
  // 5) Zone ID ASC
  matches.sort((a, b) => {
    if (a.zone.priority !== b.zone.priority) {
      return b.zone.priority - a.zone.priority;
    }
    const specDiff = ZONE_SPECIFICITY_RANK[b.zone.zoneType] - ZONE_SPECIFICITY_RANK[a.zone.zoneType];
    if (specDiff !== 0) return specDiff;

    if (a.zone.zoneType === 'radius' && b.zone.zoneType === 'radius') {
      const rA = Number(a.zone.radiusKm || Number.MAX_SAFE_INTEGER);
      const rB = Number(b.zone.radiusKm || Number.MAX_SAFE_INTEGER);
      if (rA !== rB) return rA - rB;
    }

    if (a.pricing.finalFee !== b.pricing.finalFee) {
      return a.pricing.finalFee - b.pricing.finalFee;
    }
    return String(a.zone._id).localeCompare(String(b.zone._id));
  });

  const best = matches[0];
  const z = best.zone;
  const p = best.pricing;
  const zoneEstimate = buildDeliveryEstimateSummary(
    z.estimatedTimeMin,
    z.estimatedTimeMax,
    isStoreOpenNow,
    nextOperatingWindow
  );
  const meetsMinOrder = subtotal >= p.effectiveMinOrder;
  const shortfall = meetsMinOrder ? 0 : roundMoney(p.effectiveMinOrder - subtotal);
  const threshold =
    z.freeDeliveryThreshold !== null && z.freeDeliveryThreshold !== undefined
      ? roundMoney(Number(z.freeDeliveryThreshold))
      : null;
  const amountToFree =
    threshold !== null && !p.freeDeliveryApplied && subtotal < threshold
      ? roundMoney(threshold - subtotal)
      : null;

  const snapshot: IOrderDeliverySnapshot = {
    fulfillmentMethod: 'delivery',
    pricingMode: p.pricingMode,
    zoneId: String(z._id),
    zoneName: z.name,
    zoneType: z.zoneType,
    matchedBy: best.matchedBy,
    baseDeliveryFee: p.baseFee,
    additionalFee: p.additionalFee,
    finalDeliveryFee: p.finalFee,
    freeDeliveryApplied: p.freeDeliveryApplied,
    freeDeliveryThreshold: threshold,
    minOrderAmount: p.effectiveMinOrder,
    distanceKm: best.distanceKm,
    estimatedTimeMin: zoneEstimate.estimatedTimeMin,
    estimatedTimeMax: zoneEstimate.estimatedTimeMax,
    estimatedDeliveryTime: zoneEstimate.estimatedDeliveryTime,
    estimateAvailable: zoneEstimate.estimateAvailable,
    estimateStatus: zoneEstimate.estimateStatus,
    estimateDisplay: zoneEstimate.estimateDisplay,
    estimateDisclaimer: zoneEstimate.estimateDisclaimer,
    isStoreOpenNow,
    nextOperatingWindow,
    ruleDescription: p.ruleDescription,
    capturedAt: now,
  };

  return {
    deliverable: true,
    deliveryType: 'delivery',
    businessId: String(business._id),
    businessName: business.name,
    pickupAvailable,
    deliveryAvailable,
    isStoreOpenNow,
    enforceZones,
    reasonCode: 'ZONE_MATCHED',
    message: p.ruleDescription,
    requiresCoordinatesHint: false,
    matchedZone: {
      _id: String(z._id),
      name: z.name,
      zoneType: z.zoneType,
      pricingType: z.pricingType,
      priority: z.priority,
      estimatedDeliveryTime: zoneEstimate.estimatedDeliveryTime,
      estimateAvailable: zoneEstimate.estimateAvailable,
      estimateStatus: zoneEstimate.estimateStatus,
      estimateDisplay: zoneEstimate.estimateDisplay,
      minOrderAmount: p.effectiveMinOrder,
      freeDeliveryThreshold: threshold,
    },
    matchedBy: best.matchedBy,
    distanceKm: best.distanceKm,
    pricingMode: p.pricingMode,
    baseDeliveryFee: p.baseFee,
    additionalFee: p.additionalFee,
    finalDeliveryFee: p.finalFee,
    freeDeliveryApplied: p.freeDeliveryApplied,
    freeDeliveryThreshold: threshold,
    amountToFreeDelivery: amountToFree,
    effectiveMinOrder: p.effectiveMinOrder,
    meetsMinOrder,
    shortfallForMinOrder: shortfall,
    estimatedTimeMin: zoneEstimate.estimatedTimeMin,
    estimatedTimeMax: zoneEstimate.estimatedTimeMax,
    estimatedDeliveryTime: zoneEstimate.estimatedDeliveryTime,
    estimateAvailable: zoneEstimate.estimateAvailable,
    estimateStatus: zoneEstimate.estimateStatus,
    estimateDisplay: zoneEstimate.estimateDisplay,
    estimateDisclaimer: zoneEstimate.estimateDisclaimer,
    nextOperatingWindow,
    ruleDescription: p.ruleDescription,
    snapshot,
  };
}
