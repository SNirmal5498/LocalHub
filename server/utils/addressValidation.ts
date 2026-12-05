export const ADDRESS_TYPES = ['Home', 'Work', 'Other'] as const;
export type AddressType = (typeof ADDRESS_TYPES)[number];

export interface ValidatedUserAddress {
  _id?: string;
  fullName: string;
  phone: string;
  houseNumber: string;
  street: string;
  area: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  landmark: string;
  addressType: AddressType;
  label: string;
  latitude?: number | null;
  longitude?: number | null;
  isDefault: boolean;
}

const PHONE_FORMAT_REGEX = /^[+]?[0-9\s\-().]{10,20}$/;
const INDIA_PIN_REGEX = /^[1-9][0-9]{5}$/;
const GENERAL_POSTAL_REGEX = /^[A-Za-z0-9][A-Za-z0-9\s-]{1,10}[A-Za-z0-9]$/;

export function isIndiaCountry(country: string): boolean {
  const normalized = country.trim().toLowerCase();
  return normalized === 'india' || normalized === 'in' || normalized === 'bharat';
}

export function normalizePhoneDigitsCount(phone: string): number {
  return phone.replace(/\D/g, '').length;
}

export function validateAndNormalizeAddress(
  raw: unknown,
  options: { preserveId?: string; defaultIsDefault?: boolean } = {}
): { valid: true; address: ValidatedUserAddress } | { valid: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, message: 'Address payload must be a valid object.' };
  }

  const input = raw as Record<string, unknown>;

  const fullName = typeof input.fullName === 'string' ? input.fullName.replace(/\s+/g, ' ').trim() : '';
  if (fullName.length < 2 || fullName.length > 100) {
    return { valid: false, message: 'Full name must be between 2 and 100 characters.' };
  }

  const phone = typeof input.phone === 'string' ? input.phone.trim() : '';
  const phoneDigitsOnly = phone.replace(/\D/g, '');
  const digitsCount = phoneDigitsOnly.length;
  if (
    !phone ||
    !PHONE_FORMAT_REGEX.test(phone) ||
    digitsCount < 10 ||
    digitsCount > 15 ||
    /^0+$/.test(phoneDigitsOnly)
  ) {
    return { valid: false, message: 'Please enter a valid contact phone number (10 to 15 digits).' };
  }

  const houseNumber = typeof input.houseNumber === 'string' ? input.houseNumber.replace(/\s+/g, ' ').trim() : '';
  if (houseNumber.length < 1 || houseNumber.length > 60) {
    return { valid: false, message: 'House or door number is required (1 to 60 characters).' };
  }

  const street = typeof input.street === 'string' ? input.street.replace(/\s+/g, ' ').trim() : '';
  if (street.length < 2 || street.length > 160) {
    return { valid: false, message: 'Street or road is required (2 to 160 characters).' };
  }

  let area = '';
  if (input.area !== undefined && input.area !== null) {
    if (typeof input.area !== 'string') {
      return { valid: false, message: 'Area / locality must be plain text.' };
    }
    area = input.area.replace(/\s+/g, ' ').trim();
    if (area.length > 120) {
      return { valid: false, message: 'Area / locality cannot exceed 120 characters.' };
    }
    if (area.length > 0 && area.length < 2) {
      return { valid: false, message: 'Area / locality must be at least 2 characters.' };
    }
  }

  const city = typeof input.city === 'string' ? input.city.trim() : '';
  if (city.length < 2 || city.length > 80) {
    return { valid: false, message: 'City is required (2 to 80 characters).' };
  }

  const state = typeof input.state === 'string' ? input.state.trim() : '';
  if (state.length < 2 || state.length > 80) {
    return { valid: false, message: 'State or province is required (2 to 80 characters).' };
  }

  const rawCountry = input.country === undefined ? 'India' : input.country;
  const country = typeof rawCountry === 'string' ? rawCountry.trim() : '';
  if (country.length < 2 || country.length > 80) {
    return { valid: false, message: 'Country is required (2 to 80 characters).' };
  }

  const rawPostal = typeof input.postalCode === 'string' ? input.postalCode.trim() : '';
  const postalCode = isIndiaCountry(country) ? rawPostal.replace(/\s+/g, '') : rawPostal;

  if (isIndiaCountry(country)) {
    if (!INDIA_PIN_REGEX.test(postalCode)) {
      return {
        valid: false,
        message: 'Please enter a valid 6-digit Indian PIN code (e.g. 560001).',
      };
    }
  } else if (!GENERAL_POSTAL_REGEX.test(postalCode)) {
    return {
      valid: false,
      message: 'Please enter a valid postal code (3 to 12 letters or digits).',
    };
  }

  let landmark = '';
  if (input.landmark !== undefined && input.landmark !== null) {
    if (typeof input.landmark !== 'string') {
      return { valid: false, message: 'Landmark must be plain text.' };
    }
    landmark = input.landmark.trim();
    if (landmark.length > 120) {
      return { valid: false, message: 'Landmark cannot exceed 120 characters.' };
    }
  }

  const rawType = input.addressType === undefined || input.addressType === '' ? 'Home' : input.addressType;
  if (typeof rawType !== 'string' || !ADDRESS_TYPES.includes(rawType as AddressType)) {
    return { valid: false, message: 'Address type must be Home, Work, or Other.' };
  }
  const addressType = rawType as AddressType;

  const customLabel = typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 40) : addressType;

  let latitude: number | null = null;
  let longitude: number | null = null;
  const hasLatInput = input.latitude !== undefined && input.latitude !== null && input.latitude !== '';
  const hasLngInput = input.longitude !== undefined && input.longitude !== null && input.longitude !== '';

  if (hasLatInput || hasLngInput) {
    if (!hasLatInput || !hasLngInput) {
      return { valid: false, message: 'Both latitude and longitude must be provided together.' };
    }
    const parsedLat = Number(input.latitude);
    const parsedLng = Number(input.longitude);
    if (
      !Number.isFinite(parsedLat) ||
      !Number.isFinite(parsedLng) ||
      parsedLat < -90 ||
      parsedLat > 90 ||
      parsedLng < -180 ||
      parsedLng > 180
    ) {
      return { valid: false, message: 'Address coordinates must be valid latitude/longitude numbers.' };
    }
    latitude = Number(parsedLat.toFixed(6));
    longitude = Number(parsedLng.toFixed(6));
  }

  const id =
    options.preserveId ||
    (typeof input._id === 'string' && input._id.trim() ? input._id.trim() : undefined);

  return {
    valid: true,
    address: {
      ...(id ? { _id: id } : {}),
      fullName,
      phone,
      houseNumber,
      street,
      area,
      city,
      state,
      postalCode,
      country,
      landmark,
      addressType,
      label: customLabel,
      latitude,
      longitude,
      isDefault:
        input.isDefault !== undefined ? Boolean(input.isDefault) : Boolean(options.defaultIsDefault),
    },
  };
}

