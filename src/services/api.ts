const configuredApiBase =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env?.VITE_API_BASE_URL === 'string'
    ? import.meta.env.VITE_API_BASE_URL.trim().replace(/\/+$/, '')
    : '';

export const API_BASE = configuredApiBase || '/api';
const TOKEN_KEY = 'localhub_token';
const REFRESH_TOKEN_KEY = 'localhub_refresh_token';
const AUTH_EXPIRED_EVENT = 'localhub:auth-expired';
const TOKEN_REFRESHED_EVENT = 'localhub:token-refreshed';

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

export function setAuthTokens(token: string, refreshToken?: string | null) {
  localStorage.setItem(TOKEN_KEY, token);
  if (refreshToken) {
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  }
}

export function clearAuthTokens() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
}

function isTokenExpired(token: string, bufferSeconds = 10): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64);
    const payload = JSON.parse(json) as { exp?: number };
    if (typeof payload.exp !== 'number') return true;
    return payload.exp * 1000 <= Date.now() + bufferSeconds * 1000;
  } catch {
    return true;
  }
}

function notifyAuthExpired() {
  clearAuthTokens();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT));
  }
}

let inFlightRefresh: Promise<string | null> | null = null;

async function refreshAccessTokenOnce(): Promise<string | null> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  const currentRefreshToken = getRefreshToken();
  if (!currentRefreshToken || isTokenExpired(currentRefreshToken, 0)) {
    notifyAuthExpired();
    return null;
  }

  inFlightRefresh = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: currentRefreshToken }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success || !json?.data?.token) {
        notifyAuthExpired();
        return null;
      }

      setAuthTokens(json.data.token, json.data.refreshToken);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(TOKEN_REFRESHED_EVENT, {
            detail: { token: json.data.token, user: json.data.user },
          })
        );
      }
      return json.data.token as string;
    } catch {
      notifyAuthExpired();
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

const AUTH_FREE_ENDPOINTS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh',
  '/auth/logout',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

async function downloadAuthenticatedPdf(
  endpoint: string,
  fallbackFilename: string
): Promise<{ success: boolean; status?: number; code?: string; message?: string; filename?: string }> {
  let token = getToken();
  if (token && isTokenExpired(token)) {
    const refreshed = await refreshAccessTokenOnce();
    if (!refreshed) {
      return { success: false, status: 401, message: 'Session expired. Please sign in again.' };
    }
    token = refreshed;
  }

  const doFetch = (authToken: string | null) =>
    fetch(`${API_BASE}${endpoint}`, {
      method: 'GET',
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
    });

  let res = await doFetch(token);
  if (res.status === 401 && getRefreshToken()) {
    const refreshed = await refreshAccessTokenOnce();
    if (refreshed) {
      res = await doFetch(refreshed);
    }
  }

  if (!res.ok) {
    const errJson = await res.json().catch(() => null);
    return {
      success: false,
      status: res.status,
      code: errJson?.code,
      message: errJson?.message || 'Unable to generate or download PDF document.',
    };
  }

  const disposition = res.headers.get('content-disposition') || '';
  const nameMatch = disposition.match(/filename="?([^"]+)"?/i);
  const resolvedName = (nameMatch?.[1] || fallbackFilename).trim();

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = resolvedName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  return { success: true, filename: resolvedName };
}

