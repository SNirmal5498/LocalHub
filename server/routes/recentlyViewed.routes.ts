import { Router, Response } from 'express';
import mongoose from 'mongoose';
import { Business, Category, Product, RecentlyViewed } from '../db/db.js';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';
import {
  doesCategoryMatch,
  hydrateAccessibleProductsByIds,
  slugifyCategory,
} from '../services/productQuery.js';

const router = Router();

export const MAX_RECENTLY_VIEWED = 30;

function rejectCrossUserOverride(req: AuthRequest, res: Response): boolean {
  const actorId = String(req.user?._id || '');
  const suppliedUser = req.body?.userId ?? req.body?.user ?? req.query?.userId ?? req.query?.user;
  if (suppliedUser !== undefined && String(suppliedUser).trim() !== actorId) {
    res.status(403).json({
      success: false,
      message: 'Forbidden. You can only access or modify your own browsing history.',
    });
    return true;
  }
  return false;
}

function validateProductId(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!trimmed || trimmed.length > 100) return null;
  if (/\s|\$|\./.test(trimmed)) return null;
  return trimmed;
}

async function isProductPubliclyAccessible(productId: string): Promise<boolean> {
  const product = await Product.findById(productId).select('_id business category isAvailable isDeleted').lean();
  if (!product || product.isDeleted || !product.isAvailable) return false;

  const business = await Business.findById(product.business)
    .select('_id status isDeleted')
    .lean();
  if (!business || business.isDeleted || business.status !== 'active') {
    return false;
  }

  if (product.category) {
    const inactiveCategories = await Category.find({ isActive: false }).select('name slug').lean();
    if (
      inactiveCategories.some(ic =>
        doesCategoryMatch(product.category, ic.name, ic.slug || slugifyCategory(ic.name))
      )
    ) {
      return false;
    }
  }

  return true;
}

async function trimUserHistoryToCap(userId: string) {
  const overflow = await RecentlyViewed.find({ user: userId })
    .sort({ viewedAt: -1, _id: -1 })
    .skip(MAX_RECENTLY_VIEWED)
    .select('_id')
    .lean();

  if (overflow.length > 0) {
    await RecentlyViewed.deleteMany({
      _id: { $in: overflow.map((o: any) => String(o._id)) },
    });
  }
}

