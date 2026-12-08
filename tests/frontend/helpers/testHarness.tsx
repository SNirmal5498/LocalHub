import React from 'react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { render } from '@testing-library/react';
import { ThemeProvider } from '../../../src/context/ThemeContext.js';
import { PlatformSettingsProvider } from '../../../src/context/PlatformSettingsContext.js';
import { AuthProvider } from '../../../src/context/AuthContext.js';
import { CartProvider } from '../../../src/context/CartContext.js';
import { NotificationProvider } from '../../../src/context/NotificationContext.js';
import { WishlistProvider } from '../../../src/context/WishlistContext.js';
import { RecentlyViewedProvider } from '../../../src/context/RecentlyViewedContext.js';
import type { Business, Product } from '../../../src/types/index.js';

export const AllTestProviders: React.FC<{
  children: React.ReactNode;
  initialEntries?: string[];
}> = ({ children, initialEntries = ['/'] }) => (
  <ThemeProvider>
    <PlatformSettingsProvider>
      <AuthProvider>
        <CartProvider>
          <NotificationProvider>
            <MemoryRouter initialEntries={initialEntries}>
              <WishlistProvider>
                <RecentlyViewedProvider>{children}</RecentlyViewedProvider>
              </WishlistProvider>
            </MemoryRouter>
          </NotificationProvider>
        </CartProvider>
      </AuthProvider>
    </PlatformSettingsProvider>
  </ThemeProvider>
);

export function renderWithProviders(
  ui: React.ReactElement,
  options: { initialEntries?: string[]; routePath?: string } = {}
) {
  const content = options.routePath ? (
    <Routes>
      <Route path={options.routePath} element={ui} />
    </Routes>
  ) : (
    ui
  );
  return render(
    <AllTestProviders initialEntries={options.initialEntries}>{content}</AllTestProviders>
  );
}

export function renderWithOutletContext(
  ui: React.ReactElement,
  outletContext: Record<string, any>
) {
  return render(
    <AllTestProviders>
      <Routes>
        <Route element={<Outlet context={outletContext} />}>
          <Route path="/" element={ui} />
        </Route>
      </Routes>
    </AllTestProviders>
  );
}

export function makeSampleBusiness(overrides: Partial<Business> = {}): Business {
  const defaultDay = { open: '09:00', close: '21:00', isClosed: false };
  return {
    _id: 'biz-1',
    owner: 'owner-1',
    name: 'Sunrise Artisan Bakery',
    slug: 'sunrise-artisan-bakery',
    category: 'Bakery & Cafe',
    phone: '+91 98765 43210',
    email: 'hello@sunrisebakery.test',
    address: '42 Market Street',
    city: 'Pune',
    state: 'Maharashtra',
    postalCode: '411001',
    openingHours: {
      monday: defaultDay,
      tuesday: defaultDay,
      wednesday: defaultDay,
      thursday: defaultDay,
      friday: defaultDay,
      saturday: defaultDay,
      sunday: defaultDay,
    },
    status: 'active',
    rating: 4.8,
    reviewCount: 24,
    pickupAvailable: true,
    deliveryAvailable: false,
    isOpen: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export function makeSampleSuperAdminOverview(overrides: Record<string, any> = {}) {
  return {
    dateRange: { isAllTime: true },
    kpis: {
      totalCustomers: 120,
      allTimeCustomers: 120,
      totalMerchants: 18,
      allTimeMerchants: 18,
      totalApprovedBusinesses: 15,
      totalBusinesses: 18,
      suspendedBusinesses: 1,
      pendingBusinessApprovals: 2,
      allTimePendingBusinessApprovals: 2,
      totalProducts: 340,
      activeProducts: 310,
      totalOrders: 210,
      completedOrders: 190,
      pendingOrders: 12,
      cancelledOrders: 8,
      totalGmv: 250000,
      platformCommissionEarned: 25000,
      pendingMerchantSettlements: 8500,
      allTimePendingSettlementBatchesCount: 0,
      allTimePendingSettlementBatchesAmount: 0,
      totalUsers: 140,
      ...(overrides.kpis || {}),
    },
    charts: {
      orderStatusDistribution: [],
      paymentMethodBreakdown: [],
      categoriesDistribution: [],
      ...(overrides.charts || {}),
    },
    topBusinesses: [],
    bestSellingProducts: [],
    ...overrides,
  };
}

export function makeSampleProduct(overrides: Partial<Product> = {}): Product {
  return {
    _id: 'prod-1',
    business: 'biz-1',
    businessName: 'Sunrise Artisan Bakery',
    name: 'Sourdough Country Loaf',
    description: 'Naturally leavened 24-hour fermented loaf.',
    price: 250,
    category: 'Bakery & Cafe',
    stock: 15,
    trackInventory: true,
    isAvailable: true,
    rating: 4.9,
    reviewCount: 12,
    images: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}
