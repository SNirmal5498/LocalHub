import { OpeningHours } from '../types/index.js';

const WEEK_DAYS: Array<keyof OpeningHours> = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

const JS_DAY_TO_KEY: Array<keyof OpeningHours> = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

export function formatPickupLocationAddress(
  source?: {
    address?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
  } | null
): string {
  if (!source) return '';
  return [source.address, source.city, source.state, source.postalCode, source.country]
    .filter(v => typeof v === 'string' && v.trim())
    .map(v => v!.trim())
    .join(', ');
}

export function getTodayOpeningHoursLabel(openingHours?: OpeningHours | null): {
  dayKey: keyof OpeningHours;
  dayLabel: string;
  scheduleLabel: string;
  isClosedToday: boolean;
} {
  const dayKey = JS_DAY_TO_KEY[new Date().getDay()] || 'monday';
  const dayLabel = dayKey.charAt(0).toUpperCase() + dayKey.slice(1);
  const entry = openingHours?.[dayKey];
  if (!entry) {
    return {
      dayKey,
      dayLabel,
      scheduleLabel: 'Standard store hours',
      isClosedToday: false,
    };
  }
  if (entry.isClosed) {
    return {
      dayKey,
      dayLabel,
      scheduleLabel: 'Closed today',
      isClosedToday: true,
    };
  }
  return {
    dayKey,
    dayLabel,
    scheduleLabel: `${entry.open} – ${entry.close}`,
    isClosedToday: false,
  };
}

export function formatWeeklyOpeningHours(
  openingHours?: OpeningHours | null
): Array<{ day: keyof OpeningHours; label: string; schedule: string; isClosed: boolean }> {
  if (!openingHours) return [];
  return WEEK_DAYS.map(day => {
    const entry = openingHours[day];
    const label = day.charAt(0).toUpperCase() + day.slice(1, 3);
    if (!entry) {
      return { day, label, schedule: 'N/A', isClosed: false };
    }
    return {
      day,
      label,
      schedule: entry.isClosed ? 'Closed' : `${entry.open} – ${entry.close}`,
      isClosed: Boolean(entry.isClosed),
    };
  });
}

export function getVerifiedPickupInstructions(
  source?: {
    pickupInstructions?: string;
    policies?: { deliveryInfo?: string };
  } | null
): string {
  if (typeof source?.pickupInstructions === 'string' && source.pickupInstructions.trim()) {
    return source.pickupInstructions.trim();
  }
  if (typeof source?.policies?.deliveryInfo === 'string' && source.policies.deliveryInfo.trim()) {
    return source.policies.deliveryInfo.trim();
  }
  return '';
}

export function getVerifiedDeliveryInstructions(
  source?: {
    deliveryInstructions?: string;
    policies?: { deliveryInfo?: string };
  } | null
): string {
  if (typeof source?.deliveryInstructions === 'string' && source.deliveryInstructions.trim()) {
    return source.deliveryInstructions.trim();
  }
  if (typeof source?.policies?.deliveryInfo === 'string' && source.policies.deliveryInfo.trim()) {
    return source.policies.deliveryInfo.trim();
  }
  return '';
}
