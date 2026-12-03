const API_BASE = '/api';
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

export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<{
  success: boolean;
  data?: T;
  message?: string;
  count?: number;
  total?: number;
  totalPages?: number;
  page?: number;
  limit?: number;
  sort?: string;
  facets?: any;
  aborted?: boolean;
  unreadCount?: number;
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

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || `Request failed with status ${res.status}`);
    }
    return data;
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
  getProductById: (id: string) => apiRequest(`/products/${id}`),
  createProduct: (body: any) => apiRequest('/products', { method: 'POST', body: JSON.stringify(body) }),
  updateProduct: (id: string, body: any) => apiRequest(`/products/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteProduct: (id: string) => apiRequest(`/products/${id}`, { method: 'DELETE' }),
  addProductVariant: (productId: string, body: any) =>
    apiRequest(`/products/${productId}/variants`, { method: 'POST', body: JSON.stringify(body) }),
  updateProductVariant: (productId: string, variantId: string, body: any) =>
    apiRequest(`/products/${productId}/variants/${variantId}`, { method: 'PUT', body: JSON.stringify(body) }),
  toggleProductVariant: (productId: string, variantId: string, isActive?: boolean) =>
    apiRequest(`/products/${productId}/variants/${variantId}/toggle`, {
      method: 'PATCH',
      body: JSON.stringify(isActive === undefined ? {} : { isActive }),
    }),
  deleteProductVariant: (productId: string, variantId: string) =>
    apiRequest(`/products/${productId}/variants/${variantId}`, { method: 'DELETE' }),

  // Services
  getServicesByBusiness: (businessId: string) => apiRequest(`/services/business/${businessId}`),
  createService: (body: any) => apiRequest('/services', { method: 'POST', body: JSON.stringify(body) }),
  updateService: (id: string, body: any) => apiRequest(`/services/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteService: (id: string) => apiRequest(`/services/${id}`, { method: 'DELETE' }),

  // Offers
  getActiveOffers: (params?: { limit?: number }) => {
    const qs = params?.limit ? `?limit=${params.limit}` : '';
    return apiRequest(`/offers${qs}`);
  },
  getOffersByBusiness: (businessId: string) => apiRequest(`/offers/business/${businessId}`),
  createOffer: (body: any) => apiRequest('/offers', { method: 'POST', body: JSON.stringify(body) }),
  updateOffer: (id: string, body: any) => apiRequest(`/offers/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteOffer: (id: string) => apiRequest(`/offers/${id}`, { method: 'DELETE' }),
  validateCoupon: (businessId: string, couponCode: string, subtotal: number) =>
    apiRequest('/offers/validate', {
      method: 'POST',
      body: JSON.stringify({ businessId, couponCode, subtotal }),
    }),

  // Orders
  createOrder: (body: any) => apiRequest('/orders', { method: 'POST', body: JSON.stringify(body) }),
  getMyOrders: () => apiRequest('/orders/my-orders'),
  getMerchantOrders: (params?: { status?: string; businessId?: string }) => {
    const query = new URLSearchParams();
    if (params?.status) query.set('status', params.status);
    if (params?.businessId) query.set('businessId', params.businessId);
    const qs = query.toString();
    return apiRequest(`/orders/merchant${qs ? `?${qs}` : ''}`);
  },
  getBusinessOrders: (businessId: string, status?: string) => {
    const qs = status ? `?status=${status}` : '';
    return apiRequest(`/orders/business/${businessId}${qs}`);
  },
  getOrderById: (id: string) => apiRequest(`/orders/${id}`),
  updateOrderStatus: (id: string, status: string, reason?: string) =>
    apiRequest(`/orders/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify(reason ? { status, reason } : { status }),
    }),
  confirmOrderPayment: (id: string) =>
    apiRequest(`/orders/${id}/payment`, {
      method: 'PUT',
      body: JSON.stringify({ paymentStatus: 'paid', confirmed: true }),
    }),
  cancelOrder: (id: string) =>
    apiRequest(`/orders/${id}/cancel`, { method: 'POST' }),

  // Reviews
  getReviewsByBusiness: (businessId: string, params?: { limit?: number; page?: number }) => {
    const query = new URLSearchParams();
    if (params?.limit !== undefined) query.set('limit', String(params.limit));
    if (params?.page !== undefined) query.set('page', String(params.page));
    const qs = query.toString();
    return apiRequest(`/reviews/business/${encodeURIComponent(businessId)}${qs ? `?${qs}` : ''}`);
  },
  createReview: (body: any) => apiRequest('/reviews', { method: 'POST', body: JSON.stringify(body) }),
  updateReview: (id: string, body: any) => apiRequest(`/reviews/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteReview: (id: string) => apiRequest(`/reviews/${id}`, { method: 'DELETE' }),
  respondToReview: (id: string, response: string) =>
    apiRequest(`/reviews/${id}/respond`, { method: 'POST', body: JSON.stringify({ response }) }),

  // Favorites
  getFavorites: () => apiRequest('/favorites'),
  addFavorite: (businessId: string) => apiRequest(`/favorites/${businessId}`, { method: 'POST' }),
  removeFavorite: (businessId: string) => apiRequest(`/favorites/${businessId}`, { method: 'DELETE' }),

  // Analytics
  getBusinessAnalytics: (businessId: string) => apiRequest(`/analytics/business/${businessId}`),

  // Notifications
  getNotifications: () => apiRequest('/notifications'),
  markNotificationRead: (id: string) => apiRequest(`/notifications/${id}/read`, { method: 'PUT' }),
  markAllNotificationsRead: () => apiRequest('/notifications/read-all', { method: 'PUT' }),

  // Messages
  sendMessage: (body: any) => apiRequest('/messages', { method: 'POST', body: JSON.stringify(body) }),
  sendSupportMessage: (body: any) => apiRequest('/messages/support', { method: 'POST', body: JSON.stringify(body) }),
  getBusinessMessages: (businessId: string) => apiRequest(`/messages/business/${businessId}`),
  markMessageRead: (id: string) => apiRequest(`/messages/${id}/read`, { method: 'PUT' }),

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
  getAdminOrders: (params?: { q?: string; status?: string; range?: string }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status) query.set('status', params.status);
    if (params?.range) query.set('range', params.range);
    const qs = query.toString();
    return apiRequest(`/admin/orders${qs ? `?${qs}` : ''}`);
  },
  getAdminReviews: (params?: { q?: string; status?: string; rating?: number | string }) => {
    const query = new URLSearchParams();
    if (params?.q) query.set('q', params.q);
    if (params?.status) query.set('status', params.status);
    if (params?.rating !== undefined) query.set('rating', String(params.rating));
    const qs = query.toString();
    return apiRequest(`/admin/reviews${qs ? `?${qs}` : ''}`);
  },
  moderateAdminReview: (id: string, status: string, reason?: string) =>
    apiRequest(`/admin/reviews/${id}/moderate`, {
      method: 'PUT',
      body: JSON.stringify({ status, reason }),
    }),
  deleteAdminReview: (id: string) =>
    apiRequest(`/admin/reviews/${id}`, { method: 'DELETE' }),
  getAdminSettings: () => apiRequest('/admin/settings'),
  updateAdminSettings: (body: any) =>
    apiRequest('/admin/settings', { method: 'PUT', body: JSON.stringify(body) }),
  getAdminAuditLogs: () => apiRequest('/admin/audit-logs'),
};
