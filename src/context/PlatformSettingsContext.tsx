import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { platformApi } from '../services/api.js';
import { PublicPlatformSettings } from '../types/index.js';

export const DEFAULT_PUBLIC_PLATFORM_SETTINGS: PublicPlatformSettings = {
  platformName: 'LocalHub',
  platformDescription:
    'Empowering local bakeries, independent repair workshops, apparel boutiques, and neighbourhood artisans with turnkey digital storefronts.',
  platformLogo: '',
  supportEmail: 'support@localhub.platform',
  supportPhone: '',
  publicWebsiteUrl: '',
  defaultLanguage: 'en-IN',
  defaultTimezone: 'Asia/Kolkata',
  defaultCurrency: 'INR',
  currencySymbol: '₹',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  maintenanceMode: false,
  allowNewRegistrations: true,
  allowCustomerRegistrations: true,
  allowMerchantRegistrations: true,
  allowMerchantOnboarding: true,
  allowNewBusinessListings: true,
  requireManualBusinessApproval: true,
  allowProductReviews: true,
  allowCustomerReviews: true,
  featuredListingEnabled: true,
};

interface PlatformSettingsContextValue {
  publicSettings: PublicPlatformSettings;
  isLoaded: boolean;
  refreshPublicSettings: () => Promise<void>;
}

const PlatformSettingsContext = createContext<PlatformSettingsContextValue>({
  publicSettings: DEFAULT_PUBLIC_PLATFORM_SETTINGS,
  isLoaded: false,
  refreshPublicSettings: async () => {},
});

export const PlatformSettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [publicSettings, setPublicSettings] = useState<PublicPlatformSettings>(
    DEFAULT_PUBLIC_PLATFORM_SETTINGS
  );
  const [isLoaded, setIsLoaded] = useState(false);

  const refreshPublicSettings = useCallback(async () => {
    try {
      const res = await platformApi.getPublicSettings();
      if (res.success && res.data) {
        setPublicSettings(prev => ({ ...prev, ...res.data }));
      }
    } catch {
      // Keep safe defaults cleanly on transient startup / offline errors
    } finally {
      setIsLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshPublicSettings();
  }, [refreshPublicSettings]);

  return (
    <PlatformSettingsContext.Provider
      value={{ publicSettings, isLoaded, refreshPublicSettings }}
    >
      {children}
    </PlatformSettingsContext.Provider>
  );
};

export const usePlatformSettings = () => useContext(PlatformSettingsContext);
