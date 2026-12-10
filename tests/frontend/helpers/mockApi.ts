import { vi } from 'vitest';
import type { User } from '../../../src/types/index.js';

export function makeMockJwt(payload: Record<string, any> = {}): string {
  const encode = (obj: Record<string, any>) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const header = encode({ alg: 'HS256', typ: 'JWT' });
  const body = encode({
    id: payload.id || 'user-1',
    role: payload.role || 'customer',
    type: 'access',
    tokenVersion: 0,
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...payload,
  });
  return `${header}.${body}.mock-signature`;
}

function buildDefaultImpls(): Record<string, (...args: any[]) => any> {
  return {
    getPublicSettings: async () => ({
      success: true,
      data: {
        platformName: 'LocalHub',
        supportEmail: 'support@localhub.test',
        maintenanceMode: false,
        allowNewRegistrations: true,
        allowMerchantOnboarding: true,
        marketplaceConfig: {
          allowCustomerRegistrations: true,
          allowMerchantRegistrations: true,
          allowCustomerReviews: true,
          allowProductReviews: true,
          allowNewBusinessListings: true,
          maxCartItemsPerOrder: 100,
          enableOffersAndCoupons: true,
        },
        loyaltyConfig: {
          loyaltyEnabled: true,
          referralEnabled: true,
          pointsPerInr: 1,
          pointsToInrRate: 1,
        },
      },
    }),
    getMe: async () => ({ success: false, message: 'Not authenticated' }),
    login: async () => ({ success: false, message: 'Invalid credentials' }),
    register: async () => ({ success: true, data: {} }),
    acceptPolicies: async () => ({ success: true, data: {} }),
    logout: async () => ({ success: true }),
    getNotifications: async () => ({ success: true, data: { notifications: [], unreadCount: 0 } }),
    getAuthTokenForStream: () => null,
    getCart: async () => ({
      success: true,
      data: { items: [], subtotal: 0, discount: 0, taxAmount: 0, taxConfigured: false },
    }),
    syncGuestCart: async () => ({
      success: true,
      data: { items: [], subtotal: 0, discount: 0, taxAmount: 0, taxConfigured: false },
    }),
    validateCartPricing: async () => ({
      success: true,
      data: {
        items: [],
        subtotal: 0,
        discount: 0,
        taxAmount: 0,
        taxConfigured: false,
        priceChanges: [],
        unavailableItems: [],
        hasSuspendedMerchant: false,
      },
    }),
    addCartItem: async () => ({ success: true, data: { items: [] } }),
    updateCartItem: async () => ({ success: true, data: { items: [] } }),
    removeCartItem: async () => ({ success: true, data: { items: [] } }),
    setCartCoupon: async () => ({ success: true, data: { items: [] } }),
    clearServerCart: async () => ({ success: true }),
    validateCoupon: async () => ({ success: false, message: 'Invalid coupon code.' }),
    getWishlist: async () => ({ success: true, data: [] }),
    getRecentlyViewed: async () => ({ success: true, data: [] }),
    lookupProductsByIds: async () => ({ success: true, data: [] }),
    getCategories: async () => ({ success: true, data: [] }),
    getBusinesses: async () => ({ success: true, data: [] }),
    getBusinessById: async () => ({ success: false, message: 'Not found' }),
    getMyBusiness: async () => ({ success: true, data: null }),
    getMyBusinesses: async () => ({ success: true, data: [] }),
    getMarketplaceProducts: async () => ({
      success: true,
      data: [],
      total: 0,
      totalPages: 0,
      facets: { categories: [], businesses: [], priceRange: { min: 0, max: 0 } },
    }),
    getProductSuggestions: async () => ({
      success: true,
      data: { products: [], categories: [], businesses: [] },
    }),
    getAddresses: async () => ({ success: true, data: [] }),
    getPaymentConfigStatus: async () => ({ success: true, data: { onlineEnabled: false } }),
    checkDeliveryAvailability: async () => ({
      success: true,
      data: {
        deliverable: true,
        deliveryType: 'pickup',
        deliveryFee: 0,
        minimumOrder: { met: true, minimumAmount: 0, shortfall: 0 },
      },
    }),
    getCheckoutQuote: async () => ({
      success: true,
      data: {
        subtotal: 500,
        discount: 0,
        deliveryFee: 0,
        taxAmount: 0,
        taxConfigured: false,
        totalAmount: 500,
        appliedCoupon: null,
        paymentOptions: {
          pay_at_store: { eligible: true },
          cod: { eligible: true },
          online: { eligible: false },
        },
      },
    }),
    checkoutOrder: async () => ({ success: false, message: 'Checkout mock not configured' }),
    getOffersByBusiness: async () => ({ success: true, data: [] }),
    getAvailableCouponsAndCampaigns: async () => ({
      success: true,
      data: { coupons: [], campaigns: [] },
    }),
    getActiveOffers: async () => ({ success: true, data: [] }),
    getLoyaltySummary: async () => ({
      success: true,
      data: {
        account: {
          availablePoints: 0,
          lifetimeEarned: 0,
          lifetimeRedeemed: 0,
          referralCode: 'REF-USER-1',
        },
        tier: { current: { name: 'Bronze', badgeColor: '#d97706', multiplier: 1 } },
        programConfig: {
          loyaltyEnabled: true,
          referralEnabled: true,
          minRedemptionPoints: 50,
          pointsToInrRate: 1,
        },
        expiry: { pointsExpiringSoon: 0, nextExpiryDate: null },
        redemptions: [],
      },
    }),
    getLoyaltyRewards: async () => ({ success: true, data: [] }),
    getMyReferrals: async () => ({
      success: true,
      data: { referralCode: 'REF-USER-1', referrals: [], totalEarned: 0 },
    }),
    estimateOrderLoyaltyPoints: async () => ({
      success: true,
      data: { estimatedPoints: 10, tierName: 'Bronze' },
    }),
    getMyOrders: async () => ({
      success: true,
      data: [],
      pagination: { total: 0, page: 1, limit: 10, totalPages: 1, hasNextPage: false, hasPrevPage: false },
    }),
    getOrderById: async () => ({ success: false, message: 'Order not found' }),
    getOrderTracking: async () => ({ success: true, data: null }),
    getOrderDocuments: async () => ({
      success: true,
      data: {
        documents: [],
        orderNumber: '',
        eligibility: {
          invoiceAvailable: false,
          receiptAvailable: false,
          receiptUnavailableReason: '',
          hasPendingUnsettledRefund: false,
        },
      },
    }),
    getOrderMessages: async () => ({ success: true, data: { conversation: null, messages: [] } }),
    getBusinessAnalytics: async () => ({
      success: true,
      data: {
        summary: {
          totalRevenue: 0,
          avgOrderValue: 0,
          totalOrders: 0,
          pendingOrdersCount: 0,
          completedOrdersCount: 0,
          cancelledOrdersCount: 0,
          rejectedOrdersCount: 0,
          totalProducts: 0,
          activeProducts: 0,
          lowStockProducts: 0,
          outOfStockProducts: 0,
          averageProductRating: null,
          productRatingCount: 0,
          periodRevenue: 0,
        },
        dailyTrends: [],
        popularProducts: [],
        statusDistribution: [],
        inventoryAlerts: { lowStockItems: [], outOfStockItems: [] },
      },
    }),
    getBusinessOrders: async () => ({ success: true, data: [] }),
    getMerchantEarningsSummary: async () => ({ success: false }),
    getSuperAdminOverview: async () => ({ success: false, message: 'No overview' }),
    getSuperAdminTrends: async () => ({
      success: true,
      data: { ordersAndRevenue: [], userGrowth: [] },
    }),
    getSuperAdminActivity: async () => ({
      success: true,
      data: {
        recentOrders: { items: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } },
        pendingApprovals: { items: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } },
        recentPayments: { items: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } },
        recentCustomers: { items: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } },
        recentMerchants: { items: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } },
        recentPlatformActivity: { items: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 1 } },
      },
    }),
    getAdminAnalytics: async () => ({ success: true, data: {} }),
  };
}

