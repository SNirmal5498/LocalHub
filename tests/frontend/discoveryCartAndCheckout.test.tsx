import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/services/api.js', async () => {
  const m = await import('./helpers/mockApi.js');
  return m.createApiModuleMock();
});

import { DiscoveryPage } from '../../src/pages/DiscoveryPage.js';
import { ProductCatalogExplorer } from '../../src/components/storefront/ProductCatalogExplorer.js';
import { CartPage } from '../../src/pages/CartPage.js';
import { CheckoutPage } from '../../src/pages/CheckoutPage.js';
import { mockApi, resetMockApi, seedLocalUserSession } from './helpers/mockApi.js';
import {
  makeSampleBusiness,
  makeSampleProduct,
  renderWithProviders,
} from './helpers/testHarness.js';

describe('Frontend Store Discovery, Product Search, Cart & Checkout', () => {
  beforeEach(() => {
    resetMockApi();
  });

  describe('DiscoveryPage', () => {
    it('renders loaded local businesses, empty state with filter reset, and error retry state', async () => {
      const sampleBiz = makeSampleBusiness({ name: 'Neighborhood Brew House', city: 'Bengaluru' });
      mockApi.getCategories.mockResolvedValue({
        success: true,
        data: [{ _id: 'cat-1', name: 'Bakery & Cafe', slug: 'bakery-cafe', isActive: true }],
      });
      mockApi.getBusinesses.mockResolvedValueOnce({
        success: true,
        data: [sampleBiz],
      });

      renderWithProviders(<DiscoveryPage />, { initialEntries: ['/businesses'] });

      expect(await screen.findByText('Neighborhood Brew House')).toBeInTheDocument();

      // Empty state recovery
      mockApi.getBusinesses.mockResolvedValueOnce({ success: true, data: [] });
      const user = userEvent.setup();
      await user.type(screen.getByLabelText('Search businesses'), 'Nonexistent Store XYZ');
      await user.click(screen.getByRole('button', { name: /^search$/i }));

      expect(await screen.findByText('No matching businesses found')).toBeInTheDocument();

      mockApi.getBusinesses.mockResolvedValueOnce({ success: true, data: [sampleBiz] });
      await user.click(screen.getByRole('button', { name: /reset all filters/i }));
      expect(await screen.findByText('Neighborhood Brew House')).toBeInTheDocument();

      // API Error state & retry
      mockApi.getBusinesses.mockResolvedValueOnce({
        success: false,
        message: 'Service temporarily unreachable.',
      });
      renderWithProviders(<DiscoveryPage />, { initialEntries: ['/businesses'] });
      expect(await screen.findByText('Unable to Load Local Businesses')).toBeInTheDocument();
      expect(screen.getByText('Service temporarily unreachable.')).toBeInTheDocument();
    });
  });

  describe('ProductCatalogExplorer', () => {
    it('displays product listings, empty state, and error retry state', async () => {
      const loaf = makeSampleProduct({ name: 'Artisan Olive Loaf', price: 320 });
      mockApi.getMarketplaceProducts.mockResolvedValueOnce({
        success: true,
        data: [loaf],
        total: 1,
        totalPages: 1,
        facets: {
          categories: ['Bakery & Cafe'],
          businesses: [{ _id: 'biz-1', name: 'Sunrise Artisan Bakery' }],
          priceRange: { min: 100, max: 500 },
        },
      });

      renderWithProviders(<ProductCatalogExplorer />, { initialEntries: ['/products'] });
      expect((await screen.findAllByText('Artisan Olive Loaf')).length).toBeGreaterThan(0);

      // Empty search results
      mockApi.getMarketplaceProducts.mockResolvedValueOnce({
        success: true,
        data: [],
        total: 0,
        totalPages: 0,
        facets: { categories: [], businesses: [], priceRange: { min: 0, max: 0 } },
      });
      renderWithProviders(<ProductCatalogExplorer />, { initialEntries: ['/products?q=xyznonexistent'] });
      expect(await screen.findByText('No matching products found')).toBeInTheDocument();

      // Failure state with Retry button
      mockApi.getMarketplaceProducts.mockResolvedValueOnce({
        success: false,
        message: 'Failed to load catalog items.',
      });
      renderWithProviders(<ProductCatalogExplorer />, { initialEntries: ['/products'] });
      expect(await screen.findByText('Failed to load catalog items.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    });
  });

  describe('CartPage & CheckoutPage', () => {
    it('handles empty cart, quantity updates, and coupon application on CartPage', async () => {
      const { unmount } = renderWithProviders(<CartPage />, { initialEntries: ['/cart'] });
      expect(await screen.findByText('Your Shopping Cart Is Empty')).toBeInTheDocument();
      unmount();

      const product = makeSampleProduct({ name: 'Cold Brew Concentrate', price: 250, stock: 10 });
      localStorage.setItem(
        'localhub_cart',
        JSON.stringify([{ product, variant: null, quantity: 2, addedUnitPrice: 250 }])
      );
      localStorage.setItem('localhub_cart_business', 'biz-1');
      localStorage.setItem('localhub_cart_business_name', 'Sunrise Artisan Bakery');

      mockApi.validateCartPricing.mockResolvedValue({
        success: true,
        data: {
          businessId: 'biz-1',
          businessName: 'Sunrise Artisan Bakery',
          businessActive: true,
          items: [
            {
              productId: 'prod-1',
              variantId: null,
              name: product.name,
              unitPrice: 250,
              quantity: 2,
              productSnapshot: product,
              variantSnapshot: null,
              availabilityStatus: 'in_stock',
              availableStock: 10,
              maxAllowedQuantity: 10,
              isPurchasable: true,
              stockInsufficient: false,
            },
          ],
          subtotal: 500,
          discount: 0,
          taxAmount: 0,
          taxConfigured: false,
          priceChanges: [],
          unavailableItems: [],
        },
      });
      mockApi.validateCoupon.mockResolvedValueOnce({
        success: true,
        data: {
          couponCode: 'SAVE50',
          discount: 50,
          offerTitle: 'Flat ₹50 Off',
          subtotalBeforeDiscount: 750,
        },
      });

      const user = userEvent.setup();
      renderWithProviders(<CartPage />, { initialEntries: ['/cart'] });

      expect(await screen.findByRole('link', { name: 'Cold Brew Concentrate' })).toBeInTheDocument();
      expect(screen.getByText(/Merchant: Sunrise Artisan Bakery/i)).toBeInTheDocument();

      await user.click(screen.getByLabelText('Increase quantity'));
      expect(await screen.findByText(/Shopping Cart \(3\)/i)).toBeInTheDocument();

      await user.type(screen.getByPlaceholderText('Coupon code...'), 'SAVE50');
      await user.click(screen.getByRole('button', { name: /^apply$/i }));

      expect(await screen.findByText(/Applied coupon:/i)).toBeInTheDocument();
    });

    it('renders empty checkout state and completes pickup order submission cleanly', async () => {
      seedLocalUserSession({
        _id: 'cust-1',
        name: 'Asha Mehta',
        email: 'asha@example.com',
        phone: '+919876543210',
        role: 'customer',
      });

      const { unmount } = renderWithProviders(<CheckoutPage />, { initialEntries: ['/checkout'] });
      expect(await screen.findByText('Your shopping bag is empty')).toBeInTheDocument();
      unmount();

      const product = makeSampleProduct({ name: 'Honey Almond Cake', price: 400, stock: 8 });
      const biz = makeSampleBusiness({
        _id: 'biz-1',
        name: 'Sunrise Artisan Bakery',
        pickupAvailable: true,
        deliveryAvailable: false,
      });

      localStorage.setItem(
        'localhub_cart',
        JSON.stringify([{ product, variant: null, quantity: 1, addedUnitPrice: 400 }])
      );
      localStorage.setItem('localhub_cart_business', 'biz-1');
      localStorage.setItem('localhub_cart_business_name', 'Sunrise Artisan Bakery');

      const cartPayload = {
        businessId: 'biz-1',
        businessName: 'Sunrise Artisan Bakery',
        items: [
          {
            productId: 'prod-1',
            variantId: null,
            name: product.name,
            unitPrice: 400,
            quantity: 1,
            productSnapshot: product,
            variantSnapshot: null,
            availabilityStatus: 'in_stock',
            availableStock: 8,
            maxAllowedQuantity: 8,
            isPurchasable: true,
            stockInsufficient: false,
          },
        ],
        subtotal: 400,
        discount: 0,
        taxAmount: 0,
        taxConfigured: false,
        priceChanges: [],
        unavailableItems: [],
      };
      mockApi.syncGuestCart.mockResolvedValue({ success: true, data: cartPayload });
      mockApi.getCart.mockResolvedValue({ success: true, data: cartPayload });
      mockApi.validateCartPricing.mockResolvedValue({
        success: true,
        data: { ...cartPayload, businessActive: true },
      });
      mockApi.getAddresses.mockResolvedValue({
        success: true,
        data: [
          {
            _id: 'addr-1',
            fullName: 'Asha Mehta',
            phone: '+919876543210',
            houseNumber: '12',
            street: 'Market Lane',
            city: 'Pune',
            state: 'Maharashtra',
            postalCode: '411001',
            country: 'India',
            addressType: 'Home',
            isDefault: true,
          },
        ],
      });
      mockApi.getBusinessById.mockResolvedValue({ success: true, data: biz });
      mockApi.getCheckoutQuote.mockResolvedValue({
        success: true,
        data: {
          subtotal: 400,
          discount: 0,
          deliveryFee: 0,
          taxAmount: 0,
          taxConfigured: false,
          totalAmount: 400,
          appliedCoupon: null,
          paymentOptions: {
            pay_at_store: { eligible: true },
            cod: { eligible: false },
            online: { eligible: false },
          },
        },
      });
      mockApi.checkoutOrder.mockResolvedValueOnce({
        success: true,
        data: {
          order: {
            _id: 'ord-900',
            orderNumber: 'ORD-900',
            business: 'biz-1',
            paymentMethod: 'pay_at_store',
            orderStatus: 'Pending',
          },
          paymentSession: null,
        },
      });

      const user = userEvent.setup();
      renderWithProviders(<CheckoutPage />, { initialEntries: ['/checkout'] });

      expect(await screen.findByText(/Checkout & Order Confirmation/i)).toBeInTheDocument();
      const submitBtn = await screen.findByRole('button', { name: /place order/i });
      await waitFor(() => expect(submitBtn).not.toBeDisabled());

      await user.click(submitBtn);

      await waitFor(() => {
        expect(mockApi.checkoutOrder).toHaveBeenCalledTimes(1);
      });
    });
  });
});
