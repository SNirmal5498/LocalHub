import { Router, Response } from 'express';
import { Category, Business, Product } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import {
  doesCategoryMatch,
  doesProductMatchCategory,
  normalizeCategoryName,
  queryMarketplaceProducts,
  slugifyCategory,
} from '../services/productQuery.js';
import { validateImageAssetInput } from './upload.routes.js';

const router = Router();
const VALID_CATEGORY_IDENTIFIER = /^[a-zA-Z0-9_-]{1,100}$/;

function validateCategoryIdentifier(raw: string): string | null {
  const trimmed = decodeURIComponent(String(raw || '')).trim();
  if (!trimmed || !VALID_CATEGORY_IDENTIFIER.test(trimmed)) {
    return null;
  }
  return trimmed;
}

async function loadActiveCatalogForCounts() {
  const [activeBusinesses, inactiveCategories] = await Promise.all([
    Business.find({
      status: 'active',
      isDeleted: { $ne: true },
    })
      .select('_id category')
      .lean(),
    Category.find({ isActive: false }).select('name slug').lean(),
  ]);

  const bizMap = new Map(activeBusinesses.map(b => [String(b._id), b]));
  const activeBizIds = Array.from(bizMap.keys());
  const availableProducts =
    activeBizIds.length > 0
      ? await Product.find({
          business: { $in: activeBizIds },
          isDeleted: { $ne: true },
          isAvailable: true,
          moderationStatus: { $ne: 'hidden' },
          $or: [
            { stock: { $gt: 0 } },
            { hasVariants: { $ne: true }, trackInventory: false },
          ],
        })
          .select('_id category categoryId business')
          .lean()
      : [];

  const isInactiveCat = (catVal?: string | null) =>
    Boolean(catVal) &&
    inactiveCategories.some(ic =>
      doesCategoryMatch(catVal, ic.name, ic.slug || slugifyCategory(ic.name))
    );

  return { activeBusinesses, bizMap, availableProducts, isInactiveCat };
}

