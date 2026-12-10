import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext.js';
import { AuthProvider, useAuth } from './context/AuthContext.js';
import { CartProvider } from './context/CartContext.js';
import { NotificationProvider } from './context/NotificationContext.js';
import { WishlistProvider } from './context/WishlistContext.js';
import { RecentlyViewedProvider } from './context/RecentlyViewedContext.js';
import { PlatformSettingsProvider, usePlatformSettings } from './context/PlatformSettingsContext.js';

import { Navbar } from './components/layout/Navbar.js';
import { Footer } from './components/layout/Footer.js';
import { CartDrawer } from './components/common/CartDrawer.js';
import { CartStoreConflictModal } from './components/common/CartStoreConflictModal.js';

import { LandingPage } from './pages/LandingPage.js';
import { DiscoveryPage } from './pages/DiscoveryPage.js';
import { CategoriesPage } from './pages/CategoriesPage.js';
import { CategoryDetailPage } from './pages/CategoryDetailPage.js';
import { StorefrontPage } from './pages/StorefrontPage.js';
import { ProductSearchPage } from './pages/ProductSearchPage.js';
import { ProductDetailPage } from './pages/ProductDetailPage.js';
import { CartPage } from './pages/CartPage.js';
import { CheckoutPage } from './pages/CheckoutPage.js';
import { OrderConfirmationPage } from './pages/OrderConfirmationPage.js';
import { CustomerOrdersPage } from './pages/CustomerOrdersPage.js';
import { CustomerOrderDetailPage } from './pages/CustomerOrderDetailPage.js';
import { CustomerMessagesPage } from './pages/CustomerMessagesPage.js';
import { CustomerFavoritesPage } from './pages/CustomerFavoritesPage.js';
import { WishlistPage } from './pages/WishlistPage.js';
import { RecentlyViewedPage } from './pages/RecentlyViewedPage.js';
import { CustomerProfilePage } from './pages/CustomerProfilePage.js';
import { LoginPage } from './pages/LoginPage.js';
import { RegisterPage } from './pages/RegisterPage.js';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage.js';
import { ResetPasswordPage } from './pages/ResetPasswordPage.js';
import { AboutPage } from './pages/AboutPage.js';
import { ContactPage } from './pages/ContactPage.js';
import { PrivacyPolicyPage } from './pages/PrivacyPolicyPage.js';
import { TermsConditionsPage } from './pages/TermsConditionsPage.js';
import { UnauthorizedPage } from './pages/UnauthorizedPage.js';
import { NotFoundPage } from './pages/NotFoundPage.js';

import { BusinessDashboardLayout } from './components/layout/BusinessDashboardLayout.js';
import { BusinessDashboardPage } from './pages/business/BusinessDashboardPage.js';
import { BusinessCreatePage } from './pages/business/BusinessCreatePage.js';
import { BusinessStatusPage } from './pages/business/BusinessStatusPage.js';
import { MerchantApplicationStatusPage } from './pages/business/MerchantApplicationStatusPage.js';
import { BusinessProfilePage } from './pages/business/BusinessProfilePage.js';
import { BusinessProductsPage } from './pages/business/BusinessProductsPage.js';
import { BusinessInventoryPage } from './pages/business/BusinessInventoryPage.js';
import { BusinessServicesPage } from './pages/business/BusinessServicesPage.js';
import { BusinessOffersPage } from './pages/business/BusinessOffersPage.js';
import { BusinessDeliveryZonesPage } from './pages/business/BusinessDeliveryZonesPage.js';
import { BusinessOrdersPage } from './pages/business/BusinessOrdersPage.js';
import { BusinessReviewsPage } from './pages/business/BusinessReviewsPage.js';
import { BusinessAnalyticsPage } from './pages/business/BusinessAnalyticsPage.js';
import { BusinessEarningsPage } from './pages/business/BusinessEarningsPage.js';
import { BusinessMessagesPage } from './pages/business/BusinessMessagesPage.js';
import { BusinessSupportTicketsPage } from './pages/business/BusinessSupportTicketsPage.js';
import { BusinessReturnsPage } from './pages/business/BusinessReturnsPage.js';
import { BusinessSettingsPage } from './pages/business/BusinessSettingsPage.js';
import { CustomerSupportTicketsPage } from './pages/CustomerSupportTicketsPage.js';
import { CustomerReturnsPage } from './pages/CustomerReturnsPage.js';
import { CustomerCouponsPage } from './pages/CustomerCouponsPage.js';
import { CustomerRewardsReferralsPage } from './pages/CustomerRewardsReferralsPage.js';