const stubs: Record<string, ReturnType<typeof vi.fn>> = {};
const initialImpls = buildDefaultImpls();

export const mockApi: Record<string, ReturnType<typeof vi.fn>> = new Proxy(stubs, {
  get(target, prop: string | symbol) {
    if (typeof prop !== 'string') return undefined;
    if (!target[prop]) {
      target[prop] = vi.fn(initialImpls[prop] ?? (async () => ({ success: true, data: [] })));
    }
    return target[prop];
  },
});

export function resetMockApi() {
  const defaults = buildDefaultImpls();
  Object.keys(stubs).forEach(key => {
    if (defaults[key]) {
      stubs[key].mockReset();
      stubs[key].mockImplementation(defaults[key]);
    } else {
      stubs[key].mockReset();
      stubs[key].mockResolvedValue({ success: true, data: [] });
    }
  });
}

export const mockSetAuthTokens = vi.fn();
export const mockClearAuthTokens = vi.fn();

export function createApiModuleMock() {
  return {
    API_BASE: '/api',
    setAuthTokens: mockSetAuthTokens,
    clearAuthTokens: mockClearAuthTokens,
    uploadMultipartAuthenticated: vi.fn(async () => ({ success: true, data: {} })),
    apiRequest: vi.fn(async () => ({ success: true, data: {} })),
    api: mockApi,
    platformApi: mockApi,
  };
}

export function seedLocalUserSession(
  user: Partial<User> & { _id: string; email: string; role: User['role']; name: string }
): User {
  const now = new Date().toISOString();
  const fullUser: User = {
    favorites: [],
    status: 'active',
    createdAt: now,
    updatedAt: now,
    ...user,
  };
  const token = makeMockJwt({ id: fullUser._id, role: fullUser.role });
  localStorage.setItem('localhub_token', token);
  localStorage.setItem('localhub_refresh_token', makeMockJwt({ id: fullUser._id, type: 'refresh' }));
  mockApi.getMe.mockResolvedValue({ success: true, data: fullUser });
  return fullUser;
}