export function buildAddressDuplicateKey(addr: {
  addressType?: string;
  fullName?: string;
  phone?: string;
  houseNumber?: string;
  street?: string;
  area?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}): string {
  const norm = (val: unknown) => String(val || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const normPostal = (val: unknown) => String(val || '').replace(/\s+/g, '').trim().toLowerCase();
  const normPhone = (val: unknown) => String(val || '').replace(/\D/g, '');
  return [
    norm(addr.addressType || 'Home'),
    norm(addr.fullName),
    normPhone(addr.phone),
    norm(addr.houseNumber),
    norm(addr.street),
    norm(addr.area),
    norm(addr.city),
    norm(addr.state),
    normPostal(addr.postalCode),
    norm(addr.country || 'India'),
  ].join('|');
}

export function enforceSingleDefaultAddress<T extends { isDefault?: boolean }>(addresses: T[]): T[] {
  if (addresses.length === 0) return addresses;
  let foundDefault = false;
  const normalized = addresses.map(addr => {
    if (addr.isDefault && !foundDefault) {
      foundDefault = true;
      return { ...addr, isDefault: true };
    }
    return { ...addr, isDefault: false };
  });
  if (!foundDefault) {
    normalized[0] = { ...normalized[0], isDefault: true };
  }
  return normalized;
}