import { AdminDashboardLayout } from './components/layout/AdminDashboardLayout.js';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage.js';
import { AdminBusinessesPage } from './pages/admin/AdminBusinessesPage.js';
import { AdminBusinessDetailPage } from './pages/admin/AdminBusinessDetailPage.js';
import { AdminUsersPage } from './pages/admin/AdminUsersPage.js';
import { AdminMerchantsPage } from './pages/admin/AdminMerchantsPage.js';
import { AdminOrdersPage } from './pages/admin/AdminOrdersPage.js';
import { AdminPaymentsPage } from './pages/admin/AdminPaymentsPage.js';
import { AdminRefundsPage } from './pages/admin/AdminRefundsPage.js';
import { AdminCommissionsPage } from './pages/admin/AdminCommissionsPage.js';
import { AdminSettlementsPage } from './pages/admin/AdminSettlementsPage.js';
import { AdminDocumentsPage } from './pages/admin/AdminDocumentsPage.js';
import { AdminReviewsPage } from './pages/admin/AdminReviewsPage.js';
import { AdminDisputesPage } from './pages/admin/AdminDisputesPage.js';
import { AdminReturnsPage } from './pages/admin/AdminReturnsPage.js';
import { AdminSupportTicketsPage } from './pages/admin/AdminSupportTicketsPage.js';
import { AdminCampaignsCouponsPage } from './pages/admin/AdminCampaignsCouponsPage.js';
import { AdminLoyaltyReferralsPage } from './pages/admin/AdminLoyaltyReferralsPage.js';
import { AdminProductsPage } from './pages/admin/AdminProductsPage.js';
import { AdminCategoriesPage } from './pages/admin/AdminCategoriesPage.js';
import { AdminDeliverySettingsPage } from './pages/admin/AdminDeliverySettingsPage.js';
import { AdminReportsPage } from './pages/admin/AdminReportsPage.js';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage.js';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage.js';
import { DeliveryDashboardPage } from './pages/delivery/DeliveryDashboardPage.js';
import { NotificationsPage } from './pages/NotificationsPage.js';

// Route guard for business owners
const RequireOwner: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  if (isLoading) return null;
  if (!user) {
    const target = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${target}`} replace />;
  }
  if (!['owner', 'business_owner', 'admin', 'superadmin'].includes(user.role)) {
    return (
      <PublicLayout>
        <UnauthorizedPage requiredLabel="verified merchants" />
      </PublicLayout>
    );
  }
  return <>{children}</>;
};

// Route guard for admin & superadmin
const RequireAdmin: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  if (isLoading) return null;
  if (!user) {
    const target = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${target}`} replace />;
  }
  if (user.role !== 'admin' && user.role !== 'superadmin') {
    return (
      <PublicLayout>
        <UnauthorizedPage requiredLabel="platform administrators" />
      </PublicLayout>
    );
  }
  return <>{children}</>;
};

// Route guard for store-affiliated delivery personnel
const RequireDeliveryPerson: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  if (isLoading) return null;
  if (!user) {
    const target = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${target}`} replace />;
  }
  if (user.role !== 'delivery_person') {
    return (
      <PublicLayout>
        <UnauthorizedPage requiredLabel="assigned delivery personnel" />
      </PublicLayout>
    );
  }
  return <>{children}</>;
};

// Route guard for customers
const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  if (isLoading) return null;
  if (!user) {
    const target = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${target}`} replace />;
  }
  return <>{children}</>;
};

