import { Router, Response } from 'express';
import { Product, Business, Category, Order } from '../db/db.js';
import { authenticateToken, AuthRequest, optionalAuth, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import { escapeRegex } from '../utils/offerHelpers.js';
import {
  doesCategoryMatch,
  queryMarketplaceProducts,
  slugifyCategory,
} from '../services/productQuery.js';
import {
  computeProductSummaryFromVariants,
  SanitizedVariant,
  validateAndNormalizeVariant,
  validateVariantCollection,
  VariantValidationError,
} from '../utils/variantValidation.js';

const router = Router();

function formatProductPayload(doc: any, includeInactiveVariants: boolean) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  const allVariants: SanitizedVariant[] = Array.isArray(plain.variants) ? plain.variants : [];
  const hasVariants = Boolean(plain.hasVariants && allVariants.length > 0);
  const visibleVariants = includeInactiveVariants
    ? allVariants
    : allVariants.filter(v => v.isActive !== false);

  const summary = hasVariants ? computeProductSummaryFromVariants(allVariants) : null;

  return {
    ...plain,
    hasVariants,
    variants: visibleVariants,
    variantAttributes: summary ? summary.variantAttributes : [],
    minVariantPrice: summary ? summary.minVariantPrice : null,
    maxVariantPrice: summary ? summary.maxVariantPrice : null,
  };
}

async function authorizeProductWrite(
  productId: string,
  user: NonNullable<AuthRequest['user']>,
  unauthorizedMessage: string,
  requireActiveBusiness = true
) {
  const product = await Product.findById(productId);
  if (!product) {
    return { status: 404 as const, message: 'Product not found.' };
  }

  const business = await Business.findById(product.business);
  if (!business || business.isDeleted) {
    return { status: 404 as const, message: 'Associated business not found.' };
  }

  const admin = isAdminRole(user.role);
  if (!admin && String(business.owner) !== String(user._id)) {
    return { status: 403 as const, message: unauthorizedMessage };
  }
  if (requireActiveBusiness && !admin && business.status !== 'active') {
    return {
      status: 403 as const,
      message: 'Storefront must be approved and active before managing products.',
    };
  }

  return { status: 200 as const, product, business, isAdmin: admin };
}

function applyVariantSummaryUpdate(product: any, variants: SanitizedVariant[]) {
  const summary = computeProductSummaryFromVariants(variants);
  product.variants = variants;
  product.hasVariants = summary.hasVariants;
  product.variantAttributes = summary.variantAttributes;
  if (summary.hasVariants) {
    product.stock = summary.totalActiveStock;
    if (summary.lowestEffectiveVariant) {
      product.price = summary.lowestEffectiveVariant.price;
      product.discountPrice = summary.lowestEffectiveVariant.discountPrice;
    }
  } else {
    product.stock = 0;
  }
}

