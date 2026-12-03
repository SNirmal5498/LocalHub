import React from 'react';
import {
  Cake,
  Hammer,
  Heart,
  ShoppingBag,
  Sparkles,
  Store,
  Shirt,
  Tag,
  Utensils,
  Wrench,
} from 'lucide-react';

export function renderCategoryIcon(
  iconName?: string,
  catName?: string,
  className = 'w-5 h-5'
): React.ReactNode {
  const icon = (iconName || '').trim();
  const name = (catName || '').toLowerCase();

  if (icon === 'Cake' || name.includes('food') || name.includes('bakery')) {
    return <Cake className={className} />;
  }
  if (icon === 'Wrench' || name.includes('tech') || name.includes('repair') || name.includes('electron')) {
    return <Wrench className={className} />;
  }
  if (icon === 'Shirt' || name.includes('apparel') || name.includes('boutique') || name.includes('fashion')) {
    return <Shirt className={className} />;
  }
  if (icon === 'Sparkles' || name.includes('beauty') || name.includes('wellness')) {
    return <Sparkles className={className} />;
  }
  if (icon === 'Utensils' || name.includes('dining') || name.includes('cafe')) {
    return <Utensils className={className} />;
  }
  if (icon === 'Heart' || name.includes('health')) {
    return <Heart className={className} />;
  }
  if (name.includes('home') || name.includes('craft')) {
    return <Hammer className={className} />;
  }
  if (name.includes('grocery') || name.includes('market') || name.includes('artisanal')) {
    return <ShoppingBag className={className} />;
  }
  if (icon === 'Tag') {
    return <Tag className={className} />;
  }
  return <Store className={className} />;
}

export function getCategoryColorScheme(catName?: string) {
  const name = (catName || '').toLowerCase();
  if (name.includes('food') || name.includes('bakery')) {
    return {
      bg: 'bg-amber-500/10 dark:bg-amber-500/20',
      text: 'text-amber-600 dark:text-amber-400',
      border: 'hover:border-amber-500/60',
      badge: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
    };
  }
  if (name.includes('tech') || name.includes('repair') || name.includes('electron')) {
    return {
      bg: 'bg-sky-500/10 dark:bg-sky-500/20',
      text: 'text-sky-600 dark:text-sky-400',
      border: 'hover:border-sky-500/60',
      badge: 'bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300',
    };
  }
  if (name.includes('apparel') || name.includes('boutique')) {
    return {
      bg: 'bg-emerald-500/10 dark:bg-emerald-500/20',
      text: 'text-emerald-600 dark:text-emerald-400',
      border: 'hover:border-emerald-500/60',
      badge: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
    };
  }
  if (name.includes('beauty') || name.includes('wellness')) {
    return {
      bg: 'bg-rose-500/10 dark:bg-rose-500/20',
      text: 'text-rose-600 dark:text-rose-400',
      border: 'hover:border-rose-500/60',
      badge: 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300',
    };
  }
  if (name.includes('home') || name.includes('craft')) {
    return {
      bg: 'bg-violet-500/10 dark:bg-violet-500/20',
      text: 'text-violet-600 dark:text-violet-400',
      border: 'hover:border-violet-500/60',
      badge: 'bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300',
    };
  }
  if (name.includes('grocery') || name.includes('artisanal')) {
    return {
      bg: 'bg-teal-500/10 dark:bg-teal-500/20',
      text: 'text-teal-600 dark:text-teal-400',
      border: 'hover:border-teal-500/60',
      badge: 'bg-teal-100 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300',
    };
  }
  return {
    bg: 'bg-neutral-500/10 dark:bg-neutral-500/20',
    text: 'text-neutral-700 dark:text-neutral-300',
    border: 'hover:border-neutral-400',
    badge: 'bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300',
  };
}