// Public layout wrapper (includes navbar, footer, cart drawer)
const PublicLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { publicSettings } = usePlatformSettings();
  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-sans">
      <Navbar />
      {publicSettings.maintenanceMode && (
        <div
          role="status"
          className="bg-amber-500/15 border-b border-amber-500/30 text-amber-900 dark:text-amber-200 px-4 py-2 text-xs font-medium text-center"
        >
          Scheduled Maintenance Mode is active on {publicSettings.platformName}. New checkout orders are paused; storefront browsing and administrator access remain available. Support: {publicSettings.supportEmail}
        </div>
      )}
      <main className="flex-1">{children}</main>
      <Footer />
      <CartDrawer />
      <CartStoreConflictModal />
    </div>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <PlatformSettingsProvider>
        <AuthProvider>
        <CartProvider>
          <NotificationProvider>
            <BrowserRouter>
              <WishlistProvider>
                <RecentlyViewedProvider>
                  <Routes>
                    {/* Public & Customer Routes */}
                    <Route
                      path="/"
                      element={
                        <PublicLayout>
                          <LandingPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/businesses"
                      element={
                        <PublicLayout>
                          <DiscoveryPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/explore"
                      element={<Navigate to="/businesses" replace />}
                    />
                    <Route
                      path="/categories"
                      element={
                        <PublicLayout>
                          <CategoriesPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/categories/:slug"
                      element={
                        <PublicLayout>
                          <CategoryDetailPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/store/:slug"
                      element={
                        <PublicLayout>
                          <StorefrontPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/business/:slug"
                      element={
                        <PublicLayout>
                          <StorefrontPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/products"
                      element={
                        <PublicLayout>
                          <ProductSearchPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/products/:id"
                      element={
                        <PublicLayout>
                          <ProductDetailPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/cart"
                      element={
                        <PublicLayout>
                          <CartPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/checkout"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CheckoutPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/order-success/:orderId"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <OrderConfirmationPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/orders"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerOrdersPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/orders/:id"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerOrderDetailPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/orders/:id/track"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerOrderDetailPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/messages"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerMessagesPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/support"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerSupportTicketsPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/returns"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerReturnsPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/coupons"
                      element={
                        <PublicLayout>
                          <CustomerCouponsPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/rewards"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerRewardsReferralsPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/favorites"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerFavoritesPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/wishlist"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <WishlistPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/wishlist"
                      element={<Navigate to="/customer/wishlist" replace />}
                    />
                    <Route
                      path="/customer/profile"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <CustomerProfilePage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/notifications"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <NotificationsPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/notifications"
                      element={
                        <PublicLayout>
                          <RequireAuth>
                            <NotificationsPage />
                          </RequireAuth>
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/login"
                      element={
                        <PublicLayout>
                          <LoginPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/forgot-password"
                      element={
                        <PublicLayout>
                          <ForgotPasswordPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/reset-password"
                      element={
                        <PublicLayout>
                          <ResetPasswordPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/register"
                      element={
                        <PublicLayout>
                          <RegisterPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/business/register"
                      element={
                        <PublicLayout>
                          <RegisterPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/about"
                      element={
                        <PublicLayout>
                          <AboutPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/contact"
                      element={
                        <PublicLayout>
                          <ContactPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/privacy"
                      element={
                        <PublicLayout>
                          <PrivacyPolicyPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/privacy-policy"
                      element={<Navigate to="/privacy" replace />}
                    />
                    <Route
                      path="/terms"
                      element={
                        <PublicLayout>
                          <TermsConditionsPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/terms-and-conditions"
                      element={<Navigate to="/terms" replace />}
                    />

                    {/* Merchant Onboarding Application & Status (for authenticated Customers & Applicants) */}
                    <Route
                      path="/business/new"
                      element={
                        <RequireAuth>
                          <PublicLayout>
                            <BusinessCreatePage />
                          </PublicLayout>
                        </RequireAuth>
                      }
                    />
                    <Route
                      path="/merchant/apply"
                      element={
                        <RequireAuth>
                          <PublicLayout>
                            <BusinessCreatePage />
                          </PublicLayout>
                        </RequireAuth>
                      }
                    />
                    <Route
                      path="/merchant/status"
                      element={
                        <RequireAuth>
                          <PublicLayout>
                            <MerchantApplicationStatusPage />
                          </PublicLayout>
                        </RequireAuth>
                      }
                    />
                    <Route
                      path="/recently-viewed"
                      element={
                        <PublicLayout>
                          <RecentlyViewedPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="/customer/recently-viewed"
                      element={
                        <PublicLayout>
                          <RecentlyViewedPage />
                        </PublicLayout>
                      }
                    />

                    {/* Delivery Staff Portal */}
                    <Route
                      path="/delivery/orders"
                      element={
                        <RequireDeliveryPerson>
                          <PublicLayout>
                            <DeliveryDashboardPage />
                          </PublicLayout>
                        </RequireDeliveryPerson>
                      }
                    />

                    {/* Business Owner Portal */}
                    <Route
                      path="/business"
                      element={
                        <RequireOwner>
                          <BusinessDashboardLayout />
                        </RequireOwner>
                      }
                    >
                      <Route index element={<Navigate to="/business/dashboard" replace />} />
                      <Route path="dashboard" element={<BusinessDashboardPage />} />
                      <Route path="status" element={<BusinessStatusPage />} />
                      <Route path="profile" element={<BusinessProfilePage />} />
                      <Route path="products" element={<BusinessProductsPage />} />
                      <Route path="inventory" element={<BusinessInventoryPage />} />
                      <Route path="services" element={<BusinessServicesPage />} />
                      <Route path="offers" element={<BusinessOffersPage />} />
                      <Route path="delivery" element={<BusinessDeliveryZonesPage />} />
                      <Route path="orders" element={<BusinessOrdersPage />} />
                      <Route path="returns" element={<BusinessReturnsPage />} />
                      <Route path="reviews" element={<BusinessReviewsPage />} />
                      <Route path="analytics" element={<BusinessAnalyticsPage />} />
                      <Route path="earnings" element={<BusinessEarningsPage />} />
                      <Route path="messages" element={<BusinessMessagesPage />} />
                      <Route path="support" element={<BusinessSupportTicketsPage />} />
                      <Route path="notifications" element={<NotificationsPage />} />
                      <Route path="settings" element={<BusinessSettingsPage />} />
                    </Route>

                    {/* SuperAdmin Portal */}
                    <Route
                      path="/admin"
                      element={
                        <RequireAdmin>
                          <AdminDashboardLayout />
                        </RequireAdmin>
                      }
                    >
                      <Route index element={<Navigate to="/admin/dashboard" replace />} />
                      <Route path="dashboard" element={<AdminDashboardPage />} />
                      <Route path="businesses" element={<AdminBusinessesPage />} />
                      <Route path="businesses/:id" element={<AdminBusinessDetailPage />} />
                      <Route path="users" element={<AdminUsersPage />} />
                      <Route path="merchants" element={<AdminMerchantsPage />} />
                      <Route path="orders" element={<AdminOrdersPage />} />
                      <Route path="payments" element={<AdminPaymentsPage />} />
                      <Route path="refunds" element={<AdminRefundsPage />} />
                      <Route path="commissions" element={<AdminCommissionsPage />} />
                      <Route path="settlements" element={<AdminSettlementsPage />} />
                      <Route path="documents" element={<AdminDocumentsPage />} />
                      <Route path="reviews" element={<AdminReviewsPage />} />
                      <Route path="disputes" element={<AdminDisputesPage />} />
                      <Route path="returns" element={<AdminReturnsPage />} />
                      <Route path="campaigns" element={<AdminCampaignsCouponsPage />} />
                      <Route path="loyalty" element={<AdminLoyaltyReferralsPage />} />
                      <Route path="support" element={<AdminSupportTicketsPage />} />
                      <Route path="products" element={<AdminProductsPage />} />
                      <Route path="categories" element={<AdminCategoriesPage />} />
                      <Route path="delivery-settings" element={<AdminDeliverySettingsPage />} />
                      <Route path="reports" element={<AdminReportsPage />} />
                      <Route path="audit-logs" element={<AdminAuditLogsPage />} />
                      <Route path="notifications" element={<NotificationsPage />} />
                      <Route path="settings" element={<AdminSettingsPage />} />
                    </Route>

                    {/* Unauthorized & Not Found */}
                    <Route
                      path="/unauthorized"
                      element={
                        <PublicLayout>
                          <UnauthorizedPage />
                        </PublicLayout>
                      }
                    />
                    <Route
                      path="*"
                      element={
                        <PublicLayout>
                          <NotFoundPage />
                        </PublicLayout>
                      }
                    />
                  </Routes>
                </RecentlyViewedProvider>
              </WishlistProvider>
            </BrowserRouter>
          </NotificationProvider>
        </CartProvider>
      </AuthProvider>
      </PlatformSettingsProvider>
    </ThemeProvider >
  );
}