// Marketplace product search & advanced filtering (delegates to shared MongoDB query service)
router.get('/', async (req, res) => {
  try {
    const result = await queryMarketplaceProducts(req.query);
    return res.status(result.statusCode).json(result.body);
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Lightweight autocomplete suggestions for marketplace search (active stores, active categories & available products only)
router.get('/suggestions', async (req, res) => {
  try {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim().replace(/\s+/g, ' ') : '';
    if (rawQ.length < 2) {
      return res.json({
        success: true,
        data: { products: [], categories: [], businesses: [] },
      });
    }

    const [activeBusinesses, inactiveCategories] = await Promise.all([
      Business.find({
        status: 'active',
        isDeleted: { $ne: true },
      })
        .select('_id name slug city category')
        .lean(),
      Category.find({ isActive: false }).select('name slug').lean(),
    ]);

    if (activeBusinesses.length === 0) {
      return res.json({
        success: true,
        data: { products: [], categories: [], businesses: [] },
      });
    }

    const isCategoryInactive = (catVal?: string | null) =>
      Boolean(catVal) &&
      inactiveCategories.some(ic =>
        doesCategoryMatch(catVal, ic.name, ic.slug || slugifyCategory(ic.name))
      );

    const bizMap = new Map(activeBusinesses.map(b => [String(b._id), b]));
    const activeBizIds = Array.from(bizMap.keys());
    const rx = new RegExp(escapeRegex(rawQ), 'i');

    const [matchingProducts, distinctCategories] = await Promise.all([
      Product.find({
        business: { $in: activeBizIds },
        isAvailable: true,
        stock: { $gt: 0 },
        $or: [
          { name: rx },
          { sku: rx },
          { 'variants.sku': rx },
          { 'variants.name': rx },
          { category: rx },
          { tags: rx },
        ],
      })
        .select('_id name category price discountPrice images business sku hasVariants variants')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      Product.distinct('category', {
        business: { $in: activeBizIds },
        isAvailable: true,
        category: rx,
      }),
    ]);

    const products = matchingProducts
      .filter((p: any) => !isCategoryInactive(p.category))
      .slice(0, 6)
      .map((p: any) => {
        const biz = bizMap.get(String(p.business));
        return {
          _id: String(p._id),
          name: p.name,
          category: p.category,
          price: p.discountPrice ?? p.price,
          image: Array.isArray(p.images) ? p.images[0] : '',
          businessName: biz?.name || '',
        };
      });

    const categories = (distinctCategories as string[])
      .filter(cat => Boolean(cat) && !isCategoryInactive(cat))
      .slice(0, 4);

    const businesses = activeBusinesses
      .filter(b => rx.test(b.name || ''))
      .slice(0, 4)
      .map(b => ({
        _id: String(b._id),
        name: b.name,
        slug: b.slug,
        city: b.city,
      }));

    return res.json({
      success: true,
      data: { products, categories, businesses },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get products by business (checks storefront active status for public callers)
router.get('/business/:businessId', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }
    const isPrivilegedViewer =
      req.user && (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));
    if (business.status !== 'active' && !isPrivilegedViewer) {
      return res.status(404).json({ success: false, message: 'Business products unavailable.' });
    }

    const queryFilter: Record<string, any> = { business: req.params.businessId };
    if (!isPrivilegedViewer) {
      queryFilter.isAvailable = true;
      const inactiveCategories = await Category.find({ isActive: false }).select('name slug').lean();
      if (inactiveCategories.length > 0) {
        const distinctCats = (await Product.distinct('category', queryFilter)) as string[];
        const blockedCats = distinctCats.filter(cat =>
          inactiveCategories.some(ic => doesCategoryMatch(cat, ic.name, ic.slug || slugifyCategory(ic.name)))
        );
        if (blockedCats.length > 0) {
          queryFilter.category = { $nin: blockedCats };
        }
      }
    }

    const products = await Product.find(queryFilter).sort({ createdAt: -1 });
    return res.json({
      success: true,
      data: products.map(p => formatProductPayload(p, Boolean(isPrivilegedViewer))),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get single product with storefront info (only exposes products from approved active storefronts to public)
router.get('/:id', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }
    const business = await Business.findById(product.business);
    const isPrivilegedViewer =
      req.user &&
      business &&
      (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));

    if (!business || business.isDeleted || (business.status !== 'active' && !isPrivilegedViewer)) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    if (!isPrivilegedViewer) {
      const inactiveCategories = await Category.find({ isActive: false }).select('name slug').lean();
      if (
        inactiveCategories.some(ic =>
          doesCategoryMatch(product.category, ic.name, ic.slug || slugifyCategory(ic.name))
        )
      ) {
        return res.status(404).json({ success: false, message: 'Product not found.' });
      }
    }

    const formatted = formatProductPayload(product, Boolean(isPrivilegedViewer));
    return res.json({
      success: true,
      data: {
        ...formatted,
        businessName: business.name,
        businessSlug: business.slug,
        businessCity: business.city,
        businessState: business.state,
        businessInfo: {
          _id: String(business._id),
          name: business.name,
          slug: business.slug,
          category: business.category,
          city: business.city,
          state: business.state,
          logo: business.logo || '',
          rating: business.rating || 0,
          reviewCount: business.reviewCount || 0,
          pickupAvailable: business.pickupAvailable,
          deliveryAvailable: business.deliveryAvailable,
        },
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Create product
router.post('/', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const {
      businessId,
      name,
      description,
      price,
      discountPrice,
      category,
      images,
      stock,
      isAvailable = true,
      sku,
      tags,
      variants,
    } = req.body;

    const hasIncomingVariants = Array.isArray(variants) && variants.length > 0;
    if (!businessId || !name || (!hasIncomingVariants && (price === undefined || price === null || price === ''))) {
      return res.status(400).json({
        success: false,
        message: 'businessId, name, and price (or at least one variant) are required.',
      });
    }

    const business = await Business.findById(businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'You are not authorized to add products to this business.' });
    }
    if (!isAdminRole(req.user!.role) && business.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Storefront must be approved and active before managing products.' });
    }

    let sanitizedVariants: SanitizedVariant[] = [];
    if (variants !== undefined) {
      sanitizedVariants = validateVariantCollection(variants);
    }

    const summary = computeProductSummaryFromVariants(sanitizedVariants);

    let resolvedPrice = 0;
    let resolvedDiscountPrice: number | null = null;
    let resolvedStock = 0;

    if (summary.hasVariants && summary.lowestEffectiveVariant) {
      resolvedPrice = summary.lowestEffectiveVariant.price;
      resolvedDiscountPrice = summary.lowestEffectiveVariant.discountPrice;
      resolvedStock = summary.totalActiveStock;
    } else {
      const parsedPrice = Number(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        return res.status(400).json({ success: false, message: 'Product price must be a non-negative number.' });
      }
      resolvedPrice = Number(parsedPrice.toFixed(2));

      if (discountPrice !== undefined && discountPrice !== null && String(discountPrice).trim() !== '') {
        const parsedDiscount = Number(discountPrice);
        if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount > resolvedPrice) {
          return res.status(400).json({
            success: false,
            message: 'Discount price must be non-negative and cannot exceed regular price.',
          });
        }
        resolvedDiscountPrice = Number(parsedDiscount.toFixed(2));
      }

      const rawStock = stock !== undefined && stock !== null && String(stock).trim() !== '' ? Number(stock) : 10;
      if (!Number.isFinite(rawStock) || !Number.isInteger(rawStock) || rawStock < 0) {
        return res.status(400).json({ success: false, message: 'Stock must be a non-negative integer.' });
      }
      resolvedStock = rawStock;
    }

    const newProduct = await Product.create({
      business: businessId,
      name: String(name).trim(),
      description: description || '',
      price: resolvedPrice,
      discountPrice: resolvedDiscountPrice,
      category: category || 'General',
      images:
        Array.isArray(images) && images.length > 0
          ? images
          : ['https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80'],
      stock: resolvedStock,
      isAvailable: Boolean(isAvailable),
      sku: sku || '',
      tags: Array.isArray(tags) ? tags : [],
      hasVariants: summary.hasVariants,
      variantAttributes: summary.variantAttributes,
      variants: sanitizedVariants,
    });

    return res.status(201).json({
      success: true,
      message: 'Product added successfully.',
      data: formatProductPayload(newProduct, true),
    });
  } catch (error: any) {
    if (error instanceof VariantValidationError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update product
router.put('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to modify this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product } = authz;

    if (req.body?.business !== undefined && String(req.body.business) !== String(product.business)) {
      return res.status(403).json({ success: false, message: 'Forbidden. Cannot reassign product to another business.' });
    }

    const {
      business: _b,
      _id: _id,
      createdAt: _c,
      updatedAt: _u,
      variants: incomingVariants,
      variantAttributes: _va,
      hasVariants: _hv,
      ...safeBody
    } = req.body || {};

    if (incomingVariants !== undefined) {
      const sanitizedVariants = validateVariantCollection(incomingVariants);
      const removedActiveVariantIds = (product.variants || [])
        .map((v: any) => String(v._id))
        .filter((oldId: string) => !sanitizedVariants.some(nv => nv._id === oldId));

      if (removedActiveVariantIds.length > 0) {
        const activeOrderExists = await Order.exists({
          'items.product': String(product._id),
          'items.variantId': { $in: removedActiveVariantIds },
          orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
        });
        if (activeOrderExists) {
          return res.status(409).json({
            success: false,
            message: 'Cannot remove variants with active in-progress orders. Deactivate those variants instead.',
          });
        }
      }

      applyVariantSummaryUpdate(product, sanitizedVariants);
      if (!product.hasVariants && safeBody.stock !== undefined) {
        const parsedStock = Number(safeBody.stock);
        if (!Number.isFinite(parsedStock) || !Number.isInteger(parsedStock) || parsedStock < 0) {
          return res.status(400).json({ success: false, message: 'Stock must be a non-negative integer.' });
        }
        product.stock = parsedStock;
      }
      if (!product.hasVariants && safeBody.price !== undefined) {
        const parsedPrice = Number(safeBody.price);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
          return res.status(400).json({ success: false, message: 'Price must be a non-negative number.' });
        }
        product.price = Number(parsedPrice.toFixed(2));
      }
      if (!product.hasVariants && safeBody.discountPrice !== undefined) {
        product.discountPrice = safeBody.discountPrice ? Number(safeBody.discountPrice) : null;
      }
    } else if (!product.hasVariants) {
      if (safeBody.price !== undefined) {
        const parsedPrice = Number(safeBody.price);
        if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
          return res.status(400).json({ success: false, message: 'Price must be a non-negative number.' });
        }
        product.price = Number(parsedPrice.toFixed(2));
      }
      if (safeBody.discountPrice !== undefined) {
        if (safeBody.discountPrice === null || safeBody.discountPrice === '') {
          product.discountPrice = null;
        } else {
          const parsedDiscount = Number(safeBody.discountPrice);
          if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount > product.price) {
            return res.status(400).json({
              success: false,
              message: 'Discount price must be non-negative and cannot exceed regular price.',
            });
          }
          product.discountPrice = Number(parsedDiscount.toFixed(2));
        }
      }
      if (safeBody.stock !== undefined) {
        const parsedStock = Number(safeBody.stock);
        if (!Number.isFinite(parsedStock) || !Number.isInteger(parsedStock) || parsedStock < 0) {
          return res.status(400).json({ success: false, message: 'Stock must be a non-negative integer.' });
        }
        product.stock = parsedStock;
      }
    }

    if (typeof safeBody.name === 'string' && safeBody.name.trim()) product.name = safeBody.name.trim();
    if (safeBody.description !== undefined) product.description = String(safeBody.description || '');
    if (safeBody.category !== undefined) product.category = safeBody.category || 'General';
    if (Array.isArray(safeBody.images)) product.images = safeBody.images;
    if (safeBody.isAvailable !== undefined) product.isAvailable = Boolean(safeBody.isAvailable);
    if (safeBody.sku !== undefined) product.sku = String(safeBody.sku || '');
    if (Array.isArray(safeBody.tags)) product.tags = safeBody.tags;

    await product.save();

    return res.json({
      success: true,
      message: 'Product updated successfully.',
      data: formatProductPayload(product, true),
    });
  } catch (error: any) {
    if (error instanceof VariantValidationError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Add single variant to existing product
router.post('/:id/variants', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product } = authz;

    const newVariant = validateAndNormalizeVariant(req.body || {});
    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];

    const validatedCollection = validateVariantCollection([...existing, newVariant]);
    applyVariantSummaryUpdate(product, validatedCollection);
    await product.save();

    const savedVariant = (product.variants || []).find((v: any) => v._id === newVariant._id) || newVariant;

    return res.status(201).json({
      success: true,
      message: 'Product variant added successfully.',
      data: formatProductPayload(product, true),
      variant: savedVariant,
    });
  } catch (error: any) {
    if (error instanceof VariantValidationError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update an existing product variant
router.put('/:id/variants/:variantId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product } = authz;

    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];
    const targetIdx = existing.findIndex((v: any) => String(v._id) === String(req.params.variantId));
    if (targetIdx === -1) {
      return res.status(404).json({ success: false, message: 'Variant not found.' });
    }

    const mergedInput = {
      ...existing[targetIdx],
      ...(req.body || {}),
      _id: existing[targetIdx]._id,
    };
    const updatedVariant = validateAndNormalizeVariant(mergedInput, { existingId: existing[targetIdx]._id });
    const nextList = [...existing];
    nextList[targetIdx] = updatedVariant;

    const validatedCollection = validateVariantCollection(nextList);
    applyVariantSummaryUpdate(product, validatedCollection);
    await product.save();

    return res.json({
      success: true,
      message: 'Product variant updated successfully.',
      data: formatProductPayload(product, true),
      variant: updatedVariant,
    });
  } catch (error: any) {
    if (error instanceof VariantValidationError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Toggle variant active status
router.patch('/:id/variants/:variantId/toggle', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product } = authz;

    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];
    const targetIdx = existing.findIndex((v: any) => String(v._id) === String(req.params.variantId));
    if (targetIdx === -1) {
      return res.status(404).json({ success: false, message: 'Variant not found.' });
    }

    const nextActive =
      typeof req.body?.isActive === 'boolean' ? req.body.isActive : !existing[targetIdx].isActive;
    existing[targetIdx].isActive = nextActive;

    const validatedCollection = validateVariantCollection(existing);
    applyVariantSummaryUpdate(product, validatedCollection);
    await product.save();

    return res.json({
      success: true,
      message: `Variant ${nextActive ? 'activated' : 'deactivated'} successfully.`,
      data: formatProductPayload(product, true),
      variant: existing[targetIdx],
    });
  } catch (error: any) {
    if (error instanceof VariantValidationError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Safely delete a product variant (blocks deletion if active in-progress orders exist)
router.delete('/:id/variants/:variantId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to manage variants for this product.'
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }
    const { product } = authz;

    const existing = Array.isArray(product.variants)
      ? product.variants.map((v: any) => (typeof v?.toObject === 'function' ? v.toObject() : { ...v }))
      : [];
    const target = existing.find((v: any) => String(v._id) === String(req.params.variantId));
    if (!target) {
      return res.status(404).json({ success: false, message: 'Variant not found.' });
    }

    const activeOrderUsingVariant = await Order.exists({
      'items.product': String(product._id),
      'items.variantId': String(req.params.variantId),
      orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
    });
    if (activeOrderUsingVariant) {
      return res.status(409).json({
        success: false,
        message:
          'Cannot delete this variant because active orders reference it. Deactivate the variant instead.',
      });
    }

    const remaining = existing.filter((v: any) => String(v._id) !== String(req.params.variantId));
    applyVariantSummaryUpdate(product, remaining);
    await product.save();

    return res.json({
      success: true,
      message: 'Variant deleted successfully.',
      data: formatProductPayload(product, true),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Delete product
router.delete('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const authz = await authorizeProductWrite(
      req.params.id,
      req.user!,
      'Unauthorized to delete this product.',
      false
    );
    if (authz.status !== 200) {
      return res.status(authz.status).json({ success: false, message: authz.message });
    }

    await Product.findByIdAndDelete(req.params.id);
    return res.json({
      success: true,
      message: 'Product deleted successfully.',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
