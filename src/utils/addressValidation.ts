import { UserAddress } from '../types/index.js';

export const SUPPORTED_COUNTRIES = [
  'India',
  'United States',
  'United Kingdom',
  'Canada',
  'United Arab Emirates',
  'Singapore',
  'Australia',
];

export function emptyAddressForm(defaultName = '', defaultPhone = ''): UserAddress {
  return {
    fullName: defaultName,
    phone: defaultPhone,
    houseNumber: '',
    street: '',
    area: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'India',
    landmark: '',
    addressType: 'Home',
    label: 'Home',
    latitude: null,
    longitude: null,
    isDefault: false,
  };
}

export function validateClientAddress(form: UserAddress): string | null {
  if (form.fullName.trim().length < 2) {
    return 'Full name is required (at least 2 characters).';
  }

  const cleanPhone = form.phone.trim();
  const digitsOnly = cleanPhone.replace(/\D/g, '');
  if (
    !/^[+]?[0-9\s\-().]{10,20}$/.test(cleanPhone) ||
    digitsOnly.length < 10 ||
    digitsOnly.length > 15 ||
    /^0+$/.test(digitsOnly)
  ) {
    return 'Please enter a valid mobile number (10 to 15 digits).';
  }

  if (!form.houseNumber.trim()) {
    return 'House, flat, or building number is required.';
  }
  if (form.street.trim().length < 2) {
    return 'Street or road name is required (at least 2 characters).';
  }
  if ((form.area || '').trim().length < 2) {
    return 'Area or locality is required (at least 2 characters).';
  }
  if (form.city.trim().length < 2) {
    return 'City is required.';
  }
  if (form.state.trim().length < 2) {
    return 'State or province is required.';
  }
  if (form.country.trim().length < 2) {
    return 'Country is required.';
  }

  const isIndia = ['india', 'in', 'bharat'].includes(form.country.trim().toLowerCase());
  const cleanPostal = isIndia ? form.postalCode.replace(/\s+/g, '') : form.postalCode.trim();
  if (isIndia) {
    if (!/^[1-9][0-9]{5}$/.test(cleanPostal)) {
      return 'Please enter a valid 6-digit Indian PIN code (e.g. 560001).';
    }
  } else if (!/^[A-Za-z0-9][A-Za-z0-9\s-]{1,10}[A-Za-z0-9]$/.test(cleanPostal)) {
    return 'Please enter a valid postal code (3 to 12 letters or digits).';
  }

  const hasLat = form.latitude !== null && form.latitude !== undefined && String(form.latitude) !== '';
  const hasLng = form.longitude !== null && form.longitude !== undefined && String(form.longitude) !== '';
  if (hasLat !== hasLng) {
    return 'Provide both latitude and longitude together, or leave both blank.';
  }
  if (hasLat && hasLng) {
    const lat = Number(form.latitude);
    const lng = Number(form.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return 'Latitude must be between -90 and 90 and longitude between -180 and 180.';
    }
  }

  return null;
}

export function formatAddressLines(addr: {
  houseNumber?: string;
  street?: string;
  area?: string;
  landmark?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}): {
  primaryLine: string;
  secondaryLine: string;
  regionLine: string;
} {
  const house = (addr.houseNumber || '').trim();
  const street = (addr.street || '').trim();
  const primaryParts: string[] = [];
  if (house && (!street || !street.toLowerCase().startsWith(house.toLowerCase()))) {
    primaryParts.push(house);
  }
  if (street) {
    primaryParts.push(street);
  }
  const primaryLine = primaryParts.join(', ');

  const areaPart = (addr.area || '').trim();
  const landmarkPart = (addr.landmark || '').trim();
  const secondaryParts: string[] = [];
  if (areaPart) secondaryParts.push(areaPart);
  if (landmarkPart) secondaryParts.push(`Near ${landmarkPart}`);
  const secondaryLine = secondaryParts.join(' · ');

  const cityState = [addr.city, addr.state].map(s => (s || '').trim()).filter(Boolean).join(', ');
  const pin = (addr.postalCode || '').trim();
  const country = (addr.country || '').trim();
  const regionLine = [
    cityState && pin ? `${cityState} - ${pin}` : cityState || pin,
    country && country.toLowerCase() !== 'india' ? country : country,
  ]
    .filter(Boolean)
    .join(', ');

  return { primaryLine, secondaryLine, regionLine };
}
