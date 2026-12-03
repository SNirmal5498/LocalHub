import React from 'react';
import { Link } from 'react-router-dom';
import { Compass, Home, SearchX } from 'lucide-react';
import { useAuth } from '../context/AuthContext.js';
import { resolveDefaultHomeForUser } from '../utils/roleRouting.js';

export const NotFoundPage: React.FC = () => {
  const { user } = useAuth();
  const homePath = user ? resolveDefaultHomeForUser(user) : '/';

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-16">
      <div className="max-w-md w-full rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-8 text-center space-y-5 shadow-lg">
        <div className="w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
          <SearchX className="w-7 h-7" />
        </div>

        <div className="space-y-2">
          <span className="inline-block px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 text-[11px] font-bold uppercase tracking-wider">
            404 · Page Not Found
          </span>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            We could not find that page
          </h1>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
            The link you followed may be broken, removed, or moved to another section of LocalHub.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2 justify-center">
          <Link
            to={homePath}
            className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Home className="w-3.5 h-3.5" />
            {user ? 'Go to My Dashboard' : 'Back to Home'}
          </Link>
          <Link
            to="/businesses"
            className="px-4 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <Compass className="w-3.5 h-3.5" />
            Browse Storefronts
          </Link>
        </div>
      </div>
    </div>
  );
};