// Get all active categories (or all categories when ?all=true for admins) with real store and product counts
router.get('/', async (req, res) => {
  try {
    const showAll = req.query.all === 'true';
    const onlyWithProducts = req.query.hasProducts === 'true';
    const query = showAll ? {} : { isActive: true };
    let categories = await Category.find(query).sort({ name: 1 }).lean();

    if (categories.length === 0 && !showAll) {
      const baseCategories = [
        { name: 'Food & Bakery', slug: 'food-bakery', icon: 'Cake', description: 'Artisanal bakeries, local cafes, and specialty delicacies', isActive: true },
        { name: 'Tech & Repairs', slug: 'tech-repairs', icon: 'Wrench', description: 'Mobile phone repairs, computer service, and electronics', isActive: true },
        { name: 'Apparel & Boutique', slug: 'apparel-boutique', icon: 'Shirt', description: 'Independent clothing, bespoke tailors, and jewelry makers', isActive: true },
        { name: 'Beauty & Wellness', slug: 'beauty-wellness', icon: 'Sparkles', description: 'Neighbourhood salons, barber shops, and wellness specialists', isActive: true },
        { name: 'Home & Crafts', slug: 'home-crafts', icon: 'Store', description: 'Handcrafted furniture, pottery, florists, and home essentials', isActive: true },
        { name: 'Grocery & Artisanal', slug: 'grocery-artisanal', icon: 'Store', description: 'Fresh farm produce, organic pantries, and local spices', isActive: true },
      ];
      await Category.insertMany(baseCategories);
      categories = await Category.find(query).sort({ name: 1 });
    }

    const { activeBusinesses, bizMap, availableProducts, isInactiveCat } =
      await loadActiveCatalogForCounts();

    let data = categories.map(c => {
      const doc = typeof (c as any).toObject === 'function' ? (c as any).toObject() : { ...c };
      const catName = (c.name || '').trim();
      const catSlug = (c.slug || slugifyCategory(catName)).toLowerCase().trim();

      const businessCount = activeBusinesses.filter(b =>
        doesCategoryMatch(b.category, catName, catSlug)
      ).length;

      const productCount = availableProducts.filter(p =>
        doesProductMatchCategory(
          p.category,
          bizMap.get(String(p.business))?.category,
          catName,
          catSlug,
          isInactiveCat
        )
      ).length;

      doc.businessCount = businessCount;
      doc.productCount = productCount;
      return doc;
    });

    if (onlyWithProducts) {
      data = data.filter(d => d.productCount > 0);
    }

    const parsedLimit = req.query.limit ? parseInt(String(req.query.limit), 10) : 0;
    if (parsedLimit > 0) {
      data = data.slice(0, Math.min(50, parsedLimit));
    }

    return res.json({
      success: true,
      data,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get single active category by slug or ID with store & available product counts
router.get('/:identifier', async (req, res) => {
  try {
    const ident = validateCategoryIdentifier(req.params.identifier);
    if (!ident) {
      return res.status(400).json({ success: false, message: 'Invalid category identifier or slug.' });
    }

    const category = await Category.findOne({
      $or: [{ _id: ident }, { slug: ident.toLowerCase() }],
    });

    if (!category || !category.isActive) {
      return res.status(404).json({
        success: false,
        message: 'Category not found or currently inactive.',
      });
    }

    const catSlug = (category.slug || slugifyCategory(category.name)).toLowerCase();
    const { activeBusinesses, bizMap, availableProducts, isInactiveCat } =
      await loadActiveCatalogForCounts();

    const businessCount = activeBusinesses.filter(b =>
      doesCategoryMatch(b.category, category.name, catSlug)
    ).length;

    const productCount = availableProducts.filter(p =>
      doesProductMatchCategory(
        p.category,
        bizMap.get(String(p.business))?.category,
        category.name,
        catSlug,
        isInactiveCat
      )
    ).length;

    const doc = typeof (category as any).toObject === 'function' ? (category as any).toObject() : { ...category };
    return res.json({
      success: true,
      data: {
        ...doc,
        businessCount,
        productCount,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get paginated products for an active category by slug or ID (delegates to shared product query)
router.get('/:identifier/products', async (req, res) => {
  try {
    const ident = validateCategoryIdentifier(req.params.identifier);
    if (!ident) {
      return res.status(400).json({ success: false, message: 'Invalid category identifier or slug.' });
    }

    const category = await Category.findOne({
      $or: [{ _id: ident }, { slug: ident.toLowerCase() }],
    });

    if (!category || !category.isActive) {
      return res.status(404).json({
        success: false,
        message: 'Category not found or currently inactive.',
      });
    }

    const result = await queryMarketplaceProducts({
      ...req.query,
      category: category.name,
    });

    return res.status(result.statusCode).json({
      ...result.body,
      category: {
        _id: String(category._id),
        name: category.name,
        slug: category.slug,
        description: category.description || '',
        icon: category.icon || 'Tag',
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin creates category
router.post('/', authenticateToken, requireRole('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { name, description, icon, image } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Category name is required.' });
    }

    const trimmedName = name.trim().replace(/\s+/g, ' ');
    if (trimmedName.length < 2) {
      return res.status(400).json({ success: false, message: 'Category name must be at least 2 characters.' });
    }

    const slug = slugifyCategory(trimmedName);
    if (!slug) {
      return res.status(400).json({ success: false, message: 'Category name must contain valid alphanumeric characters.' });
    }

    const normalizedTarget = normalizeCategoryName(trimmedName);
    const existingCats = await Category.find().select('_id name slug').lean();
    const duplicate = existingCats.find(
      c =>
        normalizeCategoryName(c.name) === normalizedTarget ||
        (c.slug && c.slug.toLowerCase() === slug)
    );
    if (duplicate) {
      return res.status(400).json({ success: false, message: `Category "${trimmedName}" already exists.` });
    }

    let safeImage = '';
    if (image !== undefined && String(image).trim() !== '') {
      const checkedImg = validateImageAssetInput(image);
      if (!checkedImg.valid) {
        return res.status(400).json({ success: false, message: checkedImg.message });
      }
      safeImage = checkedImg.url;
    }

    const newCat = await Category.create({
      name: trimmedName,
      slug,
      description: description?.trim() || '',
      icon: icon?.trim() || 'Tag',
      image: safeImage,
      isActive: true,
    });

    return res.status(201).json({
      success: true,
      message: 'Category created successfully.',
      data: newCat,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin updates category
router.put('/:id', authenticateToken, requireRole('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) {
      return res.status(404).json({ success: false, message: 'Category not found.' });
    }

    const { name, description, icon, image, isActive } = req.body;
    if (name !== undefined) {
      const trimmedName = String(name).trim().replace(/\s+/g, ' ');
      if (trimmedName.length < 2) {
        return res.status(400).json({ success: false, message: 'Category name must be at least 2 characters.' });
      }

      const nextSlug = slugifyCategory(trimmedName);
      if (!nextSlug) {
        return res.status(400).json({ success: false, message: 'Category name must contain valid alphanumeric characters.' });
      }

      const normalizedTarget = normalizeCategoryName(trimmedName);
      const otherCats = await Category.find({ _id: { $ne: req.params.id } }).select('_id name slug').lean();
      const duplicate = otherCats.find(
        c =>
          normalizeCategoryName(c.name) === normalizedTarget ||
          (c.slug && c.slug.toLowerCase() === nextSlug)
      );
      if (duplicate) {
        return res.status(400).json({ success: false, message: `Category "${trimmedName}" already exists.` });
      }

      category.name = trimmedName;
      category.slug = nextSlug;
    }

    if (description !== undefined) category.description = String(description).trim();
    if (icon !== undefined) category.icon = String(icon).trim();
    if (image !== undefined) {
      if (String(image).trim() === '') {
        category.image = '';
      } else {
        const checkedImg = validateImageAssetInput(image);
        if (!checkedImg.valid) {
          return res.status(400).json({ success: false, message: checkedImg.message });
        }
        category.image = checkedImg.url;
      }
    }
    if (isActive !== undefined) category.isActive = Boolean(isActive);

    await category.save();

    return res.json({
      success: true,
      message: 'Category updated successfully.',
      data: category,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin toggles category status
router.patch('/:id/toggle', authenticateToken, requireRole('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) {
      return res.status(404).json({ success: false, message: 'Category not found.' });
    }

    category.isActive = !category.isActive;
    await category.save();

    return res.json({
      success: true,
      message: `Category is now ${category.isActive ? 'active' : 'inactive'}.`,
      data: category,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Admin safe deletes category
router.delete('/:id', authenticateToken, requireRole('admin'), async (req: AuthRequest, res: Response) => {
  try {
    const category = await Category.findById(req.params.id);
    if (!category) {
      return res.status(404).json({ success: false, message: 'Category not found.' });
    }

    const safeRegex = new RegExp(`^${category.name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i');
    const [inUseBusinessCount, inUseProductCount] = await Promise.all([
      Business.countDocuments({
        isDeleted: { $ne: true },
        $or: [
          { category: category.name },
          { category: { $regex: safeRegex } },
        ],
      }),
      Product.countDocuments({
        $or: [
          { categoryId: String(category._id) },
          { category: category.name },
          { category: { $regex: safeRegex } },
        ],
      }),
    ]);

    if (inUseBusinessCount > 0 || inUseProductCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete category "${category.name}" because ${inUseProductCount} product(s) and ${inUseBusinessCount} store(s) reference it. Please reassign them or deactivate the category instead.`,
      });
    }

    await Category.findByIdAndDelete(req.params.id);
    return res.json({
      success: true,
      message: `Category "${category.name}" deleted successfully.`,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
