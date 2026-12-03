import React from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, Store } from 'lucide-react';
import { ProductCatalogExplorer } from '../components/storefront/ProductCatalogExplorer.js';

export const ProductSearchPage: React.FC = () => {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <section className="space-y-4 pb-5 border-b border-neutral-200/80 dark:border-neutral-800">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[11px] font-bold">
              <Sparkles className="w-3 h-3" />
              Marketplace Product Search
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight">
              Discover Local Products
            </h1>
            <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
              Search verified goods across approved neighbourhood merchants by product name, SKU, description, or store.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 self-start md:self-auto">
            <Link
              to="/categories"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
            >
              <span>All Categories</span>
            </Link>
            <Link
              to="/businesses"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
            >
              <Store className="w-3.5 h-3.5 text-amber-500" />
              <span>Explore Storefronts</span>
            </Link>
          </div>
        </div>
      </section>

      <ProductCatalogExplorer />
    </div>
  );
};
