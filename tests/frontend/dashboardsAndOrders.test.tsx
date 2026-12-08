import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/api.js', async () => {
  const m = await import('./helpers/mockApi.js');
  return m.createApiModuleMock();
});

import { CustomerOrdersPage } from '../../src/pages/CustomerOrdersPage.js';
import { CustomerOrderDetailPage } from '../../src/pages/CustomerOrderDetailPage.js';
import { CustomerRewardsReferralsPage } from '../../src/pages/CustomerRewardsReferralsPage.js';
import { BusinessDashboardPage } from '../../src/pages/business/BusinessDashboardPage.js';
import { AdminDashboardPage } from '../../src/pages/admin/AdminDashboardPage.js';
import { mockApi, resetMockApi, seedLocalUserSession } from './helpers/mockApi.js';
import {
  makeSampleBusiness,
  makeSampleSuperAdminOverview,
  renderWithOutletContext,
  renderWithProviders,
} from './helpers/testHarness.js';

describe('Frontend Dashboards, Order History & Order Detail Workflows', () => {
  beforeEach(() => {
    resetMockApi();
  });

  describe('Customer Orders, Rewards Dashboard & Order Detail', () => {
    const sampleOrder = {
      _id: 'ord-101',
      orderNumber: 'LH-101',
      customer: 'cust-1',
      customerName: 'Asha Mehta',
      business: 'biz-1',
      businessName: 'Sunrise Artisan Bakery',
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      paymentStatus: 'pending',
      orderStatus: 'Accepted',
      totalAmount: 500,
      subtotal: 500,
      discountAmount: 0,
      deliveryFee: 0,
      taxAmount: 0,
      items: [
        {
          product: 'prod-1',
          name: 'Sourdough Country Loaf',
          price: 250,
          quantity: 2,
          image: '',
        },
      ],
      statusHistory: [{ status: 'Pending', timestamp: new Date().toISOString() }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    it('renders loading, populated order list, empty state, and error recovery on CustomerOrdersPage', async () => {
      seedLocalUserSession({
        _id: 'cust-1',
        name: 'Asha Mehta',
        email: 'asha@example.com',
        role: 'customer',
      });

      mockApi.getMyOrders.mockResolvedValueOnce({
        success: true,
        data: [sampleOrder],
        pagination: { total: 1, page: 1, limit: 10, totalPages: 1, hasNextPage: false, hasPrevPage: false },
      });

      const user = userEvent.setup();
      renderWithProviders(<CustomerOrdersPage />, { initialEntries: ['/customer/orders'] });

      expect(screen.getByText('Loading your orders...')).toBeInTheDocument();
      expect(await screen.findByText('#LH-101')).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Sunrise Artisan Bakery' })
      ).toBeInTheDocument();

      // Filtering updates query and shows empty message
      mockApi.getMyOrders.mockResolvedValueOnce({
        success: true,
        data: [],
        pagination: { total: 0, page: 1, limit: 10, totalPages: 1, hasNextPage: false, hasPrevPage: false },
      });
      await user.selectOptions(screen.getByLabelText('Filter by order status'), 'Delivered');
      expect(await screen.findByText('No matching orders found')).toBeInTheDocument();

      // Error banner & Retry button
      mockApi.getMyOrders.mockResolvedValueOnce({
        success: false,
        message: 'Failed to reach order service.',
      });
      renderWithProviders(<CustomerOrdersPage />, { initialEntries: ['/customer/orders'] });
      expect(await screen.findByText('Failed to reach order service.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    });

    it('renders order details & ordered items and handles unauthorized/missing orders on CustomerOrderDetailPage', async () => {
      seedLocalUserSession({
        _id: 'cust-1',
        name: 'Asha Mehta',
        email: 'asha@example.com',
        role: 'customer',
      });

      mockApi.getOrderById.mockResolvedValueOnce({ success: true, data: sampleOrder });
      renderWithProviders(<CustomerOrderDetailPage />, {
        initialEntries: ['/customer/orders/ord-101'],
        routePath: '/customer/orders/:id',
      });

      expect(await screen.findByText('Live Order Status')).toBeInTheDocument();
      expect(screen.getAllByText(/ORDER #LH-101/i).length).toBeGreaterThan(0);
      expect(
        screen.getByRole('heading', { name: 'Sourdough Country Loaf' })
      ).toBeInTheDocument();

      mockApi.getOrderById.mockResolvedValueOnce({
        success: false,
        status: 403,
        message: 'You do not have permission to view this receipt.',
      });
      renderWithProviders(<CustomerOrderDetailPage />, {
        initialEntries: ['/customer/orders/ord-999'],
        routePath: '/customer/orders/:id',
      });

      expect(await screen.findByText('Unauthorized to view this order')).toBeInTheDocument();
      expect(screen.getByText('You do not have permission to view this receipt.')).toBeInTheDocument();
    });

    it('renders customer loyalty & referral overview dashboard metrics', async () => {
      seedLocalUserSession({
        _id: 'cust-1',
        name: 'Asha Mehta',
        email: 'asha@example.com',
        role: 'customer',
      });
      mockApi.getLoyaltySummary.mockResolvedValue({
        success: true,
        data: {
          account: {
            availablePoints: 1250,
            lifetimeEarned: 1500,
            lifetimeRedeemed: 250,
            referralCode: 'REF-ASHA-77',
          },
          tier: { current: { name: 'Silver', badgeColor: '#64748b', multiplier: 1.25 } },
          programConfig: {
            loyaltyEnabled: true,
            referralEnabled: true,
            minRedemptionPoints: 50,
            pointsToInrRate: 1,
          },
          expiry: { pointsExpiringSoon: 0, nextExpiryDate: null },
          redemptions: [],
        },
      });
      mockApi.getLoyaltyRewards.mockResolvedValue({
        success: true,
        data: [
          {
            _id: 'rew-1',
            title: '₹100 Instant Discount',
            description: 'Redeem at checkout',
            pointsCost: 100,
            discountValue: 100,
            discountType: 'fixed',
            isActive: true,
          },
        ],
      });

      renderWithProviders(<CustomerRewardsReferralsPage />, {
        initialEntries: ['/customer/rewards'],
      });

      expect(await screen.findByText('Rewards & Referrals')).toBeInTheDocument();
      expect(await screen.findByText('1,250')).toBeInTheDocument();
    });
  });

  describe('BusinessDashboardPage', () => {
    it('renders KPI summary for active storefronts, locks pending stores, and handles API errors', async () => {
      seedLocalUserSession({
        _id: 'owner-1',
        name: 'Rohan Merchant',
        email: 'rohan@bakery.test',
        role: 'business_owner',
      });

      // Pending store displays dashboard lock
      const pendingBiz = makeSampleBusiness({ name: 'Pending Cafe', status: 'pending' });
      const { unmount } = renderWithOutletContext(<BusinessDashboardPage />, { business: pendingBiz });
      expect(await screen.findByText('Pending Cafe Dashboard Locked')).toBeInTheDocument();
      unmount();

      // Active store renders KPIs & range switch
      const activeBiz = makeSampleBusiness({ _id: 'biz-1', name: 'Sunrise Bakery', status: 'active' });
      mockApi.getBusinessAnalytics.mockResolvedValue({
        success: true,
        data: {
          summary: {
            totalRevenue: 45200,
            avgOrderValue: 452,
            totalOrders: 100,
            pendingOrdersCount: 4,
            completedOrdersCount: 92,
            cancelledOrdersCount: 3,
            rejectedOrdersCount: 1,
            totalProducts: 18,
            activeProducts: 16,
            lowStockProducts: 2,
            outOfStockProducts: 1,
            averageProductRating: 4.7,
            productRatingCount: 40,
            periodRevenue: 12000,
          },
          dailyTrends: [],
          popularProducts: [],
          statusDistribution: [],
          inventoryAlerts: { lowStockItems: [], outOfStockItems: [] },
        },
      });
      mockApi.getBusinessOrders.mockResolvedValue({ success: true, data: [] });

      renderWithOutletContext(<BusinessDashboardPage />, { business: activeBiz });

      expect(await screen.findByText('Sunrise Bakery Overview')).toBeInTheDocument();
      expect(screen.getByText('Total Completed Sales')).toBeInTheDocument();
      expect(screen.getByText('100')).toBeInTheDocument();
      expect(screen.getByText('92 Completed')).toBeInTheDocument();

      // Error recovery banner when analytics call fails
      mockApi.getBusinessAnalytics.mockResolvedValueOnce({
        success: false,
        message: 'Analytics aggregation failed.',
      });
      renderWithOutletContext(<BusinessDashboardPage />, { business: activeBiz });
      expect(await screen.findByText('Failed to load merchant dashboard')).toBeInTheDocument();
      expect(screen.getByText('Analytics aggregation failed.')).toBeInTheDocument();
    });
  });

  describe('AdminDashboardPage', () => {
    it('renders SuperAdmin KPIs, switches date filters, shows error alert, and displays standard admin notice', async () => {
      seedLocalUserSession({
        _id: 'sa-1',
        name: 'Platform SuperAdmin',
        email: 'super@localhub.test',
        role: 'superadmin',
      });

      const overviewData = makeSampleSuperAdminOverview();

      mockApi.getSuperAdminOverview.mockResolvedValue({ success: true, data: overviewData });

      const user = userEvent.setup();
      const { unmount } = renderWithProviders(<AdminDashboardPage />, {
        initialEntries: ['/admin/dashboard'],
      });

      expect(await screen.findByText('SuperAdmin Dashboard Overview')).toBeInTheDocument();
      expect(await screen.findByText('Total Registered Customers')).toBeInTheDocument();
      expect(screen.getByText('120')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Last 7 Days' }));
      await waitFor(() => {
        expect(mockApi.getSuperAdminOverview).toHaveBeenCalledWith(
          expect.objectContaining({ range: '7d' })
        );
      });
      unmount();

      // Error state when SuperAdmin overview fails
      mockApi.getSuperAdminOverview.mockResolvedValueOnce({
        success: false,
        message: 'Telemetry query timed out.',
      });
      const { unmount: unmountErr } = renderWithProviders(<AdminDashboardPage />, {
        initialEntries: ['/admin/dashboard'],
      });
      expect(await screen.findByText('Telemetry query timed out.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
      unmountErr();

      // Standard Admin sees restricted-telemetry notice
      seedLocalUserSession({
        _id: 'adm-1',
        name: 'Standard Admin',
        email: 'admin@localhub.test',
        role: 'admin',
      });
      mockApi.getAdminAnalytics.mockResolvedValue({
        success: true,
        data: {
          totalUsers: 140,
          totalBusinesses: 18,
          activeBusinesses: 15,
          totalOrders: 210,
          totalGmv: 250000,
          categoriesChart: [],
          orderStatusChart: [],
        },
      });
      renderWithProviders(<AdminDashboardPage />, { initialEntries: ['/admin/dashboard'] });
      expect(await screen.findByText('Platform Admin Overview')).toBeInTheDocument();
      expect(screen.getByText(/Signed in as standard Admin/i)).toBeInTheDocument();
    });
  });
});