export async function uploadMultipartAuthenticated<T = any>(
  endpoint: string,
  formData: FormData,
  onProgress?: (percent: number) => void
): Promise<{
  success: boolean;
  status?: number;
  code?: string;
  data?: T;
  message?: string;
  retryAfterSeconds?: number;
  errors?: Array<{ field: string; code?: string; message: string }>;
}> {
  let token = getToken();
  if (token && isTokenExpired(token)) {
    const refreshed = await refreshAccessTokenOnce();
    if (!refreshed) {
      return { success: false, status: 401, message: 'Session expired. Please sign in again.' };
    }
    token = refreshed;
  }

  const sendOnce = (authToken: string | null) =>
    new Promise<{ status: number; json: any }>((resolve, reject) => {
      if (typeof XMLHttpRequest === 'undefined') {
        fetch(`${API_BASE}${endpoint}`, {
          method: 'POST',
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
          body: formData,
        })
          .then(async r => ({ status: r.status, json: await r.json().catch(() => null) }))
          .then(resolve)
          .catch(reject);
        return;
      }

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}${endpoint}`);
      if (authToken) {
        xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
      }
      xhr.upload.onprogress = evt => {
        if (evt.lengthComputable && onProgress) {
          onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
        }
      };
      xhr.onload = () => {
        if (onProgress) onProgress(100);
        let json: any = null;
        try {
          json = JSON.parse(xhr.responseText || '{}');
        } catch {
          json = null;
        }
        resolve({ status: xhr.status, json });
      };
      xhr.onerror = () => reject(new Error('Network error while uploading file.'));
      xhr.onabort = () => reject(new Error('Upload cancelled.'));
      xhr.send(formData);
    });

  try {
    let result = await sendOnce(token);
    if (result.status === 401 && getRefreshToken()) {
      const refreshed = await refreshAccessTokenOnce();
      if (refreshed) {
        result = await sendOnce(refreshed);
      }
    }
    const ok = result.status >= 200 && result.status < 300 && result.json?.success !== false;
    return {
      success: ok,
      status: result.status,
      code: result.json?.code,
      data: result.json?.data,
      message: result.json?.message || (ok ? 'Upload completed.' : 'File upload failed.'),
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'Unable to upload file.',
    };
  }
}

export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<{
  success: boolean;
  status?: number;
  code?: string;
  data?: T;
  message?: string;
  retryAfterSeconds?: number;
  errors?: Array<{ field: string; code?: string; message: string }>;
  count?: number;
  total?: number;
  totalPages?: number;
  page?: number;
  limit?: number;
  sort?: string;
  facets?: any;
  providerCancellationStatus?: string;
  cancelled?: boolean;
  verified?: boolean;
  processing?: boolean;
  authorized?: boolean;
  reconciled?: boolean;
  alreadySettled?: boolean;
  outcome?: string;
  summary?: any;
  summaryCounts?: any;
  myReview?: any;
  aborted?: boolean;
  notModified?: boolean;
  etag?: string;
  unreadCount?: number;
  counts?: any;
  softDeleted?: boolean;
  archived?: boolean;
  preservedOrdersCount?: number;
  idempotentReplay?: boolean;
  updatedCart?: any;
  pagination?: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
}> {
  const isAuthBypass = AUTH_FREE_ENDPOINTS.has(endpoint);
  let token = getToken();

  // Avoid firing repeated API calls with an already-expired access token
  if (!isAuthBypass && token && isTokenExpired(token)) {
    const refreshed = await refreshAccessTokenOnce();
    if (!refreshed) {
      return {
        success: false,
        message: 'Session expired. Please sign in again.',
      };
    }
    token = refreshed;
  }

  const buildHeaders = (activeToken: string | null): Record<string, string> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>),
    };
    if (activeToken && !isAuthBypass) {
      headers['Authorization'] = `Bearer ${activeToken}`;
    }
    return headers;
  };

  try {
    let res = await fetch(`${API_BASE}${endpoint}`, {
      ...options,
      headers: buildHeaders(token),
    });

    // Single retry after refreshing on 401 (never recurses infinitely)
    if (res.status === 401 && !isAuthBypass && token) {
      const refreshed = await refreshAccessTokenOnce();
      if (refreshed) {
        res = await fetch(`${API_BASE}${endpoint}`, {
          ...options,
          headers: buildHeaders(refreshed),
        });
      } else {
        return {
          success: false,
          message: 'Session expired. Please sign in again.',
        };
      }
    }

    if (res.status === 401 && !isAuthBypass) {
      notifyAuthExpired();
    }

    const etagHeader = res.headers.get('etag') || undefined;
    if (res.status === 304) {
      return {
        success: true,
        status: 304,
        notModified: true,
        ...(etagHeader ? { etag: etagHeader } : {}),
      };
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const retryHeader = res.headers.get('retry-after');
      const parsedRetry =
        Number(data?.retryAfterSeconds) ||
        (retryHeader && /^\d+$/.test(retryHeader.trim()) ? Number(retryHeader.trim()) : 0);
      const fallbackMsg =
        res.status === 429
          ? parsedRetry > 0
            ? `Too many requests. Please wait about ${parsedRetry} second${parsedRetry === 1 ? '' : 's'} before trying again.`
            : 'Too many requests in a short window. Please wait a moment and try again.'
          : `Request failed with status ${res.status}`;
      const apiErr: any = new Error(data?.message || fallbackMsg);
      apiErr.status = res.status;
      if (data?.code) apiErr.code = data.code;
      if (data?.data !== undefined) apiErr.data = data.data;
      if (parsedRetry > 0) apiErr.retryAfterSeconds = parsedRetry;
      if (Array.isArray(data?.errors)) apiErr.errors = data.errors;
      throw apiErr;
    }
    return etagHeader ? { ...data, etag: etagHeader } : data;
  } catch (error: any) {
    if (error?.name === 'AbortError') {
      return {
        success: false,
        aborted: true,
        message: 'Request cancelled',
      };
    }
    return {
      success: false,
      ...(error?.status !== undefined ? { status: error.status } : {}),
      ...(error?.code ? { code: error.code } : {}),
      ...(error?.data !== undefined ? { data: error.data } : {}),
      ...(error?.retryAfterSeconds !== undefined
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
      ...(error?.errors ? { errors: error.errors } : {}),
      message: error.message || 'Network request failed',
    };
  }
}

export const api = {
  // Auth
  register: (body: any) => apiRequest('/auth/register', { method: 'POST', body: JSON.stringify(body) }),
  login: (body: any) => apiRequest('/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  refresh: (refreshToken: string) =>
    apiRequest('/auth/refresh', { method: 'POST', body: JSON.stringify({ refreshToken }) }),
  logout: (refreshToken: string | null) =>
    apiRequest('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) }),
  forgotPassword: (email: string) =>
    apiRequest('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (body: { token: string; password: string; confirmPassword?: string }) =>
    apiRequest('/auth/reset-password', { method: 'POST', body: JSON.stringify(body) }),
  getMe: () => apiRequest('/auth/me'),
  acceptPolicies: (body: {
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
    termsVersion?: string;
    privacyVersion?: string;
  }) => apiRequest('/auth/accept-policies', { method: 'POST', body: JSON.stringify(body) }),
  getProfile: () => apiRequest('/auth/profile'),
  updateProfile: (body: any) => apiRequest('/auth/profile', { method: 'PUT', body: JSON.stringify(body) }),
  getAddresses: () => apiRequest('/auth/addresses'),
  addAddress: (body: any) => apiRequest('/auth/addresses', { method: 'POST', body: JSON.stringify(body) }),
  updateAddress: (addressId: string, body: any) =>
    apiRequest(`/auth/addresses/${encodeURIComponent(addressId)}`, { method: 'PUT', body: JSON.stringify(body) }),
  setDefaultAddress: (addressId: string) =>
    apiRequest(`/auth/addresses/${encodeURIComponent(addressId)}/default`, { method: 'PATCH' }),
  deleteAddress: (addressId: string) =>
    apiRequest(`/auth/addresses/${encodeURIComponent(addressId)}`, { method: 'DELETE' }),

  // Businesses
  getBusinesses: (params?: Record<string, any>) => {
    const query = new URLSearchParams();
    if (params) {
      Object.entries(params).forEach(([key, val]) => {
        if (val !== undefined && val !== null && val !== '') {
          query.append(key, String(val));
        }
      });
    }
    const qs = query.toString() ? `?${query.toString()}` : '';
    return apiRequest(`/businesses${qs}`);
  },
  getBusinessById: (id: string) => apiRequest(`/businesses/${encodeURIComponent(id)}`),
  getBusinessBySlug: (slug: string) => apiRequest(`/businesses/slug/${encodeURIComponent(slug)}`),
  getStorefrontProducts: (
    slug: string,
    params?: {
      q?: string;
      category?: string;
      minPrice?: string | number;
      maxPrice?: string | number;
      inStock?: string | boolean;
      onSale?: string | boolean;
      sort?: string;
      limit?: number;
      page?: number;
    },
    signal?: AbortSignal
  ) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.category) query.set('category', params.category);
    if (params?.minPrice !== undefined && params.minPrice !== '') query.set('minPrice', String(params.minPrice));
    if (params?.maxPrice !== undefined && params.maxPrice !== '') query.set('maxPrice', String(params.maxPrice));
    if (params?.inStock !== undefined) query.set('inStock', String(params.inStock));
    if (params?.onSale) query.set('onSale', 'true');
    if (params?.sort) query.set('sort', params.sort);
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.page !== undefined) query.set('page', String(params.page));
    const qs = query.toString();
    return apiRequest(
      `/businesses/slug/${encodeURIComponent(slug)}/products${qs ? `?${qs}` : ''}`,
      signal ? { signal } : {}
    );
  },
  getMyBusinesses: () => apiRequest('/businesses/owner/my-businesses'),
  getMyBusiness: (businessId?: string) =>
    apiRequest(
      businessId
        ? `/businesses/owner/my-business?businessId=${encodeURIComponent(businessId)}`
        : '/businesses/owner/my-business'
    ),
  getMyApplications: () => apiRequest('/businesses/applications/my'),
  getApplicationById: (id: string) =>
    apiRequest(`/businesses/applications/${encodeURIComponent(id)}`),
  updateApplication: (id: string, body: any) =>
    apiRequest(`/businesses/applications/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  getBusinessDocument: (businessId: string, docId: string) =>
    apiRequest(`/businesses/${encodeURIComponent(businessId)}/documents/${encodeURIComponent(docId)}`),
  createBusiness: (body: any) => apiRequest('/businesses', { method: 'POST', body: JSON.stringify(body) }),
  updateBusiness: (id: string, body: any) => apiRequest(`/businesses/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteBusiness: (id: string) => apiRequest(`/businesses/${id}`, { method: 'DELETE' }),
  getDeliveryPersonnel: (businessId: string) =>
    apiRequest(`/businesses/${encodeURIComponent(businessId)}/delivery-personnel`),
  createDeliveryPerson: (
    businessId: string,
    body: { name: string; email: string; phone: string; password: string }
  ) =>
    apiRequest(`/businesses/${encodeURIComponent(businessId)}/delivery-personnel`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateDeliveryPerson: (
    businessId: string,
    staffId: string,
    body: { name?: string; phone?: string; status?: 'active' | 'disabled' }
  ) =>
    apiRequest(
      `/businesses/${encodeURIComponent(businessId)}/delivery-personnel/${encodeURIComponent(staffId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      }
    ),
  geocodeLocation: (params: { address?: string; city?: string; state?: string; postalCode?: string; country?: string }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.append(k, v);
    });
    return apiRequest(`/businesses/geocode?${qs.toString()}`);
  },

  // Products
  getMarketplaceProducts: (
    params?: {
      q?: string;
      category?: string;
      business?: string;
      minPrice?: string | number;
      maxPrice?: string | number;
      minRating?: string | number;
      inStock?: string | boolean;
      onSale?: string | boolean;
      sort?: string;
      limit?: number;
      page?: number;
      includeFacets?: boolean;
    },
    signal?: AbortSignal
  ) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.category) query.set('category', params.category);
    if (params?.business) query.set('business', params.business);
    if (params?.minPrice !== undefined && params.minPrice !== '') query.set('minPrice', String(params.minPrice));
    if (params?.maxPrice !== undefined && params.maxPrice !== '') query.set('maxPrice', String(params.maxPrice));
    if (params?.minRating !== undefined && params.minRating !== '') query.set('minRating', String(params.minRating));
    if (params?.inStock !== undefined) query.set('inStock', String(params.inStock));
    if (params?.onSale) query.set('onSale', 'true');
    if (params?.sort) query.set('sort', params.sort);
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.includeFacets) query.set('includeFacets', 'true');
    const qs = query.toString();
    return apiRequest(`/products${qs ? `?${qs}` : ''}`, signal ? { signal } : {});
  },
  getProductSuggestions: (q: string, signal?: AbortSignal) =>
    apiRequest(`/products/suggestions?q=${encodeURIComponent(q)}`, signal ? { signal } : {}),
  getProductsByBusiness: (businessId: string) => apiRequest(`/products/business/${businessId}`),
  getMerchantProducts: (
    businessId: string,
    params?: {
      q?: string;
      category?: string;
      status?: string;
      sort?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const query = new URLSearchParams();
    if (businessId) query.set('businessId', businessId);
    if (params?.q) query.set('q', params.q);
    if (params?.category && params.category !== 'all') query.set('category', params.category);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.sort) query.set('sort', params.sort);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    return apiRequest(`/products/merchant?${query.toString()}`);
  },
  getProductById: (id: string) => apiRequest(`/products/${id}`),
  createProduct: (body: any) => apiRequest('/products', { method: 'POST', body: JSON.stringify(body) }),
  updateProduct: (id: string, body: any) => apiRequest(`/products/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  updateProductStatus: (id: string, payload: { isAvailable?: boolean; restore?: boolean }) =>
    apiRequest(`/products/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteProduct: (id: string, permanent?: boolean) =>
    apiRequest(`/products/${encodeURIComponent(id)}${permanent ? '?permanent=true' : ''}`, {
      method: 'DELETE',
    }),
  addProductVariant: (productId: string, body: any) =>
    apiRequest(`/products/${productId}/variants`, { method: 'POST', body: JSON.stringify(body) }),
  generateProductVariants: (
    productId: string,
    body: {
      attributes: Array<{ name: string; values: string[] }>;
      defaultPrice: number;
      defaultDiscountPrice?: number | null;
      defaultStock?: number;
      skuPrefix?: string;
      isActive?: boolean;
      skipExisting?: boolean;
    }
  ) =>
    apiRequest(`/products/${productId}/variants/generate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateProductVariant: (productId: string, variantId: string, body: any) =>
    apiRequest(`/products/${productId}/variants/${variantId}`, { method: 'PUT', body: JSON.stringify(body) }),
  toggleProductVariant: (productId: string, variantId: string, isActive?: boolean) =>
    apiRequest(`/products/${productId}/variants/${variantId}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify(isActive === undefined ? {} : { isActive }),
    }),
  deleteProductVariant: (productId: string, variantId: string) =>
    apiRequest(`/products/${productId}/variants/${variantId}`, { method: 'DELETE' }),

  // Inventory Management
  getMerchantInventory: (
    businessId: string,
    params?: {
      q?: string;
      filter?: string;
      category?: string;
      sort?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const query = new URLSearchParams();
    query.set('businessId', businessId);
    if (params?.q) query.set('q', params.q);
    if (params?.filter && params.filter !== 'all') query.set('filter', params.filter);
    if (params?.category && params.category !== 'all') query.set('category', params.category);
    if (params?.sort) query.set('sort', params.sort);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    return apiRequest(`/inventory?${query.toString()}`);
  },
  getInventoryAlerts: (businessId: string) =>
    apiRequest(`/inventory/alerts?businessId=${encodeURIComponent(businessId)}`),
  getInventoryHistory: (
    businessId: string,
    params?: {
      productId?: string;
      variantId?: string;
      movementType?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const query = new URLSearchParams();
    query.set('businessId', businessId);
    if (params?.productId) query.set('productId', params.productId);
    if (params?.variantId) query.set('variantId', params.variantId);
    if (params?.movementType && params.movementType !== 'all') {
      query.set('movementType', params.movementType);
    }
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    return apiRequest(`/inventory/history?${query.toString()}`);
  },
  adjustInventoryStock: (
    productId: string,
    body: {
      action: 'add' | 'reduce' | 'set';
      quantity: number;
      variantId?: string | null;
      expectedStock?: number;
      reason?: string;
    }
  ) =>
    apiRequest(`/inventory/${encodeURIComponent(productId)}/adjust`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  updateInventoryThreshold: (
    productId: string,
    body: {
      lowStockThreshold?: number;
      trackInventory?: boolean;
    }
  ) =>
    apiRequest(`/inventory/${encodeURIComponent(productId)}/threshold`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  // Services
  getServicesByBusiness: (businessId: string) => apiRequest(`/services/business/${businessId}`),
  createService: (body: any) => apiRequest('/services', { method: 'POST', body: JSON.stringify(body) }),
  updateService: (id: string, body: any) => apiRequest(`/services/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteService: (id: string) => apiRequest(`/services/${id}`, { method: 'DELETE' }),

  // Offers
  getActiveOffers: (params?: { limit?: number; businessId?: string }) => {
    const query = new URLSearchParams();
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.businessId) query.set('businessId', params.businessId);
    const qs = query.toString();
    return apiRequest(`/offers${qs ? `?${qs}` : ''}`);
  },
  getOffersByProduct: (productId: string) =>
    apiRequest(`/offers/product/${encodeURIComponent(productId)}`),
  getOffersByBusiness: (businessId: string, params?: { status?: string; q?: string }) => {
    const query = new URLSearchParams();
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.q) query.set('q', params.q);
    const qs = query.toString();
    return apiRequest(`/offers/business/${businessId}${qs ? `?${qs}` : ''}`);
  },
  getDeliveryCoverageByBusiness: (businessId: string) =>
    apiRequest(`/delivery-zones/business/${encodeURIComponent(businessId)}`),
  checkDeliveryAvailability: (body: {
    businessId: string;
    deliveryType?: 'delivery' | 'pickup';
    addressId?: string;
    address?: {
      houseNumber?: string;
      street?: string;
      area?: string;
      landmark?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      country?: string;
      latitude?: number | null;
      longitude?: number | null;
    };
    subtotal?: number;
    items?: Array<{ productId: string; variantId?: string | null; quantity: number }>;
    couponCode?: string | null;
  }) =>
    apiRequest('/delivery-zones/check', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getDeliveryEstimate: (body: {
    businessId: string;
    deliveryType?: 'delivery' | 'pickup';
    addressId?: string;
    address?: {
      houseNumber?: string;
      street?: string;
      area?: string;
      landmark?: string;
      city?: string;
      state?: string;
      postalCode?: string;
      country?: string;
      latitude?: number | null;
      longitude?: number | null;
    };
    subtotal?: number;
    items?: Array<{ productId: string; variantId?: string | null; quantity: number }>;
    couponCode?: string | null;
  }) =>
    apiRequest('/delivery-zones/estimate', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getMerchantDeliveryZones: (businessId: string) =>
    apiRequest(`/delivery-zones/merchant/${encodeURIComponent(businessId)}`),
  createDeliveryZone: (body: any) =>
    apiRequest('/delivery-zones', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateDeliveryZone: (zoneId: string, body: any) =>
    apiRequest(`/delivery-zones/${encodeURIComponent(zoneId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  toggleDeliveryZone: (zoneId: string, isActive?: boolean) =>
    apiRequest(`/delivery-zones/${encodeURIComponent(zoneId)}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify(isActive !== undefined ? { isActive } : {}),
    }),
  deleteDeliveryZone: (zoneId: string) =>
    apiRequest(`/delivery-zones/${encodeURIComponent(zoneId)}`, {
      method: 'DELETE',
    }),
  getDeliveryZoneOrders: (zoneId: string, limit = 20) =>
    apiRequest(`/delivery-zones/${encodeURIComponent(zoneId)}/orders?limit=${limit}`),
  getMerchantOffers: (params?: { businessId?: string; status?: string; q?: string }) => {
    const query = new URLSearchParams();
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.q) query.set('q', params.q);
    const qs = query.toString();
    return apiRequest(`/offers/merchant${qs ? `?${qs}` : ''}`);
  },
  getAvailableCouponsAndCampaigns: (params?: {
    businessId?: string;
    ownership?: string;
    q?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.ownership) query.set('ownership', params.ownership);
    if (params?.q) query.set('q', params.q);
    const qs = query.toString();
    return apiRequest(`/offers/available${qs ? `?${qs}` : ''}`);
  },
  getMyCouponRedemptions: (params?: { page?: number; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/offers/my-redemptions${qs ? `?${qs}` : ''}`);
  },
  getMerchantApplicableCampaigns: (businessId: string) =>
    apiRequest(`/offers/merchant/campaigns?businessId=${encodeURIComponent(businessId)}`),
  generateOfferCode: (body?: {
    prefix?: string;
    businessId?: string;
    ownershipType?: string;
  }) =>
    apiRequest('/offers/generate-code', {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  getOfferRedemptions: (offerId: string) =>
    apiRequest(`/offers/${encodeURIComponent(offerId)}/redemptions`),
  createOffer: (body: any) => apiRequest('/offers', { method: 'POST', body: JSON.stringify(body) }),
  updateOffer: (id: string, body: any) => apiRequest(`/offers/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  updateOfferStatus: (id: string, isActive: boolean) =>
    apiRequest(`/offers/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    }),
  deleteOffer: (id: string) => apiRequest(`/offers/${id}`, { method: 'DELETE' }),
  validateCoupon: (
    businessId: string,
    couponCode: string,
    subtotal: number,
    items?: Array<{ productId: string; variantId?: string | null; quantity: number }>
  ) =>
    apiRequest('/offers/validate', {
      method: 'POST',
      body: JSON.stringify({ businessId, couponCode, subtotal, ...(items ? { items } : {}) }),
    }),

  // Customer Loyalty & Referrals
  validateReferralCode: (params: { code: string; email?: string; phone?: string }) => {
    const query = new URLSearchParams();
    query.set('code', params.code);
    if (params.email) query.set('email', params.email);
    if (params.phone) query.set('phone', params.phone);
    return apiRequest(`/loyalty/referral/validate?${query.toString()}`);
  },
  getLoyaltySummary: () => apiRequest('/loyalty/summary'),
  estimateOrderLoyaltyPoints: (amount: number) =>
    apiRequest(`/loyalty/estimate-order?amount=${encodeURIComponent(String(amount))}`),
  getLoyaltyTransactions: (params?: { page?: number; limit?: number; type?: string }) => {
    const query = new URLSearchParams();
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.type && params.type !== 'all') query.set('type', params.type);
    const qs = query.toString();
    return apiRequest(`/loyalty/transactions${qs ? `?${qs}` : ''}`);
  },
  getLoyaltyRewards: () => apiRequest('/loyalty/rewards'),
  getLoyaltyRedemptions: (params?: { page?: number; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/loyalty/redemptions${qs ? `?${qs}` : ''}`);
  },
  redeemLoyaltyReward: (rewardId: string) =>
    apiRequest('/loyalty/redeem', {
      method: 'POST',
      body: JSON.stringify({ rewardId }),
    }),
  convertLoyaltyPoints: (pointsToRedeem: number) =>
    apiRequest('/loyalty/redeem-points', {
      method: 'POST',
      body: JSON.stringify({ pointsToRedeem }),
    }),
  getMyReferrals: () => apiRequest('/loyalty/referrals'),
  evaluateAutoOffers: (
    businessId: string,
    items: Array<{ productId: string; variantId?: string | null; quantity: number }>,
    subtotal: number
  ) =>
    apiRequest('/offers/validate', {
      method: 'POST',
      body: JSON.stringify({ businessId, items, subtotal }),
    }),

  // Persistent Server Cart & One-Merchant-Per-Checkout
  getCart: () => apiRequest('/cart'),
  addCartItem: (body: {
    productId: string;
    variantId?: string | null;
    quantity: number;
    businessId?: string | null;
    replaceCart?: boolean;
  }) =>
    apiRequest('/cart/items', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateCartItem: (body: {
    productId: string;
    variantId?: string | null;
    quantity: number;
    businessId?: string | null;
  }) =>
    apiRequest('/cart/items', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  removeCartItem: (body: { productId: string; variantId?: string | null }) =>
    apiRequest('/cart/items', {
      method: 'DELETE',
      body: JSON.stringify(body),
    }),
  clearServerCart: () => apiRequest('/cart', { method: 'DELETE' }),
  setCartCoupon: (couponCode: string | null) =>
    apiRequest('/cart/coupon', {
      method: 'PUT',
      body: JSON.stringify({ couponCode }),
    }),
  resolveCartConflict: (body: { keepBusinessId?: string; action?: 'clear' }) =>
    apiRequest('/cart/resolve-conflict', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  syncGuestCart: (body: {
    items: Array<{
      productId: string;
      variantId?: string | null;
      quantity: number;
      addedUnitPrice?: number;
    }>;
    couponCode?: string | null;
    replaceExisting?: boolean;
  }) =>
    apiRequest('/cart/sync-guest', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Authoritative Backend Cart & Checkout Pricing
  validateCartPricing: (body: {
    businessId: string;
    items: Array<{
      productId: string;
      variantId?: string | null;
      quantity: number;
      expectedUnitPrice?: number;
    }>;
    couponCode?: string | null;
  }) =>
    apiRequest('/pricing/cart-validate', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getCheckoutQuote: (body: {
    businessId: string;
    items: Array<{
      productId: string;
      variantId?: string | null;
      quantity: number;
      expectedUnitPrice?: number;
    }>;
    deliveryType: 'delivery' | 'pickup';
    deliveryFulfillmentMode?: 'merchant' | 'third_party' | null;
    deliveryAddressId?: string | null;
    deliveryAddress?: Record<string, any> | null;
    couponCode?: string | null;
  }) =>
    apiRequest('/pricing/checkout-quote', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Orders
  createOrder: (body: any, idempotencyKey?: string | null) =>
    apiRequest('/orders', {
      method: 'POST',
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
      body: JSON.stringify({
        ...body,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }),
    }),
  checkoutOrder: (body: any, idempotencyKey?: string | null) =>
    apiRequest('/orders/checkout', {
      method: 'POST',
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
      body: JSON.stringify({
        ...body,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }),
    }),
  getMyOrders: (params?: {
    status?: string;
    deliveryType?: string;
    cancellationStatus?: string;
    refundStatus?: string;
    q?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.deliveryType && params.deliveryType !== 'all') {
      query.set('deliveryType', params.deliveryType);
    }
    if (params?.cancellationStatus && params.cancellationStatus !== 'all') {
      query.set('cancellationStatus', params.cancellationStatus);
    }
    if (params?.refundStatus && params.refundStatus !== 'all') {
      query.set('refundStatus', params.refundStatus);
    }
    if (params?.q) query.set('q', params.q);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/orders/my-orders${qs ? `?${qs}` : ''}`);
  },
  reorderOrder: (
    orderId: string,
    options?: { replaceCart?: boolean; idempotencyKey?: string | null }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(orderId)}/reorder`, {
      method: 'POST',
      ...(options?.idempotencyKey ? { headers: { 'Idempotency-Key': options.idempotencyKey } } : {}),
      body: JSON.stringify({
        ...(options?.replaceCart ? { replaceCart: true } : {}),
        ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      }),
    }),
  getMerchantOrders: (params?: {
    status?: string;
    paymentStatus?: string;
    deliveryType?: string;
    q?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: string;
    businessId?: string;
    page?: number;
    limit?: number;
    summary?: boolean;
  }) => {
    const query = new URLSearchParams();
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.paymentStatus && params.paymentStatus !== 'all') query.set('paymentStatus', params.paymentStatus);
    if (params?.deliveryType && params.deliveryType !== 'all') query.set('deliveryType', params.deliveryType);
    if (params?.q) query.set('q', params.q);
    if (params?.dateFrom) query.set('dateFrom', params.dateFrom);
    if (params?.dateTo) query.set('dateTo', params.dateTo);
    if (params?.sort) query.set('sort', params.sort);
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.summary) query.set('summary', 'true');
    const qs = query.toString();
    return apiRequest(`/orders/merchant${qs ? `?${qs}` : ''}`);
  },
  getBusinessOrders: (
    businessId: string,
    statusOrParams?:
      | string
      | {
        status?: string;
        paymentStatus?: string;
        paymentMethod?: string;
        deliveryType?: string;
        deliveryFailureStatus?: string;
        q?: string;
        dateFrom?: string;
        dateTo?: string;
        sort?: string;
        page?: number;
        limit?: number;
        summary?: boolean;
      }
  ) => {
    const query = new URLSearchParams();
    if (typeof statusOrParams === 'string') {
      if (statusOrParams && statusOrParams !== 'all') query.set('status', statusOrParams);
    } else if (statusOrParams) {
      if (statusOrParams.status && statusOrParams.status !== 'all') query.set('status', statusOrParams.status);
      if (statusOrParams.paymentStatus && statusOrParams.paymentStatus !== 'all') {
        query.set('paymentStatus', statusOrParams.paymentStatus);
      }
      if (statusOrParams.paymentMethod && statusOrParams.paymentMethod !== 'all') {
        query.set('paymentMethod', statusOrParams.paymentMethod);
      }
      if (statusOrParams.deliveryType && statusOrParams.deliveryType !== 'all') {
        query.set('deliveryType', statusOrParams.deliveryType);
      }
      if (statusOrParams.deliveryFailureStatus && statusOrParams.deliveryFailureStatus !== 'all') {
        query.set('deliveryFailureStatus', statusOrParams.deliveryFailureStatus);
      }
      if (statusOrParams.q) query.set('q', statusOrParams.q);
      if (statusOrParams.dateFrom) query.set('dateFrom', statusOrParams.dateFrom);
      if (statusOrParams.dateTo) query.set('dateTo', statusOrParams.dateTo);
      if (statusOrParams.sort) query.set('sort', statusOrParams.sort);
      if (statusOrParams.page !== undefined) query.set('page', String(statusOrParams.page));
      if (statusOrParams.limit !== undefined) query.set('limit', String(statusOrParams.limit));
      if (statusOrParams.summary) query.set('summary', 'true');
    }
    const qs = query.toString();
    return apiRequest(`/orders/business/${businessId}${qs ? `?${qs}` : ''}`);
  },
  getOrderById: (id: string) => apiRequest(`/orders/${encodeURIComponent(id)}`),
  getOrderTracking: (id: string, etag?: string | null) =>
    apiRequest(
      `/orders/${encodeURIComponent(id)}/tracking`,
      etag ? { headers: { 'If-None-Match': etag } } : {}
    ),
  acceptOrder: (id: string, reason?: string) =>
    apiRequest(`/orders/${id}/accept`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  rejectOrder: (id: string, reason: string) =>
    apiRequest(`/orders/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  addOrderProgressNote: (id: string, note: string, notifyCustomer = true) =>
    apiRequest(`/orders/${id}/progress`, {
      method: 'POST',
      body: JSON.stringify({ note, notifyCustomer }),
    }),
  updateOrderStatus: (id: string, status: string, reason?: string) =>
    apiRequest(`/orders/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify(reason ? { status, reason } : { status }),
    }),
  completePickupHandover: (id: string, note?: string, otp?: string) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/pickup-handover`, {
      method: 'POST',
      body: JSON.stringify({
        ...(otp ? { otp } : {}),
        ...(note ? { note } : {}),
      }),
    }),
  verifyPickupOtp: (id: string, body: { otp: string; note?: string }) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/pickup-otp/verify`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  resendPickupOtp: (id: string) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/pickup-otp/resend`, {
      method: 'POST',
    }),
  getAssignedDeliveryOrders: (status?: string) =>
    apiRequest(
      `/orders/delivery/assigned${status ? `?status=${encodeURIComponent(status)}` : ''}`
    ),
  assignOrderDeliveryPerson: (orderId: string, deliveryPersonId: string, note?: string) =>
    apiRequest(`/orders/${encodeURIComponent(orderId)}/delivery-assign`, {
      method: 'POST',
      body: JSON.stringify({
        deliveryPersonId,
        ...(note ? { note } : {}),
      }),
    }),
  completeDeliveryHandover: (orderId: string, note?: string) =>
    apiRequest(`/orders/${encodeURIComponent(orderId)}/delivery-complete`, {
      method: 'POST',
      body: JSON.stringify(note ? { note } : {}),
    }),
  reportDeliveryFailure: (
    orderId: string,
    body: { code: string; reason?: string; note?: string; scheduledRetryFor?: string }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(orderId)}/delivery-failure`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  retryFailedDelivery: (
    orderId: string,
    body?: {
      note?: string;
      scheduledRetryFor?: string;
      rebookThirdParty?: boolean;
      overrideLimit?: boolean;
    }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(orderId)}/delivery-retry`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  cancelDeliveryOrder: (
    orderId: string,
    body?: { code?: string; reason?: string; note?: string; forceLocalCancel?: boolean }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(orderId)}/delivery-cancel`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  getDeliveryProviderConfigStatus: () =>
    apiRequest('/delivery-providers/config-status'),
  getThirdPartyDeliveryQuote: (body: {
    businessId: string;
    addressId?: string;
    address?: Record<string, any> | null;
    subtotal?: number;
    itemsCount?: number;
  }) =>
    apiRequest('/delivery-providers/quote', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  fetchOrderThirdPartyQuote: (orderId: string) =>
    apiRequest(`/delivery-providers/orders/${encodeURIComponent(orderId)}/quote`, {
      method: 'POST',
    }),
  bookOrderThirdPartyDelivery: (orderId: string, note?: string) =>
    apiRequest(`/delivery-providers/orders/${encodeURIComponent(orderId)}/book`, {
      method: 'POST',
      body: JSON.stringify(note ? { note } : {}),
    }),
  cancelOrderThirdPartyBooking: (orderId: string, reason?: string) =>
    apiRequest(`/delivery-providers/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  refreshOrderThirdPartyStatus: (orderId: string) =>
    apiRequest(`/delivery-providers/orders/${encodeURIComponent(orderId)}/refresh-status`, {
      method: 'POST',
    }),
  getPaymentConfigStatus: () => apiRequest('/payments/config-status'),
  createPaymentSession: (
    orderId: string,
    opts?: { idempotencyKey?: string; retry?: boolean }
  ) =>
    apiRequest(`/payments/orders/${encodeURIComponent(orderId)}/session`, {
      method: 'POST',
      headers: opts?.idempotencyKey
        ? { 'Idempotency-Key': opts.idempotencyKey }
        : undefined,
      body: JSON.stringify({
        ...(opts?.retry !== undefined ? { retry: opts.retry } : {}),
        ...(opts?.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
      }),
    }),
  verifyOnlinePayment: (
    orderId: string,
    body: { providerOrderId: string; providerPaymentId: string; signature: string }
  ) =>
    apiRequest(`/payments/orders/${encodeURIComponent(orderId)}/verify`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reportPaymentAttemptOutcome: (
    orderId: string,
    body: {
      providerOrderId?: string;
      providerPaymentId?: string;
      status: 'failed' | 'cancelled' | 'expired' | 'abandoned' | 'interrupted';
      reason?: string;
    }
  ) =>
    apiRequest(`/payments/orders/${encodeURIComponent(orderId)}/attempt-outcome`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reconcileOrderPayment: (orderId: string, providerPaymentId?: string) =>
    apiRequest(`/payments/orders/${encodeURIComponent(orderId)}/reconcile`, {
      method: 'POST',
      body: JSON.stringify(providerPaymentId ? { providerPaymentId } : {}),
    }),
  completeMockOnlinePayment: (
    orderId: string,
    body: {
      providerOrderId?: string;
      outcome: 'successful' | 'failed' | 'cancelled' | 'expired';
      method?: string;
      reason?: string;
    }
  ) =>
    apiRequest(`/payments/orders/${encodeURIComponent(orderId)}/mock-complete`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getOrderPaymentStatus: (orderId: string) =>
    apiRequest(`/payments/orders/${encodeURIComponent(orderId)}/status`),
  confirmOrderPayment: (
    id: string,
    reference?: string,
    reason?: string,
    options?: { collectedAmount?: number; idempotencyKey?: string }
  ) =>
    apiRequest(`/orders/${id}/payment`, {
      method: 'PUT',
      headers: options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : undefined,
      body: JSON.stringify({
        paymentStatus: 'paid',
        confirmed: true,
        ...(reference ? { reference } : {}),
        ...(reason ? { reason } : {}),
        ...(options?.collectedAmount !== undefined ? { collectedAmount: options.collectedAmount } : {}),
        ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      }),
    }),
  reportOfflinePaymentIssue: (
    id: string,
    body: { issueCode?: string; reason: string; markFailed?: boolean }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/payment/issue`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateOrderPaymentOutcome: (
    id: string,
    paymentStatus: 'failed' | 'refunded',
    reason: string,
    reference?: string
  ) =>
    apiRequest(`/orders/${id}/payment`, {
      method: 'PUT',
      body: JSON.stringify({
        paymentStatus,
        reason,
        ...(reference ? { reference } : {}),
      }),
    }),
  cancelOrder: (id: string) =>
    apiRequest(`/orders/${id}/cancel`, { method: 'POST' }),
  requestOrderCancellation: (id: string, body: { reason: string; explanation?: string }) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/cancellation-request`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reviewOrderCancellation: (
    id: string,
    body: { action: 'approve' | 'reject'; reason?: string }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/cancellation-request/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getOrderRefunds: (id: string) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/refunds`),
  requestOrderRefund: (
    id: string,
    body: { reason: string; explanation?: string; requestedAmount?: number; idempotencyKey?: string }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/refund-request`, {
      method: 'POST',
      headers: body.idempotencyKey ? { 'Idempotency-Key': body.idempotencyKey } : undefined,
      body: JSON.stringify(body),
    }),
  submitMerchantRefundNote: (
    id: string,
    body: { refundId?: string; note: string }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/refund-request/merchant-note`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reviewOrderRefund: (
    id: string,
    body: {
      refundId?: string;
      action: 'under_review' | 'approve' | 'reject' | 'cancel';
      reason?: string;
      approvedAmount?: number;
    }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/refund-request/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  processVerifiedOrderRefund: (
    id: string,
    body: {
      refundId?: string;
      retry?: boolean;
      providerConfirmed?: boolean;
      providerRefundReference?: string;
      reason?: string;
    }
  ) =>
    apiRequest(`/orders/${encodeURIComponent(id)}/refund-request/process`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Order Financial Documents (Invoices, Payment Receipts, Refund Confirmations & Credit Notes)
  getOrderDocuments: (orderId: string) =>
    apiRequest(`/orders/${encodeURIComponent(orderId)}/documents`),
  downloadOrderDocumentPdf: (orderId: string, docId: string, fallbackName = 'localhub-document.pdf') =>
    downloadAuthenticatedPdf(
      `/orders/${encodeURIComponent(orderId)}/documents/${encodeURIComponent(docId)}/pdf`,
      fallbackName
    ),
  downloadOrderInvoicePdf: (orderId: string, orderNumber?: string) =>
    downloadAuthenticatedPdf(
      `/orders/${encodeURIComponent(orderId)}/invoice/pdf`,
      `invoice-${orderNumber || orderId}.pdf`
    ),
  downloadOrderReceiptPdf: (orderId: string, orderNumber?: string) =>
    downloadAuthenticatedPdf(
      `/orders/${encodeURIComponent(orderId)}/receipt/pdf`,
      `receipt-${orderNumber || orderId}.pdf`
    ),
  downloadRefundReceiptPdf: (orderId: string, refundRef: string) =>
    downloadAuthenticatedPdf(
      `/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundRef)}/receipt/pdf`,
      `refund-receipt-${refundRef}.pdf`
    ),
  downloadRefundCreditNotePdf: (orderId: string, refundRef: string) =>
    downloadAuthenticatedPdf(
      `/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundRef)}/credit-note/pdf`,
      `credit-note-${refundRef}.pdf`
    ),

  // Reviews
  getReviewEligibility: (params: { productId?: string; businessId?: string }) => {
    const query = new URLSearchParams();
    if (params.productId) query.set('productId', params.productId);
    if (params.businessId) query.set('businessId', params.businessId);
    return apiRequest(`/reviews/eligibility?${query.toString()}`);
  },
  getReviewsByProduct: (
    productId: string,
    params?: {
      limit?: number;
      page?: number;
      rating?: string | number;
      verifiedOnly?: boolean;
      withPhotos?: boolean;
      sort?: string;
      q?: string;
    }
  ) => {
    const query = new URLSearchParams();
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.rating !== undefined && params.rating !== 'all') query.set('rating', String(params.rating));
    if (params?.verifiedOnly) query.set('verifiedOnly', 'true');
    if (params?.withPhotos) query.set('withPhotos', 'true');
    if (params?.sort) query.set('sort', params.sort);
    if (params?.q) query.set('q', params.q);
    const qs = query.toString();
    return apiRequest(`/reviews/product/${encodeURIComponent(productId)}${qs ? `?${qs}` : ''}`);
  },
  getReviewsByBusiness: (
    businessId: string,
    params?: {
      limit?: number;
      page?: number;
      rating?: string | number;
      verifiedOnly?: boolean;
      sort?: string;
      type?: 'all' | 'business' | 'product';
      q?: string;
    }
  ) => {
    const query = new URLSearchParams();
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.rating !== undefined && params.rating !== 'all') query.set('rating', String(params.rating));
    if (params?.verifiedOnly) query.set('verifiedOnly', 'true');
    if (params?.sort) query.set('sort', params.sort);
    if (params?.type) query.set('type', params.type);
    if (params?.q) query.set('q', params.q);
    const qs = query.toString();
    return apiRequest(`/reviews/business/${encodeURIComponent(businessId)}${qs ? `?${qs}` : ''}`);
  },
  createReview: (body: any) => apiRequest('/reviews', { method: 'POST', body: JSON.stringify(body) }),
  updateReview: (id: string, body: any) => apiRequest(`/reviews/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteReview: (id: string) => apiRequest(`/reviews/${id}`, { method: 'DELETE' }),
  toggleReviewHelpful: (id: string) => apiRequest(`/reviews/${id}/helpful`, { method: 'POST' }),
  reportReview: (id: string, body: { category: string; reason: string }) =>
    apiRequest(`/reviews/${id}/report`, { method: 'POST', body: JSON.stringify(body) }),
  respondToReview: (id: string, response: string) =>
    apiRequest(`/reviews/${id}/respond`, { method: 'POST', body: JSON.stringify({ response }) }),
  updateReviewResponse: (id: string, response: string) =>
    apiRequest(`/reviews/${id}/respond`, { method: 'PUT', body: JSON.stringify({ response }) }),
  deleteReviewResponse: (id: string) =>
    apiRequest(`/reviews/${id}/respond`, { method: 'DELETE' }),

  // Favorites (Saved Stores)
  getFavorites: () => apiRequest('/favorites'),
  addFavorite: (businessId: string) => apiRequest(`/favorites/${businessId}`, { method: 'POST' }),
  removeFavorite: (businessId: string) => apiRequest(`/favorites/${businessId}`, { method: 'DELETE' }),

  // Wishlist (Saved Products)
  getWishlist: () => apiRequest('/wishlist'),
  addToWishlist: (productId: string) =>
    apiRequest(`/wishlist/${encodeURIComponent(productId)}`, { method: 'POST' }),
  removeFromWishlist: (productId: string) =>
    apiRequest(`/wishlist/${encodeURIComponent(productId)}`, { method: 'DELETE' }),

  // Recently Viewed Products
  lookupProductsByIds: (ids: string[]) =>
    apiRequest(`/products/lookup?ids=${encodeURIComponent(ids.join(','))}`),
  getRecentlyViewed: (limit?: number) =>
    apiRequest(`/recently-viewed${limit ? `?limit=${limit}` : ''}`),
  recordRecentlyViewed: (productId: string) =>
    apiRequest(`/recently-viewed/${encodeURIComponent(productId)}`, { method: 'POST' }),
  mergeRecentlyViewed: (items: Array<{ productId: string; viewedAt: string }>) =>
    apiRequest('/recently-viewed/merge', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  removeRecentlyViewed: (productId: string) =>
    apiRequest(`/recently-viewed/${encodeURIComponent(productId)}`, { method: 'DELETE' }),
  clearRecentlyViewed: () =>
    apiRequest('/recently-viewed', { method: 'DELETE' }),

  // Analytics
  getBusinessAnalytics: (businessId: string, range?: '7d' | '30d' | '12m') => {
    const qs = range ? `?range=${encodeURIComponent(range)}` : '';
    return apiRequest(`/analytics/business/${businessId}${qs}`);
  },
  getMerchantAnalyticsOverview: (
    businessId: string,
    params?: { range?: string; startDate?: string; endDate?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    const qs = q.toString();
    return apiRequest(`/analytics/merchant/${encodeURIComponent(businessId)}/overview${qs ? `?${qs}` : ''}`);
  },
  getMerchantAnalyticsRevenueTrends: (
    businessId: string,
    params?: { range?: string; startDate?: string; endDate?: string; granularity?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.granularity) q.set('granularity', params.granularity);
    const qs = q.toString();
    return apiRequest(`/analytics/merchant/${encodeURIComponent(businessId)}/revenue-trends${qs ? `?${qs}` : ''}`);
  },
  getMerchantAnalyticsProducts: (
    businessId: string,
    params?: {
      range?: string;
      startDate?: string;
      endDate?: string;
      category?: string;
      q?: string;
      sortBy?: string;
      sortOrder?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.category) q.set('category', params.category);
    if (params?.q) q.set('q', params.q);
    if (params?.sortBy) q.set('sortBy', params.sortBy);
    if (params?.sortOrder) q.set('sortOrder', params.sortOrder);
    if (params?.page) q.set('page', String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest(`/analytics/merchant/${encodeURIComponent(businessId)}/products${qs ? `?${qs}` : ''}`);
  },
  getMerchantAnalyticsOrders: (
    businessId: string,
    params?: { range?: string; startDate?: string; endDate?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    const qs = q.toString();
    return apiRequest(`/analytics/merchant/${encodeURIComponent(businessId)}/orders${qs ? `?${qs}` : ''}`);
  },
  getMerchantAnalyticsCustomers: (
    businessId: string,
    params?: { range?: string; startDate?: string; endDate?: string; page?: number; limit?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.page) q.set('page', String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest(`/analytics/merchant/${encodeURIComponent(businessId)}/customers${qs ? `?${qs}` : ''}`);
  },
  getMerchantAnalyticsInventory: (
    businessId: string,
    params?: { range?: string; startDate?: string; endDate?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    const qs = q.toString();
    return apiRequest(`/analytics/merchant/${encodeURIComponent(businessId)}/inventory${qs ? `?${qs}` : ''}`);
  },
  getMerchantAnalyticsOffers: (
    businessId: string,
    params?: { range?: string; startDate?: string; endDate?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    const qs = q.toString();
    return apiRequest(`/analytics/merchant/${encodeURIComponent(businessId)}/offers${qs ? `?${qs}` : ''}`);
  },
  downloadMerchantAnalyticsCsv: async (
    businessId: string,
    params: {
      type: 'sales' | 'orders' | 'products';
      range?: string;
      startDate?: string;
      endDate?: string;
      category?: string;
      q?: string;
    }
  ): Promise<{ success: boolean; message?: string }> => {
    const q = new URLSearchParams();
    q.set('type', params.type);
    if (params.range) q.set('range', params.range);
    if (params.startDate) q.set('startDate', params.startDate);
    if (params.endDate) q.set('endDate', params.endDate);
    if (params.category) q.set('category', params.category);
    if (params.q) q.set('q', params.q);
    const token = getToken();
    const res = await fetch(`${API_BASE}/analytics/merchant/${encodeURIComponent(businessId)}/export?${q.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { success: false, message: errJson?.message || 'Export failed.' };
    }
    const blob = await res.blob();
    const disposition = res.headers.get('content-disposition') || '';
    const match = /filename="([^"]+)"/i.exec(disposition);
    const filename = match?.[1] || `localhub-${params.type}-report.csv`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { success: true };
  },

  // Merchant Earnings & Settlements
  getMerchantEarningsSummary: (
    businessId: string,
    params?: { range?: string; startDate?: string; endDate?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    const qs = q.toString();
    return apiRequest(`/earnings/merchant/${encodeURIComponent(businessId)}/summary${qs ? `?${qs}` : ''}`);
  },
  getMerchantEarningsTrends: (
    businessId: string,
    params?: { range?: string; startDate?: string; endDate?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    const qs = q.toString();
    return apiRequest(`/earnings/merchant/${encodeURIComponent(businessId)}/trends${qs ? `?${qs}` : ''}`);
  },
  getMerchantOrderEarnings: (
    businessId: string,
    params?: {
      range?: string;
      startDate?: string;
      endDate?: string;
      paymentStatus?: string;
      settlementStatus?: string;
      q?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.paymentStatus) q.set('paymentStatus', params.paymentStatus);
    if (params?.settlementStatus) q.set('settlementStatus', params.settlementStatus);
    if (params?.q) q.set('q', params.q);
    if (params?.page) q.set('page', String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest(`/earnings/merchant/${encodeURIComponent(businessId)}/orders${qs ? `?${qs}` : ''}`);
  },
  getMerchantSettlements: (
    businessId: string,
    params?: {
      range?: string;
      startDate?: string;
      endDate?: string;
      status?: string;
      q?: string;
      page?: number;
      limit?: number;
    }
  ) => {
    const q = new URLSearchParams();
    if (params?.range) q.set('range', params.range);
    if (params?.startDate) q.set('startDate', params.startDate);
    if (params?.endDate) q.set('endDate', params.endDate);
    if (params?.status) q.set('status', params.status);
    if (params?.q) q.set('q', params.q);
    if (params?.page) q.set('page', String(params.page));
    if (params?.limit) q.set('limit', String(params.limit));
    const qs = q.toString();
    return apiRequest(`/earnings/merchant/${encodeURIComponent(businessId)}/settlements${qs ? `?${qs}` : ''}`);
  },
  getMerchantSettlementDetail: (businessId: string, settlementId: string) =>
    apiRequest(
      `/earnings/merchant/${encodeURIComponent(businessId)}/settlements/${encodeURIComponent(settlementId)}`
    ),
  downloadMerchantEarningsCsv: async (
    businessId: string,
    params: {
      type: 'earnings' | 'settlements' | 'orders';
      range?: string;
      startDate?: string;
      endDate?: string;
      status?: string;
      paymentStatus?: string;
      settlementStatus?: string;
      q?: string;
    }
  ): Promise<{ success: boolean; message?: string }> => {
    const q = new URLSearchParams();
    q.set('type', params.type);
    if (params.range) q.set('range', params.range);
    if (params.startDate) q.set('startDate', params.startDate);
    if (params.endDate) q.set('endDate', params.endDate);
    if (params.status) q.set('status', params.status);
    if (params.paymentStatus) q.set('paymentStatus', params.paymentStatus);
    if (params.settlementStatus) q.set('settlementStatus', params.settlementStatus);
    if (params.q) q.set('q', params.q);
    const token = getToken();
    const res = await fetch(
      `${API_BASE}/earnings/merchant/${encodeURIComponent(businessId)}/export?${q.toString()}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { success: false, message: errJson?.message || 'Export failed.' };
    }
    const blob = await res.blob();
    const disposition = res.headers.get('content-disposition') || '';
    const match = /filename="([^"]+)"/i.exec(disposition);
    const filename = match?.[1] || `localhub-${params.type}-report.csv`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { success: true };
  },

  // Notifications
  getNotifications: (params?: { page?: number; limit?: number; filter?: 'all' | 'unread' | 'order'; type?: string }) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.filter && params.filter !== 'all') qs.set('filter', params.filter);
    if (params?.type) qs.set('type', params.type);
    const qStr = qs.toString();
    return apiRequest(`/notifications${qStr ? `?${qStr}` : ''}`);
  },
  getUnreadNotificationCount: () => apiRequest('/notifications/unread-count'),
  markNotificationRead: (id: string) => apiRequest(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PUT' }),
  markAllNotificationsRead: () => apiRequest('/notifications/read-all', { method: 'PUT' }),
  deleteNotification: (id: string) => apiRequest(`/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getAuthTokenForStream: () => getToken(),
  getNotificationPreferences: (businessId?: string) => {
    const qs = businessId ? `?businessId=${encodeURIComponent(businessId)}` : '';
    return apiRequest(`/notifications/preferences${qs}`);
  },
  updateNotificationPreferences: (payload: {
    phone?: string;
    smsTransactionalEnabled?: boolean;
    whatsappTransactionalEnabled?: boolean;
    smsMarketingOptIn?: boolean;
    whatsappMarketingOptIn?: boolean;
    inAppMessageAlertsEnabled?: boolean;
    promotionalCampaignOptIn?: boolean;
    businessId?: string;
    preferredPhone?: string;
    smsOrderAlertsEnabled?: boolean;
    whatsappOrderAlertsEnabled?: boolean;
  }) =>
    apiRequest('/notifications/preferences', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getMessagingDeliveryLogs: (params?: {
    channel?: 'sms' | 'whatsapp';
    orderId?: string;
    scope?: 'mine' | 'all';
  }) => {
    const qs = new URLSearchParams();
    if (params?.channel) qs.set('channel', params.channel);
    if (params?.orderId) qs.set('orderId', params.orderId);
    if (params?.scope) qs.set('scope', params.scope);
    const qStr = qs.toString();
    return apiRequest(`/notifications/deliveries${qStr ? `?${qStr}` : ''}`);
  },

  // Messages
  sendMessage: (body: any) => apiRequest('/messages', { method: 'POST', body: JSON.stringify(body) }),
  sendSupportMessage: (body: any) => apiRequest('/messages/support', { method: 'POST', body: JSON.stringify(body) }),
  getBusinessMessages: (businessId: string) => apiRequest(`/messages/business/${businessId}`),
  markMessageRead: (id: string) => apiRequest(`/messages/${id}/read`, { method: 'PUT' }),

  // Customer-Merchant Order Messaging
  getOrCreateOrderConversation: (orderId: string) =>
    apiRequest(`/order-messages/conversations/order/${encodeURIComponent(orderId)}`, {
      method: 'POST',
    }),
  getOrderConversations: (params?: {
    scope?: 'customer' | 'merchant';
    businessId?: string;
    search?: string;
    unreadOnly?: boolean;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.businessId) qs.set('businessId', params.businessId);
    if (params?.search) qs.set('search', params.search);
    if (params?.unreadOnly) qs.set('unreadOnly', 'true');
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const qStr = qs.toString();
    return apiRequest(`/order-messages/conversations${qStr ? `?${qStr}` : ''}`);
  },
  getOrderConversationDetail: (conversationId: string) =>
    apiRequest(`/order-messages/conversations/${encodeURIComponent(conversationId)}`),
  getOrderConversationMessages: (
    conversationId: string,
    params?: { page?: number; limit?: number }
  ) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const qStr = qs.toString();
    return apiRequest(
      `/order-messages/conversations/${encodeURIComponent(conversationId)}/messages${qStr ? `?${qStr}` : ''}`
    );
  },
  sendOrderConversationMessage: (conversationId: string, content: string) =>
    apiRequest(`/order-messages/conversations/${encodeURIComponent(conversationId)}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),
  markOrderConversationRead: (conversationId: string) =>
    apiRequest(`/order-messages/conversations/${encodeURIComponent(conversationId)}/read`, {
      method: 'PUT',
    }),
  getOrderMessagingUnreadCount: (params?: {
    scope?: 'customer' | 'merchant';
    businessId?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.businessId) qs.set('businessId', params.businessId);
    const qStr = qs.toString();
    return apiRequest(`/order-messages/unread-count${qStr ? `?${qStr}` : ''}`);
  },
  getSuperAdminAuditedOrderConversation: (
    orderId: string,
    reason: string,
    disputeId?: string
  ) => {
    const qs = new URLSearchParams({ reason });
    if (disputeId) qs.set('disputeId', disputeId);
    return apiRequest(
      `/admin/superadmin/order-conversations/order/${encodeURIComponent(orderId)}?${qs.toString()}`
    );
  },

  // Support Tickets (Customer & Merchant + SuperAdmin)
  createSupportTicket: (payload: {
    subject: string;
    description: string;
    category: string;
    priority?: string;
    relatedOrderId?: string;
    relatedBusinessId?: string;
    attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
  }) =>
    apiRequest('/support-tickets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getMySupportTickets: (params?: {
    search?: string;
    status?: string;
    category?: string;
    priority?: string;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.priority && params.priority !== 'all') qs.set('priority', params.priority);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const qStr = qs.toString();
    return apiRequest(`/support-tickets/my${qStr ? `?${qStr}` : ''}`);
  },
  getSupportTicketDetail: (ticketId: string) =>
    apiRequest(`/support-tickets/${encodeURIComponent(ticketId)}`),
  getSupportTicketMessages: (
    ticketId: string,
    params?: { page?: number; limit?: number }
  ) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const qStr = qs.toString();
    return apiRequest(
      `/support-tickets/${encodeURIComponent(ticketId)}/messages${qStr ? `?${qStr}` : ''}`
    );
  },
  replySupportTicket: (
    ticketId: string,
    payload: {
      content: string;
      attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
    }
  ) =>
    apiRequest(`/support-tickets/${encodeURIComponent(ticketId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSupportTicketPermitted: (
    ticketId: string,
    payload: { subject?: string; description?: string }
  ) =>
    apiRequest(`/support-tickets/${encodeURIComponent(ticketId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  closeSupportTicket: (ticketId: string, reason?: string) =>
    apiRequest(`/support-tickets/${encodeURIComponent(ticketId)}/close`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  openSupportTicketAttachment: async (
    ticketId: string,
    attachmentId: string,
    fileName = 'attachment',
    asSuperAdmin = false
  ) => {
    const token = getToken();
    const base = asSuperAdmin
      ? `${API_BASE}/admin/superadmin/support-tickets`
      : `${API_BASE}/support-tickets`;
    const res = await fetch(
      `${base}/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { success: false, message: errJson?.message || 'Failed to open attachment.' };
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    return { success: true, fileName };
  },
  getSuperAdminSupportTickets: (params?: {
    q?: string;
    status?: string;
    category?: string;
    priority?: string;
    assignedAdmin?: string;
    createdByRole?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.priority && params.priority !== 'all') qs.set('priority', params.priority);
    if (params?.assignedAdmin && params.assignedAdmin !== 'all') {
      qs.set('assignedAdmin', params.assignedAdmin);
    }
    if (params?.createdByRole && params.createdByRole !== 'all') {
      qs.set('createdByRole', params.createdByRole);
    }
    if (params?.range && params.range !== 'all') qs.set('range', params.range);
    if (params?.startDate) qs.set('startDate', params.startDate);
    if (params?.endDate) qs.set('endDate', params.endDate);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const qStr = qs.toString();
    return apiRequest(`/admin/superadmin/support-tickets${qStr ? `?${qStr}` : ''}`);
  },
  getSuperAdminSupportTicketDetail: (ticketId: string) =>
    apiRequest(`/admin/superadmin/support-tickets/${encodeURIComponent(ticketId)}`),
  getSuperAdminSupportTicketMessages: (
    ticketId: string,
    params?: { page?: number; limit?: number }
  ) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    const qStr = qs.toString();
    return apiRequest(
      `/admin/superadmin/support-tickets/${encodeURIComponent(ticketId)}/messages${qStr ? `?${qStr}` : ''}`
    );
  },
  assignSuperAdminSupportTicket: (ticketId: string, assignedAdminId: string | null) =>
    apiRequest(`/admin/superadmin/support-tickets/${encodeURIComponent(ticketId)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ assignedAdminId }),
    }),
  updateSuperAdminSupportTicketPriority: (ticketId: string, priority: string) =>
    apiRequest(`/admin/superadmin/support-tickets/${encodeURIComponent(ticketId)}/priority`, {
      method: 'PATCH',
      body: JSON.stringify({ priority }),
    }),
  updateSuperAdminSupportTicketStatus: (
    ticketId: string,
    payload: { status: string; reason?: string; resolutionSummary?: string }
  ) =>
    apiRequest(`/admin/superadmin/support-tickets/${encodeURIComponent(ticketId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  reopenSuperAdminSupportTicket: (ticketId: string, reason?: string) =>
    apiRequest(`/admin/superadmin/support-tickets/${encodeURIComponent(ticketId)}/reopen`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  replySuperAdminSupportTicket: (
    ticketId: string,
    payload: {
      content: string;
      isInternal?: boolean;
      nextStatus?: string;
      attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
    }
  ) =>
    apiRequest(`/admin/superadmin/support-tickets/${encodeURIComponent(ticketId)}/replies`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Returns & Disputes Management
  getReturnEligibleOrders: () => apiRequest('/returns/eligible-orders'),
  createReturnRequest: (payload: {
    orderId: string;
    items: Array<{ product: string; variantId?: string | null; quantity: number }>;
    reason: string;
    description: string;
    priority?: string;
    attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
  }) =>
    apiRequest('/returns', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getMyReturnRequests: (params?: {
    status?: string;
    reason?: string;
    q?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.reason) query.set('reason', params.reason);
    if (params?.q) query.set('q', params.q);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/returns/my${qs ? `?${qs}` : ''}`);
  },
  getMerchantReturnRequests: (params?: {
    businessId?: string;
    status?: string;
    reason?: string;
    q?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.status) query.set('status', params.status);
    if (params?.reason) query.set('reason', params.reason);
    if (params?.q) query.set('q', params.q);
    if (params?.range) query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/returns/merchant${qs ? `?${qs}` : ''}`);
  },
  getReturnRequestDetail: (returnId: string) =>
    apiRequest(`/returns/${encodeURIComponent(returnId)}`),
  submitReturnCustomerAction: (
    returnId: string,
    payload: {
      action: 'respond_info' | 'mark_in_transit' | 'open_dispute' | 'add_message' | 'close';
      message?: string;
      trackingNote?: string;
      reason?: string;
      attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
    }
  ) =>
    apiRequest(`/returns/${encodeURIComponent(returnId)}/customer-action`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitReturnMerchantReview: (
    returnId: string,
    payload: {
      action: 'start_review' | 'request_info' | 'approve' | 'reject' | 'confirm_received' | 'add_message';
      reason?: string;
      note?: string;
      message?: string;
      trackingNote?: string;
      attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
    }
  ) =>
    apiRequest(`/returns/${encodeURIComponent(returnId)}/merchant-review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  openReturnAttachment: async (
    returnId: string,
    attachmentId: string,
    fileName = 'evidence',
    asSuperAdmin = false
  ) => {
    const token = getToken();
    const base = asSuperAdmin ? `${API_BASE}/admin/superadmin/returns` : `${API_BASE}/returns`;
    const res = await fetch(
      `${base}/${encodeURIComponent(returnId)}/attachments/${encodeURIComponent(attachmentId)}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { success: false, message: errJson?.message || 'Failed to open attachment.' };
    }
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    window.open(blobUrl, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    return { success: true, fileName };
  },
  getSuperAdminReturnRequests: (params?: {
    q?: string;
    status?: string;
    reason?: string;
    priority?: string;
    disputeOnly?: boolean;
    range?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status) query.set('status', params.status);
    if (params?.reason) query.set('reason', params.reason);
    if (params?.priority) query.set('priority', params.priority);
    if (params?.disputeOnly) query.set('disputeOnly', 'true');
    if (params?.range) query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/returns${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminReturnDetail: (returnId: string) =>
    apiRequest(`/admin/superadmin/returns/${encodeURIComponent(returnId)}`),
  interveneSuperAdminReturn: (
    returnId: string,
    payload: {
      action:
        | 'assign_admin'
        | 'update_priority'
        | 'add_internal_note'
        | 'add_message'
        | 'request_info'
        | 'move_to_dispute_review'
        | 'resolve'
        | 'execute_refund'
        | 'sync_refund'
        | 'close';
      priority?: string;
      assignedAdminId?: string;
      note?: string;
      message?: string;
      outcome?: string;
      reason?: string;
      approvedRefundAmount?: number;
      executeRefund?: boolean;
      manualOfflineConfirmed?: boolean;
      manualRefundReference?: string;
      retry?: boolean;
      attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
    }
  ) =>
    apiRequest(`/admin/superadmin/returns/${encodeURIComponent(returnId)}/intervene`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // SuperAdmin Campaigns & Coupons Management
  getSuperAdminCampaigns: (params?: {
    q?: string;
    status?: string;
    campaignType?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.campaignType && params.campaignType !== 'all') query.set('campaignType', params.campaignType);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/campaigns${qs ? `?${qs}` : ''}`);
  },
  createSuperAdminCampaign: (payload: Record<string, any>) =>
    apiRequest('/admin/superadmin/campaigns', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSuperAdminCampaignDetail: (campaignId: string) =>
    apiRequest(`/admin/superadmin/campaigns/${encodeURIComponent(campaignId)}`),
  updateSuperAdminCampaign: (campaignId: string, payload: Record<string, any>) =>
    apiRequest(`/admin/superadmin/campaigns/${encodeURIComponent(campaignId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  updateSuperAdminCampaignStatus: (
    campaignId: string,
    payload: { status: string; reason?: string; notifyOptedIn?: boolean }
  ) =>
    apiRequest(`/admin/superadmin/campaigns/${encodeURIComponent(campaignId)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  sendSuperAdminCampaignAlert: (
    campaignId: string,
    trigger: 'campaign_launched' | 'campaign_ending_soon'
  ) =>
    apiRequest(`/admin/superadmin/campaigns/${encodeURIComponent(campaignId)}/notify`, {
      method: 'POST',
      body: JSON.stringify({ trigger }),
    }),
  getSuperAdminCoupons: (params?: {
    q?: string;
    ownershipType?: string;
    status?: string;
    campaignId?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.ownershipType && params.ownershipType !== 'all') query.set('ownershipType', params.ownershipType);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.campaignId) query.set('campaignId', params.campaignId);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/coupons${qs ? `?${qs}` : ''}`);
  },
  generateSuperAdminCouponCode: (payload?: { prefix?: string; ownershipType?: string }) =>
    apiRequest('/admin/superadmin/coupons/generate-code', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),
  createSuperAdminCoupon: (payload: Record<string, any>) =>
    apiRequest('/admin/superadmin/coupons', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSuperAdminCoupon: (couponId: string, payload: Record<string, any>) =>
    apiRequest(`/admin/superadmin/coupons/${encodeURIComponent(couponId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  suspendOrToggleSuperAdminCoupon: (
    couponId: string,
    payload: { action: 'suspend' | 'unsuspend' | 'activate' | 'pause'; reason?: string }
  ) =>
    apiRequest(`/admin/superadmin/coupons/${encodeURIComponent(couponId)}/suspend`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getSuperAdminCouponRedemptions: (couponId: string) =>
    apiRequest(`/admin/superadmin/coupons/${encodeURIComponent(couponId)}/redemptions`),

  // SuperAdmin Loyalty & Referrals Management
  getSuperAdminLoyaltyDashboard: () => apiRequest('/admin/superadmin/loyalty/dashboard'),
  updateSuperAdminLoyaltyConfig: (payload: Record<string, any>) =>
    apiRequest('/admin/superadmin/loyalty/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  updateSuperAdminReferralConfig: (payload: Record<string, any>) =>
    apiRequest('/admin/superadmin/loyalty/referral-config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getSuperAdminLoyaltyRewards: () => apiRequest('/admin/superadmin/loyalty/rewards'),
  createSuperAdminLoyaltyReward: (payload: Record<string, any>) =>
    apiRequest('/admin/superadmin/loyalty/rewards', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSuperAdminLoyaltyReward: (rewardId: string, payload: Record<string, any>) =>
    apiRequest(`/admin/superadmin/loyalty/rewards/${encodeURIComponent(rewardId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getSuperAdminLoyaltyCustomers: (params?: {
    q?: string;
    tier?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.tier && params.tier !== 'all') query.set('tier', params.tier);
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/loyalty/customers${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminLoyaltyCustomerDetail: (customerId: string) =>
    apiRequest(`/admin/superadmin/loyalty/customers/${encodeURIComponent(customerId)}`),
  adjustSuperAdminLoyaltyPoints: (
    customerId: string,
    payload: { action: 'credit' | 'debit'; points: number; reason: string }
  ) =>
    apiRequest(`/admin/superadmin/loyalty/customers/${encodeURIComponent(customerId)}/adjust`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSuperAdminReferrals: (params?: {
    status?: string;
    flaggedOnly?: boolean;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.flaggedOnly) query.set('flaggedOnly', 'true');
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/referrals${qs ? `?${qs}` : ''}`);
  },
  reviewSuperAdminReferral: (
    referralId: string,
    payload: { decision: 'clear' | 'confirm_abuse' | 'reject'; reason: string }
  ) =>
    apiRequest(`/admin/superadmin/referrals/${encodeURIComponent(referralId)}/review`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Categories
  getCategories: (params?: boolean | { all?: boolean; hasProducts?: boolean; limit?: number }) => {
    const query = new URLSearchParams();
    if (typeof params === 'boolean') {
      if (params) query.set('all', 'true');
    } else if (params) {
      if (params.all) query.set('all', 'true');
      if (params.hasProducts) query.set('hasProducts', 'true');
      if (params.limit !== undefined) query.set('limit', String(params.limit));
    }
    const qs = query.toString();
    return apiRequest(`/categories${qs ? `?${qs}` : ''}`);
  },
  getCategoryBySlug: (identifier: string) =>
    apiRequest(`/categories/${encodeURIComponent(identifier)}`),
  getCategoryProducts: (
    identifier: string,
    params?: {
      q?: string;
      business?: string;
      minPrice?: string | number;
      maxPrice?: string | number;
      minRating?: string | number;
      inStock?: string | boolean;
      onSale?: string | boolean;
      sort?: string;
      limit?: number;
      page?: number;
      includeFacets?: boolean;
    },
    signal?: AbortSignal
  ) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.business) query.set('business', params.business);
    if (params?.minPrice !== undefined && params.minPrice !== '') query.set('minPrice', String(params.minPrice));
    if (params?.maxPrice !== undefined && params.maxPrice !== '') query.set('maxPrice', String(params.maxPrice));
    if (params?.minRating !== undefined && params.minRating !== '') query.set('minRating', String(params.minRating));
    if (params?.inStock !== undefined) query.set('inStock', String(params.inStock));
    if (params?.onSale) query.set('onSale', 'true');
    if (params?.sort) query.set('sort', params.sort);
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.page !== undefined) query.set('page', String(params.page));
    if (params?.includeFacets) query.set('includeFacets', 'true');
    const qs = query.toString();
    return apiRequest(
      `/categories/${encodeURIComponent(identifier)}/products${qs ? `?${qs}` : ''}`,
      signal ? { signal } : {}
    );
  },
  createCategory: (body: any) => apiRequest('/categories', { method: 'POST', body: JSON.stringify(body) }),
  updateCategory: (id: string, body: any) => apiRequest(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  toggleCategory: (id: string) => apiRequest(`/categories/${id}/toggle`, { method: 'PATCH' }),
  deleteCategory: (id: string) => apiRequest(`/categories/${id}`, { method: 'DELETE' }),

  // Media Upload
  uploadImage: (image: string, folder?: string) =>
    apiRequest('/upload', { method: 'POST', body: JSON.stringify({ image, folder }) }),
  uploadProductImage: (image: string, businessId?: string) =>
    apiRequest('/upload/product', { method: 'POST', body: JSON.stringify({ image, businessId }) }),
  uploadProfileImage: (image: string) =>
    apiRequest('/upload/profile', { method: 'POST', body: JSON.stringify({ image }) }),
  uploadBusinessImage: (image: string, businessId?: string) =>
    apiRequest('/upload/business', { method: 'POST', body: JSON.stringify({ image, businessId }) }),
  uploadFileMultipart: (
    endpoint: string,
    file: File,
    fields: Record<string, string | undefined> = {},
    onProgress?: (percent: number) => void
  ) => {
    const form = new FormData();
    form.append('file', file, file.name);
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined && v !== '') {
        form.append(k, v);
      }
    }
    return uploadMultipartAuthenticated(endpoint, form, onProgress);
  },
  deleteUploadedAsset: (body: { publicId?: string; url?: string }) =>
    apiRequest('/upload/asset', { method: 'DELETE', body: JSON.stringify(body) }),
  uploadVerificationDocument: (body: {
    fileName: string;
    mimeType: string;
    dataUrl: string;
    title?: string;
    documentType?: string;
  }) => apiRequest('/upload/document', { method: 'POST', body: JSON.stringify(body) }),

  // Admin
  getAdminAnalytics: (range?: string) =>
    apiRequest(`/admin/analytics${range ? `?range=${encodeURIComponent(range)}` : ''}`),
  getSuperAdminOverview: (params?: {
    range?: string;
    startDate?: string;
    endDate?: string;
    timezone?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.range) query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.timezone) query.set('timezone', params.timezone);
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/overview${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminTrends: (params?: {
    range?: string;
    startDate?: string;
    endDate?: string;
    granularity?: string;
    timezone?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.range) query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.granularity) query.set('granularity', params.granularity);
    if (params?.timezone) query.set('timezone', params.timezone);
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/trends${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminActivity: (params?: {
    range?: string;
    startDate?: string;
    endDate?: string;
    section?: string;
    page?: number;
    limit?: number;
    timezone?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.range) query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.section) query.set('section', params.section);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.timezone) query.set('timezone', params.timezone);
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/activity${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminUsers: (params?: {
    q?: string;
    role?: string;
    status?: string;
    sortBy?: string;
    sortOrder?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.role) query.set('role', params.role);
    if (params?.status) query.set('status', params.status);
    if (params?.sortBy) query.set('sortBy', params.sortBy);
    if (params?.sortOrder) query.set('sortOrder', params.sortOrder);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/users${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminUserDetail: (id: string, params?: { ordersPage?: number; ordersLimit?: number }) => {
    const query = new URLSearchParams();
    if (params?.ordersPage) query.set('ordersPage', String(params.ordersPage));
    if (params?.ordersLimit) query.set('ordersLimit', String(params.ordersLimit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/users/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`);
  },
  updateSuperAdminUser: (
    id: string,
    body: {
      name?: string;
      phone?: string;
      role?: string;
      confirmSuperAdminGrant?: boolean;
    }
  ) =>
    apiRequest(`/admin/superadmin/users/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  updateSuperAdminUserStatus: (
    id: string,
    body: { status: 'active' | 'disabled' | 'suspended' | 'inactive'; reason?: string }
  ) =>
    apiRequest(`/admin/superadmin/users/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getSuperAdminMerchants: (params?: {
    q?: string;
    accountStatus?: string;
    approvalStatus?: string;
    verificationStatus?: string;
    sortBy?: string;
    sortOrder?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.accountStatus) query.set('accountStatus', params.accountStatus);
    if (params?.approvalStatus) query.set('approvalStatus', params.approvalStatus);
    if (params?.verificationStatus) query.set('verificationStatus', params.verificationStatus);
    if (params?.sortBy) query.set('sortBy', params.sortBy);
    if (params?.sortOrder) query.set('sortOrder', params.sortOrder);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/merchants${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminMerchantDetail: (
    id: string,
    params?: {
      productsPage?: number;
      productsLimit?: number;
      ordersPage?: number;
      ordersLimit?: number;
    }
  ) => {
    const query = new URLSearchParams();
    if (params?.productsPage) query.set('productsPage', String(params.productsPage));
    if (params?.productsLimit) query.set('productsLimit', String(params.productsLimit));
    if (params?.ordersPage) query.set('ordersPage', String(params.ordersPage));
    if (params?.ordersLimit) query.set('ordersLimit', String(params.ordersLimit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/merchants/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`);
  },
  updateSuperAdminMerchantStatus: (
    id: string,
    body: { status: 'active' | 'disabled' | 'suspended' | 'inactive'; reason?: string }
  ) =>
    apiRequest(`/admin/superadmin/merchants/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getAdminUsers: (params?: { q?: string; role?: string }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.role) query.set('role', params.role);
    const qs = query.toString();
    return apiRequest(`/admin/users${qs ? `?${qs}` : ''}`);
  },
  createAdminUser: (body: any) =>
    apiRequest('/admin/users', { method: 'POST', body: JSON.stringify(body) }),
  updateAdminUser: (id: string, body: any) =>
    apiRequest(`/admin/users/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteAdminUser: (id: string) =>
    apiRequest(`/admin/users/${id}`, { method: 'DELETE' }),
  getAdminBusinesses: (params?: { q?: string; category?: string; status?: string }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.category) query.set('category', params.category);
    if (params?.status) query.set('status', params.status);
    const qs = query.toString();
    return apiRequest(`/admin/businesses${qs ? `?${qs}` : ''}`);
  },
  getAdminBusinessDetail: (id: string) =>
    apiRequest(`/admin/businesses/${encodeURIComponent(id)}`),
  updateBusinessStatus: (id: string, status: string, reason?: string) =>
    apiRequest(`/admin/businesses/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status, reason }),
    }),
  getSuperAdminBusinesses: (params?: {
    q?: string;
    status?: string;
    category?: string;
    verificationStatus?: string;
    incompleteOnly?: boolean;
    sortBy?: string;
    sortOrder?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status) query.set('status', params.status);
    if (params?.category) query.set('category', params.category);
    if (params?.verificationStatus) query.set('verificationStatus', params.verificationStatus);
    if (params?.incompleteOnly) query.set('incompleteOnly', 'true');
    if (params?.sortBy) query.set('sortBy', params.sortBy);
    if (params?.sortOrder) query.set('sortOrder', params.sortOrder);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/businesses${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminBusinessDetail: (id: string) =>
    apiRequest(`/admin/superadmin/businesses/${encodeURIComponent(id)}`),
  approveSuperAdminBusiness: (id: string, body?: { remarks?: string }) =>
    apiRequest(`/admin/superadmin/businesses/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  rejectSuperAdminBusiness: (id: string, body: { reason: string }) =>
    apiRequest(`/admin/superadmin/businesses/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  suspendSuperAdminBusiness: (id: string, body: { reason: string }) =>
    apiRequest(`/admin/superadmin/businesses/${encodeURIComponent(id)}/suspend`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reinstateSuperAdminBusiness: (id: string, body: { reason: string }) =>
    apiRequest(`/admin/superadmin/businesses/${encodeURIComponent(id)}/reinstate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSuperAdminBusinessReviewState: (
    id: string,
    body: { action: 'mark_under_review' | 'request_changes' | 'reopen'; reason?: string }
  ) =>
    apiRequest(`/admin/superadmin/businesses/${encodeURIComponent(id)}/review-state`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getSuperAdminProducts: (params?: {
    q?: string;
    category?: string;
    merchantId?: string;
    businessId?: string;
    stockStatus?: string;
    status?: string;
    includeArchived?: boolean;
    sortBy?: string;
    sortOrder?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.category) query.set('category', params.category);
    if (params?.merchantId) query.set('merchantId', params.merchantId);
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.stockStatus) query.set('stockStatus', params.stockStatus);
    if (params?.status) query.set('status', params.status);
    if (params?.includeArchived) query.set('includeArchived', 'true');
    if (params?.sortBy) query.set('sortBy', params.sortBy);
    if (params?.sortOrder) query.set('sortOrder', params.sortOrder);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/products${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminProductDetail: (id: string) =>
    apiRequest(`/admin/superadmin/products/${encodeURIComponent(id)}`),
  updateSuperAdminProduct: (id: string, body: Record<string, any>) =>
    apiRequest(`/admin/superadmin/products/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  moderateSuperAdminProduct: (
    id: string,
    body: {
      action: 'hide' | 'restore' | 'approve_review' | 'flag_review' | 'activate' | 'deactivate';
      reason?: string;
    }
  ) =>
    apiRequest(`/admin/superadmin/products/${encodeURIComponent(id)}/moderate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteSuperAdminProduct: (
    id: string,
    params?: { mode?: 'archive' | 'permanent'; reason?: string }
  ) =>
    apiRequest(
      `/admin/superadmin/products/${encodeURIComponent(id)}${params?.mode ? `?mode=${encodeURIComponent(params.mode)}` : ''}`,
      {
        method: 'DELETE',
        body: JSON.stringify({ mode: params?.mode, reason: params?.reason }),
      }
    ),
  uploadSuperAdminCategoryImage: (image: string) =>
    apiRequest('/admin/superadmin/categories/upload-image', {
      method: 'POST',
      body: JSON.stringify({ image }),
    }),
  getSuperAdminCategories: (params?: {
    q?: string;
    status?: string;
    sortBy?: string;
    sortOrder?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status) query.set('status', params.status);
    if (params?.sortBy) query.set('sortBy', params.sortBy);
    if (params?.sortOrder) query.set('sortOrder', params.sortOrder);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/categories${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminCategoryDetail: (
    id: string,
    params?: { productsPage?: number; productsLimit?: number }
  ) => {
    const query = new URLSearchParams();
    if (params?.productsPage) query.set('productsPage', String(params.productsPage));
    if (params?.productsLimit) query.set('productsLimit', String(params.productsLimit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/categories/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`);
  },
  createSuperAdminCategory: (body: {
    name: string;
    description?: string;
    icon?: string;
    image?: string;
    isActive?: boolean;
  }) =>
    apiRequest('/admin/superadmin/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSuperAdminCategory: (
    id: string,
    body: {
      name?: string;
      description?: string;
      icon?: string;
      image?: string;
      isActive?: boolean;
    }
  ) =>
    apiRequest(`/admin/superadmin/categories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  toggleSuperAdminCategory: (id: string, body?: { isActive?: boolean; reason?: string }) =>
    apiRequest(`/admin/superadmin/categories/${encodeURIComponent(id)}/toggle`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  deleteSuperAdminCategory: (id: string, params?: { reassignToCategoryId?: string }) =>
    apiRequest(
      `/admin/superadmin/categories/${encodeURIComponent(id)}${
        params?.reassignToCategoryId
          ? `?reassignToCategoryId=${encodeURIComponent(params.reassignToCategoryId)}`
          : ''
      }`,
      {
        method: 'DELETE',
        body: JSON.stringify(params || {}),
      }
    ),
  getSuperAdminOrders: (params?: {
    q?: string;
    orderStatus?: string;
    paymentStatus?: string;
    paymentMethod?: string;
    fulfilmentMethod?: string;
    deliveryType?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    minAmount?: string | number;
    maxAmount?: string | number;
    businessId?: string;
    merchantId?: string;
    escalatedOnly?: boolean;
    sort?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.orderStatus && params.orderStatus !== 'all') query.set('orderStatus', params.orderStatus);
    if (params?.paymentStatus && params.paymentStatus !== 'all') query.set('paymentStatus', params.paymentStatus);
    if (params?.paymentMethod && params.paymentMethod !== 'all') query.set('paymentMethod', params.paymentMethod);
    if (params?.fulfilmentMethod && params.fulfilmentMethod !== 'all') {
      query.set('fulfilmentMethod', params.fulfilmentMethod);
    }
    if (params?.deliveryType && params.deliveryType !== 'all') query.set('deliveryType', params.deliveryType);
    if (params?.range && params.range !== 'all') query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.minAmount !== undefined && params.minAmount !== '') query.set('minAmount', String(params.minAmount));
    if (params?.maxAmount !== undefined && params.maxAmount !== '') query.set('maxAmount', String(params.maxAmount));
    if (params?.businessId && params.businessId !== 'all') query.set('businessId', params.businessId);
    if (params?.merchantId && params.merchantId !== 'all') query.set('merchantId', params.merchantId);
    if (params?.escalatedOnly) query.set('escalatedOnly', 'true');
    if (params?.sort) query.set('sort', params.sort);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/orders${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminOrderDetail: (id: string) =>
    apiRequest(`/admin/superadmin/orders/${encodeURIComponent(id)}`),
  addSuperAdminOrderNote: (id: string, body: { note: string }) =>
    apiRequest(`/admin/superadmin/orders/${encodeURIComponent(id)}/notes`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSuperAdminOrderEscalation: (
    id: string,
    body: { action: 'escalate' | 'resolve'; priority?: 'normal' | 'high' | 'critical'; reason: string }
  ) =>
    apiRequest(`/admin/superadmin/orders/${encodeURIComponent(id)}/escalation`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  cancelSuperAdminOrder: (id: string, body: { reason: string }) =>
    apiRequest(`/admin/superadmin/orders/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reviewSuperAdminOrderCancellation: (
    id: string,
    body: { action: 'approve' | 'reject'; reason?: string }
  ) =>
    apiRequest(`/admin/superadmin/orders/${encodeURIComponent(id)}/cancellation-request/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reviewSuperAdminOrderRefund: (
    orderId: string,
    refundId: string,
    body: { action: 'approve' | 'reject'; reason?: string; approvedAmount?: number }
  ) =>
    apiRequest(`/admin/superadmin/orders/${encodeURIComponent(orderId)}/refunds/${encodeURIComponent(refundId)}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAdminOrders: (params?: {
    q?: string;
    status?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    businessId?: string;
    cancellationStatus?: string;
    refundStatus?: string;
    deliveryIssue?: boolean | string;
    deliveryFailureStatus?: string;
    paymentIssue?: boolean | string;
    paymentStatus?: string;
    paymentMethod?: string;
    collectionStatus?: string;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status) query.set('status', params.status);
    if (params?.range) query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.cancellationStatus) query.set('cancellationStatus', params.cancellationStatus);
    if (params?.refundStatus) query.set('refundStatus', params.refundStatus);
    if (params?.deliveryIssue) query.set('deliveryIssue', String(params.deliveryIssue));
    if (params?.deliveryFailureStatus) {
      query.set('deliveryFailureStatus', params.deliveryFailureStatus);
    }
    if (params?.paymentIssue) query.set('paymentIssue', String(params.paymentIssue));
    if (params?.paymentStatus) query.set('paymentStatus', params.paymentStatus);
    if (params?.paymentMethod) query.set('paymentMethod', params.paymentMethod);
    if (params?.collectionStatus) query.set('collectionStatus', params.collectionStatus);
    const qs = query.toString();
    return apiRequest(`/admin/orders${qs ? `?${qs}` : ''}`);
  },
  adminReconcileOrderPayment: (orderId: string, providerPaymentId?: string) =>
    apiRequest(`/admin/orders/${encodeURIComponent(orderId)}/payment-reconcile`, {
      method: 'POST',
      body: JSON.stringify(providerPaymentId ? { providerPaymentId } : {}),
    }),
  adminResolveOrderPayment: (
    orderId: string,
    body: {
      action:
        | 'mark_verification_required'
        | 'mark_failed_release_stock'
        | 'acknowledge_refund_reconciliation';
      reason: string;
    }
  ) =>
    apiRequest(`/admin/orders/${encodeURIComponent(orderId)}/payment-resolve`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAdminRefunds: (params?: { status?: string; paymentMethod?: string; q?: string; range?: string }) => {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.paymentMethod) query.set('paymentMethod', params.paymentMethod);
    if (params?.q) query.set('q', params.q);
    if (params?.range) query.set('range', params.range);
    const qs = query.toString();
    return apiRequest(`/admin/refunds${qs ? `?${qs}` : ''}`);
  },
  adminReviewRefund: (
    refundId: string,
    body: {
      orderId?: string;
      action: 'under_review' | 'approve' | 'reject' | 'cancel';
      reason?: string;
      approvedAmount?: number;
    }
  ) =>
    apiRequest(`/admin/refunds/${encodeURIComponent(refundId)}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  adminInitiateRefund: (
    refundId: string,
    body?: {
      orderId?: string;
      reason?: string;
      retry?: boolean;
      providerConfirmed?: boolean;
      providerRefundReference?: string;
    }
  ) =>
    apiRequest(`/admin/refunds/${encodeURIComponent(refundId)}/initiate`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  adminSyncRefundStatus: (refundId: string, orderId?: string) =>
    apiRequest(`/admin/refunds/${encodeURIComponent(refundId)}/sync`, {
      method: 'POST',
      body: JSON.stringify(orderId ? { orderId } : {}),
    }),
  adminMockSettleRefund: (
    refundId: string,
    body: { outcome: 'processed' | 'failed'; reason?: string }
  ) =>
    apiRequest(`/admin/refunds/${encodeURIComponent(refundId)}/mock-settle`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAdminReviews: (params?: { q?: string; status?: string; rating?: number | string; reviewType?: string }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status) query.set('status', params.status);
    if (params?.rating !== undefined) query.set('rating', String(params.rating));
    if (params?.reviewType) query.set('reviewType', params.reviewType);
    const qs = query.toString();
    return apiRequest(`/admin/reviews${qs ? `?${qs}` : ''}`);
  },
  moderateAdminReview: (id: string, status: string, reason?: string, category?: string) =>
    apiRequest(`/admin/reviews/${id}/moderate`, {
      method: 'PUT',
      body: JSON.stringify({ status, reason, category }),
    }),
  deleteAdminReview: (id: string) =>
    apiRequest(`/admin/reviews/${id}`, { method: 'DELETE' }),
  getAdminSettings: () => apiRequest('/admin/settings'),
  updateAdminSettings: (body: any) =>
    apiRequest('/admin/settings', { method: 'PUT', body: JSON.stringify(body) }),
  getAdminAuditLogs: () => apiRequest('/admin/audit-logs'),
  getSuperAdminPayments: (params?: {
    q?: string;
    paymentStatus?: string;
    paymentMethod?: string;
    businessId?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.paymentStatus && params.paymentStatus !== 'all') query.set('paymentStatus', params.paymentStatus);
    if (params?.paymentMethod && params.paymentMethod !== 'all') query.set('paymentMethod', params.paymentMethod);
    if (params?.businessId && params.businessId !== 'all') query.set('businessId', params.businessId);
    if (params?.range && params.range !== 'all') query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.sort) query.set('sort', params.sort);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/payments${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminPaymentDetail: (orderId: string) =>
    apiRequest(`/admin/superadmin/payments/${encodeURIComponent(orderId)}`),
  getSuperAdminCodReconciliation: (params?: {
    q?: string;
    paymentMethod?: string;
    collectionStatus?: string;
    businessId?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.paymentMethod && params.paymentMethod !== 'all') query.set('paymentMethod', params.paymentMethod);
    if (params?.collectionStatus && params.collectionStatus !== 'all') {
      query.set('collectionStatus', params.collectionStatus);
    }
    if (params?.businessId && params.businessId !== 'all') query.set('businessId', params.businessId);
    if (params?.range && params.range !== 'all') query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/payments/cod-reconciliation${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminWebhookEvents: (params?: {
    q?: string;
    processingStatus?: string;
    signatureVerified?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.processingStatus && params.processingStatus !== 'all') {
      query.set('processingStatus', params.processingStatus);
    }
    if (params?.signatureVerified && params.signatureVerified !== 'all') {
      query.set('signatureVerified', params.signatureVerified);
    }
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/payments/webhooks${qs ? `?${qs}` : ''}`);
  },
  reconcileSuperAdminPayment: (orderId: string, providerPaymentId?: string) =>
    apiRequest(`/admin/superadmin/payments/${encodeURIComponent(orderId)}/reconcile`, {
      method: 'POST',
      body: JSON.stringify(providerPaymentId ? { providerPaymentId } : {}),
    }),
  resolveSuperAdminPayment: (
    orderId: string,
    body: {
      action:
        | 'mark_verification_required'
        | 'mark_failed_release_stock'
        | 'acknowledge_refund_reconciliation';
      reason: string;
    }
  ) =>
    apiRequest(`/admin/superadmin/payments/${encodeURIComponent(orderId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAdminCommissionConfig: (superAdmin = false) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/commissions/config`),
  updateAdminCommissionConfig: (
    body: {
      defaultCommissionRate?: number | null;
      commissionEnabled?: boolean;
      commissionBasis?: string;
      commissionRoundingMode?: string;
      commissionRefundPolicy?: string;
      razorpayRouteEnabled?: boolean;
      effectiveFrom?: string | null;
      clearScheduled?: boolean;
      reason?: string;
    },
    superAdmin = false
  ) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/commissions/config`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  updateAdminCategoryCommission: (
    categoryId: string,
    body: { commissionRate: number | null; reason?: string },
    superAdmin = false
  ) =>
    apiRequest(
      `${superAdmin ? '/admin/superadmin' : '/admin'}/categories/${encodeURIComponent(categoryId)}/commission`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    ),
  updateAdminBusinessFinancialConfig: (
    businessId: string,
    body: { commissionRate?: number | null; settlementConfig?: Record<string, any>; reason?: string },
    superAdmin = false
  ) =>
    apiRequest(
      `${superAdmin ? '/admin/superadmin' : '/admin'}/businesses/${encodeURIComponent(businessId)}/financial-config`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    ),
  getAdminCommissionDashboard: (params?: {
    startDate?: string;
    endDate?: string;
    businessId?: string;
    status?: string;
    search?: string;
    superAdmin?: boolean;
  }) => {
    const query = new URLSearchParams();
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);
    const qs = query.toString();
    const base = params?.superAdmin ? '/admin/superadmin/commissions/dashboard' : '/admin/commissions/dashboard';
    return apiRequest(`${base}${qs ? `?${qs}` : ''}`);
  },
  getAdminSettlementConfig: (superAdmin = false) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/config`),
  updateAdminSettlementConfig: (
    body: {
      configured?: boolean;
      minSettlementAmount?: number | null;
      settlementFrequency?: string | null;
      requireOrderCompleted?: boolean;
      refundHoldDays?: number | null;
      requireMerchantVerified?: boolean;
      requireSettlementAccountVerified?: boolean;
      settlementProviderMode?: string;
      razorpayRouteApproved?: boolean;
      reason?: string;
    },
    superAdmin = false
  ) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/config`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  getAdminSettlements: (params?: {
    businessId?: string;
    status?: string;
    reconciliationStatus?: string;
    startDate?: string;
    endDate?: string;
    q?: string;
    page?: number;
    limit?: number;
    superAdmin?: boolean;
  }) => {
    const query = new URLSearchParams();
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.status) query.set('status', params.status);
    if (params?.reconciliationStatus) query.set('reconciliationStatus', params.reconciliationStatus);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.q) query.set('q', params.q);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    const base = params?.superAdmin ? '/admin/superadmin/settlements' : '/admin/settlements';
    return apiRequest(`${base}${qs ? `?${qs}` : ''}`);
  },
  getAdminSettlementDetail: (settlementId: string, superAdmin = false) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/${encodeURIComponent(settlementId)}`),
  createAdminSettlement: (
    body: {
      businessId: string;
      orderIds?: string[];
      startDate?: string;
      endDate?: string;
      deductions?: Array<{ label: string; amount: number; reason?: string }>;
      notes?: string;
      initialStatus?: string;
      idempotencyKey?: string;
    },
    superAdmin = false
  ) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/settlements`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  reviewAdminSettlement: (
    settlementId: string,
    body: { action: 'under_review' | 'approve' | 'reject' | 'on_hold' | 'eligible'; reason?: string },
    superAdmin = false
  ) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/${encodeURIComponent(settlementId)}/review`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  initiateAdminSettlementPayout: (
    settlementId: string,
    body?: { idempotencyKey?: string; reason?: string; simulatedOutcome?: string },
    superAdmin = false
  ) =>
    apiRequest(
      `${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/${encodeURIComponent(settlementId)}/initiate-payout`,
      {
        method: 'POST',
        body: JSON.stringify(body || {}),
      }
    ),
  syncAdminSettlement: (settlementId: string, superAdmin = false) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/${encodeURIComponent(settlementId)}/sync`, {
      method: 'POST',
    }),
  reconcileAdminSettlement: (
    settlementId: string,
    body: {
      providerReference?: string;
      providerAmount?: number;
      providerOutcome?: string;
      note?: string;
    },
    superAdmin = false
  ) =>
    apiRequest(
      `${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/${encodeURIComponent(settlementId)}/reconcile`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  retryAdminSettlement: (
    settlementId: string,
    body?: { notes?: string; initialStatus?: string },
    superAdmin = false
  ) =>
    apiRequest(`${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/${encodeURIComponent(settlementId)}/retry`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),
  mockSettleAdminSettlement: (
    settlementId: string,
    body: {
      outcome: 'processed' | 'failed' | 'reversed' | 'amount_mismatch';
      amount?: number;
      reason?: string;
    },
    superAdmin = false
  ) =>
    apiRequest(
      `${superAdmin ? '/admin/superadmin' : '/admin'}/settlements/${encodeURIComponent(settlementId)}/mock-settle`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  downloadAdminSettlementsCsv: async (params?: {
    businessId?: string;
    status?: string;
    startDate?: string;
    endDate?: string;
    q?: string;
    superAdmin?: boolean;
  }): Promise<{ success: boolean; message?: string }> => {
    const query = new URLSearchParams();
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.status) query.set('status', params.status);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.q) query.set('q', params.q);
    const token = getToken();
    const qs = query.toString();
    const base = params?.superAdmin ? '/admin/superadmin/settlements/export' : '/admin/settlements/export';
    const res = await fetch(`${API_BASE}${base}${qs ? `?${qs}` : ''}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { success: false, message: errJson?.message || 'Export failed.' };
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `localhub-admin-settlements-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { success: true };
  },

  // Admin Financial Documents Management (Invoices, Receipts, Refund & Credit Notes)
  getAdminDocuments: (params?: {
    q?: string;
    documentType?: string;
    generationStatus?: string;
    paymentStatus?: string;
    businessId?: string;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.documentType && params.documentType !== 'all') query.set('documentType', params.documentType);
    if (params?.generationStatus && params.generationStatus !== 'all') {
      query.set('generationStatus', params.generationStatus);
    }
    if (params?.paymentStatus && params.paymentStatus !== 'all') query.set('paymentStatus', params.paymentStatus);
    if (params?.businessId) query.set('businessId', params.businessId);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/documents${qs ? `?${qs}` : ''}`);
  },
  getAdminDocumentConfig: () => apiRequest('/admin/documents/config'),
  updateAdminDocumentConfig: (body: {
    invoicePrefix?: string;
    receiptPrefix?: string;
    refundPrefix?: string;
    creditNotePrefix?: string;
    platformBrandName?: string;
    platformSupportEmail?: string;
  }) =>
    apiRequest('/admin/documents/config', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  downloadAdminDocumentPdf: (docId: string, fallbackName = 'localhub-document.pdf') =>
    downloadAuthenticatedPdf(
      `/admin/documents/${encodeURIComponent(docId)}/pdf`,
      fallbackName
    ),
  retryAdminDocument: (docId: string) =>
    apiRequest(`/admin/documents/${encodeURIComponent(docId)}/retry`, {
      method: 'POST',
    }),

  // SuperAdmin Reviews Management
  getSuperAdminReviews: (params?: {
    q?: string;
    rating?: string;
    businessId?: string;
    status?: string;
    reviewType?: string;
    verifiedPurchase?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.rating && params.rating !== 'all') query.set('rating', params.rating);
    if (params?.businessId && params.businessId !== 'all') query.set('businessId', params.businessId);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.reviewType && params.reviewType !== 'all') query.set('reviewType', params.reviewType);
    if (params?.verifiedPurchase && params.verifiedPurchase !== 'all') {
      query.set('verifiedPurchase', params.verifiedPurchase);
    }
    if (params?.range && params.range !== 'all') query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.sort) query.set('sort', params.sort);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/reviews${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminReviewDetail: (reviewId: string) =>
    apiRequest(`/admin/superadmin/reviews/${encodeURIComponent(reviewId)}`),
  moderateSuperAdminReview: (
    reviewId: string,
    body: { status: 'published' | 'hidden' | 'rejected' | 'flagged'; moderationCategory?: string; reason: string }
  ) =>
    apiRequest(`/admin/superadmin/reviews/${encodeURIComponent(reviewId)}/moderate`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  // SuperAdmin Disputes Management
  getSuperAdminDisputes: (params?: {
    q?: string;
    status?: string;
    category?: string;
    priority?: string;
    assignedAdmin?: string;
    businessId?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.category && params.category !== 'all') query.set('category', params.category);
    if (params?.priority && params.priority !== 'all') query.set('priority', params.priority);
    if (params?.assignedAdmin && params.assignedAdmin !== 'all') {
      query.set('assignedAdmin', params.assignedAdmin);
    }
    if (params?.businessId && params.businessId !== 'all') query.set('businessId', params.businessId);
    if (params?.range && params.range !== 'all') query.set('range', params.range);
    if (params?.startDate) query.set('startDate', params.startDate);
    if (params?.endDate) query.set('endDate', params.endDate);
    if (params?.sort) query.set('sort', params.sort);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/disputes${qs ? `?${qs}` : ''}`);
  },
  getSuperAdminDisputeDetail: (disputeId: string) =>
    apiRequest(`/admin/superadmin/disputes/${encodeURIComponent(disputeId)}`),
  assignSuperAdminDispute: (disputeId: string, assignedAdminId: string | null) =>
    apiRequest(`/admin/superadmin/disputes/${encodeURIComponent(disputeId)}/assign`, {
      method: 'POST',
      body: JSON.stringify({ assignedAdminId }),
    }),
  addSuperAdminDisputeNote: (disputeId: string, note: string) =>
    apiRequest(`/admin/superadmin/disputes/${encodeURIComponent(disputeId)}/notes`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),
  addSuperAdminDisputeFinding: (
    disputeId: string,
    body: { summary: string; visibility?: 'internal' | 'participants' }
  ) =>
    apiRequest(`/admin/superadmin/disputes/${encodeURIComponent(disputeId)}/findings`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  postSuperAdminDisputeMessage: (disputeId: string, body: { body: string }) =>
    apiRequest(`/admin/superadmin/disputes/${encodeURIComponent(disputeId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSuperAdminDisputeStatus: (
    disputeId: string,
    body: {
      status: string;
      reason?: string;
      notes?: string;
      priority?: string;
      resolutionOutcome?: string;
    }
  ) =>
    apiRequest(`/admin/superadmin/disputes/${encodeURIComponent(disputeId)}/status`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  initiateSuperAdminDisputeRefund: (
    disputeId: string,
    body: {
      mode?: 'initiate' | 'link_existing';
      existingRefundId?: string;
      requestedAmount?: number;
      reason?: string;
      explanation?: string;
    }
  ) =>
    apiRequest(`/admin/superadmin/disputes/${encodeURIComponent(disputeId)}/refund`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Customer & Merchant Dispute Participation
  createCustomerDispute: (body: {
    orderId: string;
    category: string;
    subject: string;
    description: string;
    priority?: string;
    attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
  }) =>
    apiRequest('/disputes', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getMyDisputes: (params?: { orderId?: string; status?: string; page?: number; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.orderId) query.set('orderId', params.orderId);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/disputes/my${qs ? `?${qs}` : ''}`);
  },
  getMerchantDisputes: (params?: { orderId?: string; status?: string; page?: number; limit?: number }) => {
    const query = new URLSearchParams();
    if (params?.orderId) query.set('orderId', params.orderId);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/disputes/merchant${qs ? `?${qs}` : ''}`);
  },
  getDisputeDetail: (disputeId: string) =>
    apiRequest(`/disputes/${encodeURIComponent(disputeId)}`),
  postDisputeMessage: (
    disputeId: string,
    body: {
      body: string;
      attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
    }
  ) =>
    apiRequest(`/disputes/${encodeURIComponent(disputeId)}/messages`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  openDisputeAttachment: async (
    disputeId: string,
    attachmentId: string,
    fileName = 'evidence',
    asSuperAdmin = false
  ) => {
    const token = getToken();
    const base = asSuperAdmin
      ? `${API_BASE}/admin/superadmin/disputes`
      : `${API_BASE}/disputes`;
    const res = await fetch(
      `${base}/${encodeURIComponent(disputeId)}/attachments/${encodeURIComponent(attachmentId)}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { success: false, message: errJson?.message || 'Failed to open attachment.' };
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    return { success: true };
  },

  // SuperAdmin Delivery Settings Management
  getSuperAdminDeliverySettings: () =>
    apiRequest('/admin/superadmin/delivery/settings'),
  updateSuperAdminDeliverySettings: (body: {
    platformDeliveryEnabled?: boolean;
    pickupEnabled?: boolean;
    merchantDeliveryEnabled?: boolean;
    thirdPartyDeliveryEnabled?: boolean;
    enforceGlobalServiceAreas?: boolean;
    defaultDeliveryCharge?: number | null;
    minOrderAmountForDelivery?: number;
    freeDeliveryThreshold?: number | null;
    defaultEstimatedTimeMin?: number | null;
    defaultEstimatedTimeMax?: number | null;
    maxDeliveryDistanceKm?: number | null;
    reason?: string;
  }) =>
    apiRequest('/admin/superadmin/delivery/settings', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  getSuperAdminDeliveryZones: (params?: {
    q?: string;
    scope?: string;
    businessId?: string;
    zoneType?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.scope && params.scope !== 'all') query.set('scope', params.scope);
    if (params?.businessId && params.businessId !== 'all') query.set('businessId', params.businessId);
    if (params?.zoneType && params.zoneType !== 'all') query.set('zoneType', params.zoneType);
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/delivery/zones${qs ? `?${qs}` : ''}`);
  },
  createSuperAdminDeliveryZone: (body: Record<string, any>) =>
    apiRequest('/admin/superadmin/delivery/zones', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSuperAdminDeliveryZone: (zoneId: string, body: Record<string, any>) =>
    apiRequest(`/admin/superadmin/delivery/zones/${encodeURIComponent(zoneId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  toggleSuperAdminDeliveryZone: (
    zoneId: string,
    body?: { isActive?: boolean; reason?: string }
  ) =>
    apiRequest(`/admin/superadmin/delivery/zones/${encodeURIComponent(zoneId)}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify(body || {}),
    }),
  deleteSuperAdminDeliveryZone: (zoneId: string) =>
    apiRequest(`/admin/superadmin/delivery/zones/${encodeURIComponent(zoneId)}`, {
      method: 'DELETE',
    }),
  getSuperAdminMerchantDeliveryConfigs: (params?: {
    q?: string;
    deliveryAvailable?: string;
    pickupAvailable?: string;
    thirdPartyEnabled?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.deliveryAvailable && params.deliveryAvailable !== 'all') {
      query.set('deliveryAvailable', params.deliveryAvailable);
    }
    if (params?.pickupAvailable && params.pickupAvailable !== 'all') {
      query.set('pickupAvailable', params.pickupAvailable);
    }
    if (params?.thirdPartyEnabled && params.thirdPartyEnabled !== 'all') {
      query.set('thirdPartyEnabled', params.thirdPartyEnabled);
    }
    if (params?.status && params.status !== 'all') query.set('status', params.status);
    if (params?.page) query.set('page', String(params.page));
    if (params?.limit) query.set('limit', String(params.limit));
    const qs = query.toString();
    return apiRequest(`/admin/superadmin/delivery/merchants${qs ? `?${qs}` : ''}`);
  },
  updateSuperAdminMerchantDeliveryConfig: (
    businessId: string,
    body: {
      deliveryAvailable?: boolean;
      pickupAvailable?: boolean;
      enforceZones?: boolean;
      usePlatformDefaults?: boolean;
      defaultDeliveryFee?: number;
      freeDeliveryThreshold?: number | null;
      minOrderAmount?: number;
      estimatedTimeMin?: number | null;
      estimatedTimeMax?: number | null;
      thirdPartyDeliveryEnabled?: boolean;
      reason: string;
    }
  ) =>
    apiRequest(`/admin/superadmin/delivery/merchants/${encodeURIComponent(businessId)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),

  // SuperAdmin Reports & Audit Logs
  getSuperAdminReportsOverview: (params?: Record<string, any>) => {
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const qStr = qs.toString();
    return apiRequest(`/admin/superadmin/reports/overview${qStr ? `?${qStr}` : ''}`);
  },
  getSuperAdminSalesReport: (params?: Record<string, any>) => {
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const qStr = qs.toString();
    return apiRequest(`/admin/superadmin/reports/sales${qStr ? `?${qStr}` : ''}`);
  },
  getSuperAdminFinancialReport: (params?: Record<string, any>) => {
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const qStr = qs.toString();
    return apiRequest(`/admin/superadmin/reports/financial${qStr ? `?${qStr}` : ''}`);
  },
  getSuperAdminProductsReport: (params?: Record<string, any>) => {
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const qStr = qs.toString();
    return apiRequest(`/admin/superadmin/reports/products${qStr ? `?${qStr}` : ''}`);
  },
  getSuperAdminMerchantsReport: (params?: Record<string, any>) => {
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const qStr = qs.toString();
    return apiRequest(`/admin/superadmin/reports/merchants${qStr ? `?${qStr}` : ''}`);
  },
  exportSuperAdminReportCsv: async (params?: Record<string, any>) => {
    const token = getToken();
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const qStr = qs.toString();
    const res = await fetch(
      `${API_BASE}/admin/superadmin/reports/export${qStr ? `?${qStr}` : ''}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { success: false, message: errJson?.message || 'Report CSV export failed.' };
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `localhub-report-${params?.section || 'sales'}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { success: true };
  },
  getSuperAdminAuditLogs: (params?: {
    q?: string;
    action?: string;
    targetType?: string;
    actorId?: string;
    correlationId?: string;
    range?: string;
    startDate?: string;
    endDate?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const qStr = qs.toString();
    return apiRequest(`/admin/superadmin/audit-logs${qStr ? `?${qStr}` : ''}`);
  },
  getSuperAdminAuditLogDetail: (id: string) =>
    apiRequest(`/admin/superadmin/audit-logs/${encodeURIComponent(id)}`),
  exportSuperAdminAuditLogsCsv: async (params?: Record<string, any>) => {
    const token = getToken();
    const qs = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') qs.set(k, String(v));
    });
    const qStr = qs.toString();
    const res = await fetch(
      `${API_BASE}/admin/superadmin/audit-logs/export${qStr ? `?${qStr}` : ''}`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      return { success: false, message: errJson?.message || 'Audit logs export failed.' };
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `localhub-audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { success: true };
  },
  getSuperAdminPlatformSettings: () => apiRequest('/admin/superadmin/settings'),
  updateSuperAdminPlatformSettingsSection: (section: string, data: Record<string, any>) =>
    apiRequest(`/admin/superadmin/settings/${encodeURIComponent(section)}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  resetSuperAdminPlatformSettingsSection: (section: string, reason?: string) =>
    apiRequest('/admin/superadmin/settings/reset', {
      method: 'POST',
      body: JSON.stringify({ section, reason }),
    }),
  sendSuperAdminTestEmail: (recipientEmail?: string) =>
    apiRequest('/admin/superadmin/settings/test-email', {
      method: 'POST',
      body: JSON.stringify({ recipientEmail }),
    }),
};

export const platformApi = {
  getPublicSettings: () => apiRequest('/platform/public-settings'),
};