async function buildHydratedUserHistory(userId: string, limit = MAX_RECENTLY_VIEWED) {
  const entries = await RecentlyViewed.find({ user: userId })
    .sort({ viewedAt: -1, _id: -1 })
    .limit(MAX_RECENTLY_VIEWED)
    .lean();

  if (entries.length === 0) {
    return { items: [], totalCount: 0, maxLimit: MAX_RECENTLY_VIEWED };
  }

  const orderedIds = entries.map((e: any) => String(e.product));
  const productMap = await hydrateAccessibleProductsByIds(orderedIds);

  const hydratedItems = entries
    .map((entry: any) => {
      const prod = productMap.get(String(entry.product));
      if (!prod) return null;
      return {
        _id: String(entry._id),
        productId: String(entry.product),
        viewedAt: entry.viewedAt,
        product: prod,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .slice(0, limit);

  return {
    items: hydratedItems,
    totalCount: hydratedItems.length,
    maxLimit: MAX_RECENTLY_VIEWED,
  };
}

// Get current authenticated customer's recently viewed products (newest first)
router.get('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (rejectCrossUserOverride(req, res)) return;

    const rawLimit = req.query.limit ? parseInt(String(req.query.limit), 10) : MAX_RECENTLY_VIEWED;
    const limit = Math.min(
      MAX_RECENTLY_VIEWED,
      Math.max(1, Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : MAX_RECENTLY_VIEWED)
    );

    const data = await buildHydratedUserHistory(String(req.user!._id), limit);
    return res.json({
      success: true,
      data,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Merge guest localStorage browsing history upon login (preserves newest timestamp, prevents duplicates)
router.post('/merge', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (rejectCrossUserOverride(req, res)) return;

    const userId = String(req.user!._id);
    const rawItems = req.body?.items;
    if (!Array.isArray(rawItems)) {
      return res.status(400).json({ success: false, message: 'items must be an array.' });
    }

    // Deduplicate incoming guest items keeping latest valid timestamp per productId
    const now = Date.now();
    const guestMap = new Map<string, Date>();

    for (const entry of rawItems.slice(0, MAX_RECENTLY_VIEWED)) {
      if (!entry || typeof entry !== 'object') continue;
      const pid = validateProductId((entry as any).productId);
      if (!pid) continue;

      const parsedTime = (entry as any).viewedAt ? new Date((entry as any).viewedAt).getTime() : now;
      const clampedMs =
        Number.isFinite(parsedTime) && parsedTime > 0 ? Math.min(parsedTime, now) : now;
      const candidateDate = new Date(clampedMs);

      const prevDate = guestMap.get(pid);
      if (!prevDate || candidateDate.getTime() > prevDate.getTime()) {
        guestMap.set(pid, candidateDate);
      }
    }

    if (guestMap.size > 0) {
      const candidateIds = Array.from(guestMap.keys());
      const accessibleMap = await hydrateAccessibleProductsByIds(candidateIds);
      const validIds = candidateIds.filter(id => accessibleMap.has(id));

      if (validIds.length > 0) {
        const existingDocs = await RecentlyViewed.find({
          user: userId,
          product: { $in: validIds },
        }).lean();
        const existingDateMap = new Map(
          existingDocs.map((d: any) => [String(d.product), new Date(d.viewedAt).getTime()])
        );

        for (const pid of validIds) {
          const guestDate = guestMap.get(pid)!;
          const existingMs = existingDateMap.get(pid) || 0;
          const latestDate = guestDate.getTime() > existingMs ? guestDate : new Date(existingMs);

          await RecentlyViewed.findOneAndUpdate(
            { user: userId, product: pid },
            {
              $set: { viewedAt: latestDate },
              $setOnInsert: { _id: new mongoose.Types.ObjectId().toString(), user: userId, product: pid },
            },
            { upsert: true }
          );
        }

        await trimUserHistoryToCap(userId);
      }
    }

    const data = await buildHydratedUserHistory(userId);
    return res.json({
      success: true,
      message: 'Recently viewed history synced.',
      data,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

async function handleRecordProductView(req: AuthRequest, res: Response) {
  try {
    if (rejectCrossUserOverride(req, res)) return;

    const userId = String(req.user!._id);
    const productId = validateProductId(req.params.productId ?? req.body?.productId);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Valid productId is required.' });
    }

    const accessible = await isProductPubliclyAccessible(productId);
    if (!accessible) {
      return res.status(404).json({
        success: false,
        message: 'Product is not available for recording browsing history.',
      });
    }

    const viewedAt = new Date();
    await RecentlyViewed.findOneAndUpdate(
      { user: userId, product: productId },
      {
        $set: { viewedAt },
        $setOnInsert: {
          _id: new mongoose.Types.ObjectId().toString(),
          user: userId,
          product: productId,
        },
      },
      { upsert: true }
    );

    await trimUserHistoryToCap(userId);

    return res.status(200).json({
      success: true,
      data: {
        productId,
        viewedAt: viewedAt.toISOString(),
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
}

router.post('/', authenticateToken, handleRecordProductView);
router.post('/:productId', authenticateToken, handleRecordProductView);

// Remove a single product from current user's history
router.delete('/:productId', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (rejectCrossUserOverride(req, res)) return;
    const productId = validateProductId(req.params.productId);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Valid productId is required.' });
    }

    const result = await RecentlyViewed.deleteOne({
      user: String(req.user!._id),
      product: productId,
    });

    return res.json({
      success: true,
      removed: result.deletedCount > 0,
      message: result.deletedCount > 0 ? 'Removed from browsing history.' : 'Item not in history.',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Clear entire browsing history strictly for the authenticated user
router.delete('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    if (rejectCrossUserOverride(req, res)) return;
    const result = await RecentlyViewed.deleteMany({ user: String(req.user!._id) });
    return res.json({
      success: true,
      deletedCount: result.deletedCount || 0,
      message: 'Recently viewed history cleared.',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
