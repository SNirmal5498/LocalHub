import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext.js';
import { AuthProvider, useAuth } from './context/AuthContext.js';
import { CartProvider } from './context/CartContext.js';
import { NotificationProvider } from './context/NotificationContext.js';
import { WishlistProvider } from './context/WishlistContext.js';
import { RecentlyViewedProvider } from './context/RecentlyViewedContext.js';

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
import { BusinessSettingsPage } from './pages/business/BusinessSettingsPage.js';

import { AdminDashboardLayout } from './components/layout/AdminDashboardLayout.js';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage.js';
import { AdminBusinessesPage } from './pages/admin/AdminBusinessesPage.js';
import { AdminBusinessDetailPage } from './pages/admin/AdminBusinessDetailPage.js';
import { AdminUsersPage } from './pages/admin/AdminUsersPage.js';
import { AdminOrdersPage } from './pages/admin/AdminOrdersPage.js';
import { AdminRefundsPage } from './pages/admin/AdminRefundsPage.js';
import { AdminCommissionsPage } from './pages/admin/AdminCommissionsPage.js';
import { AdminSettlementsPage } from './pages/admin/AdminSettlementsPage.js';
import { AdminDocumentsPage } from './pages/admin/AdminDocumentsPage.js';
import { AdminReviewsPage } from './pages/admin/AdminReviewsPage.js';
import { AdminCategoriesPage } from './pages/admin/AdminCategoriesPage.js';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage.js';
import { DeliveryDashboardPage } from './pages/delivery/DeliveryDashboardPage.js';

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
  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100 font-sans">
      <Navbar />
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
                      <Route path="reviews" element={<BusinessReviewsPage />} />
                      <Route path="analytics" element={<BusinessAnalyticsPage />} />
                      <Route path="earnings" element={<BusinessEarningsPage />} />
                      <Route path="messages" element={<BusinessMessagesPage />} />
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
                      <Route path="orders" element={<AdminOrdersPage />} />
                      <Route path="refunds" element={<AdminRefundsPage />} />
                      <Route path="commissions" element={<AdminCommissionsPage />} />
                      <Route path="settlements" element={<AdminSettlementsPage />} />
                      <Route path="documents" element={<AdminDocumentsPage />} />
                      <Route path="reviews" element={<AdminReviewsPage />} />
                      <Route path="categories" element={<AdminCategoriesPage />} />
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
    </ThemeProvider >
  );
}
