import { Router, Response } from 'express';
import { Business, DeliveryZone, Order, PlatformSetting, Product, User } from '../db/db.js';
import { authenticateToken, AuthRequest, optionalAuth, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import {
  buildDeliveryEstimateSummary,
  DeliveryZoneError,
  ensureNoZoneConflicts,
  evaluateBusinessDelivery,
  resolveEffectivePlatformDeliveryConfig,
  resolveValidBusinessCoordinates,
  validateAndNormalizeDeliveryZonePayload,
} from '../services/deliveryZone.service.js';
import { calculateIsOpenNow, getNextOpeningWindowLabel } from '../db/mongo.js';
import {
  evaluateMinimumOrderRequirement,
  normalizeAndAggregatePricingItems,
  PricingError,
  resolveBusinessMinOrderPaise,
  resolveProductOrVariantPricePaise,
} from '../services/pricing.service.js';
import { EvaluatedCartLine, evaluateOfferForCart } from '../services/offer.service.js';
import { fromPaise, toPaise } from '../utils/currency.js';

const router = Router();

function handleDeliveryZoneError(res: Response, error: any) {
  if (error instanceof DeliveryZoneError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  if (error instanceof PricingError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  if (error?.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: error.message });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || 'Unexpected delivery zone service error.',
  });
}

async function authorizeBusinessManager(
  businessId: string,
  reqUser: NonNullable<AuthRequest['user']>,
  requireActive = true
) {
  const business = await Business.findById(businessId);
  if (!business || business.isDeleted) {
    throw new DeliveryZoneError(404, 'Business storefront not found.', 'BUSINESS_NOT_FOUND');
  }

  const isAdmin = isAdminRole(reqUser.role);
  if (!isAdmin && String(business.owner) !== String(reqUser._id)) {
    throw new DeliveryZoneError(
      403,
      'Forbidden. You do not own this business.',
      'FORBIDDEN_NOT_OWNER'
    );
  }

  if (requireActive && !isAdmin && business.status !== 'active') {
    throw new DeliveryZoneError(
      403,
      'Storefront must be approved and active to manage delivery zones.',
      'STOREFRONT_NOT_ACTIVE'
    );
  }

  return business;
}

// Public: Get active delivery coverage zones and store delivery rules for a storefront
router.get('/business/:businessId', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const isPrivilegedOwnerOrAdmin =
      req.user &&
      (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));

    if (!isPrivilegedOwnerOrAdmin && business.status !== 'active') {
      return res.status(404).json({ success: false, message: 'Business storefront not found.' });
    }

    const [zones, platformSettingDoc, activePlatformZonesCount] = await Promise.all([
      DeliveryZone.find({
        business: String(business._id),
        scope: { $ne: 'platform' },
        isActive: true,
      })
        .sort({ priority: -1, createdAt: 1 })
        .lean(),
      PlatformSetting.findOne({ key: 'global' }).lean(),
      DeliveryZone.countDocuments({ scope: 'platform', isActive: true }),
    ]);

    const platformDeliveryCfg = resolveEffectivePlatformDeliveryConfig(platformSettingDoc);
    const coords = resolveValidBusinessCoordinates(business);
    const totalZonesCount = await DeliveryZone.countDocuments({
      business: String(business._id),
      scope: { $ne: 'platform' },
    });
    const isStoreOpenNow = business.openingHours
      ? calculateIsOpenNow(business.openingHours, business.timezone)
      : true;
    const nextOperatingWindow = business.openingHours
      ? getNextOpeningWindowLabel(business.openingHours, business.timezone)
      : null;

    const enrichedPublicZones = zones.map((z: any) => {
      const est = buildDeliveryEstimateSummary(
        z.estimatedTimeMin,
        z.estimatedTimeMax,
        isStoreOpenNow,
        nextOperatingWindow
      );
      return {
        ...z,
        estimateAvailable: est.estimateAvailable,
        estimateStatus: est.estimateStatus,
        estimateDisplay: est.estimateDisplay,
      };
    });

    const storeEstimate = buildDeliveryEstimateSummary(
      business.deliveryConfig?.estimatedTimeMin,
      business.deliveryConfig?.estimatedTimeMax,
      isStoreOpenNow,
      nextOperatingWindow
    );

    return res.json({
      success: true,
      data: {
        businessId: String(business._id),
        businessName: business.name,
        deliveryAvailable:
          platformDeliveryCfg.platformDeliveryEnabled &&
          platformDeliveryCfg.merchantDeliveryEnabled &&
          business.deliveryAvailable === true,
        pickupAvailable:
          platformDeliveryCfg.pickupEnabled && business.pickupAvailable === true,
        platformDeliveryConfig: {
          platformDeliveryEnabled: platformDeliveryCfg.platformDeliveryEnabled,
          pickupEnabled: platformDeliveryCfg.pickupEnabled,
          merchantDeliveryEnabled: platformDeliveryCfg.merchantDeliveryEnabled,
          thirdPartyDeliveryEnabled: platformDeliveryCfg.thirdPartyDeliveryEnabled,
          enforceGlobalServiceAreas: platformDeliveryCfg.enforceGlobalServiceAreas,
          maxDeliveryDistanceKm: platformDeliveryCfg.maxDeliveryDistanceKm,
          activePlatformZonesCount,
        },
        isStoreOpenNow,
        nextOperatingWindow,
        minOrderAmount: fromPaise(resolveBusinessMinOrderPaise(business)),
        minOrderAmountPaise: resolveBusinessMinOrderPaise(business),
        enforceZones: Boolean(business.deliveryConfig?.enforceZones) || totalZonesCount > 0,
        deliveryConfig: {
          enforceZones: Boolean(business.deliveryConfig?.enforceZones) || totalZonesCount > 0,
          defaultDeliveryFee: Number(business.deliveryConfig?.defaultDeliveryFee || 0),
          freeDeliveryThreshold:
            business.deliveryConfig?.freeDeliveryThreshold ?? null,
          estimatedTimeMin: storeEstimate.estimatedTimeMin,
          estimatedTimeMax: storeEstimate.estimatedTimeMax,
          estimateAvailable: storeEstimate.estimateAvailable,
          estimateDisplay: storeEstimate.estimateDisplay,
        },
        storeCoordinates: coords,
        zones: enrichedPublicZones,
      },
    });
  } catch (error: any) {
    return handleDeliveryZoneError(res, error);
  }
});

async function evaluateDeliveryAvailabilityFromPayload(
  req: AuthRequest,
  res: Response,
  rawPayload: Record<string, any>
) {
  const { businessId, deliveryType, address, addressId, subtotal, items, couponCode } =
    rawPayload || {};

  if (typeof businessId !== 'string' || !businessId.trim()) {
    return res.status(400).json({ success: false, message: 'businessId is required.' });
  }

  const mode: 'delivery' | 'pickup' = deliveryType === 'pickup' ? 'pickup' : 'delivery';
  if (deliveryType !== undefined && deliveryType !== 'delivery' && deliveryType !== 'pickup') {
    return res.status(400).json({
      success: false,
      message: 'deliveryType must be either "delivery" or "pickup".',
    });
  }

  const business: any = await Business.findById(businessId.trim()).lean();
  if (!business || business.isDeleted) {
    return res.status(404).json({ success: false, message: 'Business not found.' });
  }

  let resolvedAddress: Record<string, any> =
    address && typeof address === 'object' && !Array.isArray(address) ? { ...address } : {};

  // Allow authenticated user to evaluate against one of their OWN saved addresses by ID
  if (addressId !== undefined && addressId !== null) {
    if (typeof addressId !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Invalid addressId format.',
      });
    }
    const trimmedAddressId = addressId.trim();
    if (trimmedAddressId) {
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required to evaluate saved profile addresses.',
        });
      }
      const userDoc = await User.findById(req.user._id).select('addresses').lean();
      const saved = Array.isArray((userDoc as any)?.addresses)
        ? (userDoc as any).addresses.find((a: any) => String(a._id) === trimmedAddressId)
        : null;
      if (!saved) {
        return res.status(404).json({
          success: false,
          message: 'Saved delivery address not found in your account.',
        });
      }
      resolvedAddress = {
        addressId: String(saved._id),
        fullName: saved.fullName || '',
        phone: saved.phone || '',
        addressType: saved.addressType || 'Home',
        label: saved.label || saved.addressType || 'Home',
        houseNumber: saved.houseNumber || '',
        street: [saved.houseNumber, saved.street].filter(Boolean).join(', '),
        area: saved.area || '',
        landmark: saved.landmark || '',
        city: saved.city || '',
        state: saved.state || '',
        postalCode: saved.postalCode || '',
        country: saved.country || 'India',
        latitude: saved.latitude ?? null,
        longitude: saved.longitude ?? null,
      };
    }
  }

  let evaluatedSubtotal: number;
  let evaluatedSubtotalPaise = 0;
  let discountPaise = 0;
  if (items !== undefined) {
    const normalized = normalizeAndAggregatePricingItems(items);
    const prodIds = Array.from(new Set(normalized.map(i => i.productId)));
    const prods = await Product.find({
      _id: { $in: prodIds },
      isDeleted: { $ne: true },
    }).lean();
    const prodMap = new Map(prods.map(p => [String(p._id), p]));
    const evaluatedCartLines: EvaluatedCartLine[] = [];
    let sumPaise = 0;
    for (const item of normalized) {
      const prod = prodMap.get(item.productId);
      if (!prod || String(prod.business || '').trim() !== String(business._id) || !prod.isAvailable) {
        return res.status(400).json({
          success: false,
          message: 'Cart contains unavailable or cross-merchant items for delivery evaluation.',
        });
      }
      const resolved = resolveProductOrVariantPricePaise(prod, item.variantId);
      const lineSubtotalPaise = resolved.unitPricePaise * item.quantity;
      sumPaise += lineSubtotalPaise;
      evaluatedCartLines.push({
        productId: String(prod._id),
        category: prod.category || '',
        categoryId: prod.categoryId ? String(prod.categoryId) : null,
        lineSubtotal: fromPaise(lineSubtotalPaise),
      });
    }
    evaluatedSubtotalPaise = sumPaise;
    evaluatedSubtotal = fromPaise(sumPaise);

    try {
      const offerEvaluation = await evaluateOfferForCart({
        businessId: String(business._id),
        cartItems: evaluatedCartLines,
        fallbackSubtotal: evaluatedSubtotal,
        couponCode,
        customerId: req.user?._id ? String(req.user._id) : null,
      });
      discountPaise = offerEvaluation
        ? Math.max(0, Math.min(toPaise(offerEvaluation.discount), evaluatedSubtotalPaise))
        : 0;
    } catch {
      if (couponCode) {
        try {
          const autoOffer = await evaluateOfferForCart({
            businessId: String(business._id),
            cartItems: evaluatedCartLines,
            fallbackSubtotal: evaluatedSubtotal,
            customerId: req.user?._id ? String(req.user._id) : null,
          });
          discountPaise = autoOffer
            ? Math.max(0, Math.min(toPaise(autoOffer.discount), evaluatedSubtotalPaise))
            : 0;
        } catch {
          discountPaise = 0;
        }
      }
    }
  } else {
    const parsedSubtotal =
      subtotal !== undefined && subtotal !== null && subtotal !== ''
        ? Number(subtotal)
        : 0;
    if (!Number.isFinite(parsedSubtotal) || parsedSubtotal < 0) {
      return res.status(400).json({
        success: false,
        message: 'subtotal must be a non-negative number.',
      });
    }
    evaluatedSubtotalPaise = toPaise(parsedSubtotal);
    evaluatedSubtotal = fromPaise(evaluatedSubtotalPaise);
  }

  const [zones, platformSettingDoc, platformZones] = await Promise.all([
    DeliveryZone.find({ business: String(business._id), scope: { $ne: 'platform' } }),
    PlatformSetting.findOne({ key: 'global' }).lean(),
    DeliveryZone.find({ scope: 'platform' }).lean(),
  ]);
  const platformDeliveryCfg = resolveEffectivePlatformDeliveryConfig(platformSettingDoc);
  const evaluation = evaluateBusinessDelivery({
    business,
    zones,
    deliveryType: mode,
    address: resolvedAddress,
    subtotal: evaluatedSubtotal,
    platformDeliveryConfig: platformDeliveryCfg,
    platformZones: platformZones as any,
  });

  const minimumOrder = evaluateMinimumOrderRequirement({
    business,
    deliveryType: mode,
    deliveryEvaluation: evaluation,
    subtotalPaise: evaluatedSubtotalPaise,
    discountPaise,
    deliveryFeePaise: Math.max(0, toPaise(evaluation.finalDeliveryFee)),
  });
  evaluation.effectiveMinOrder = minimumOrder.requiredMinimumAmount;
  evaluation.meetsMinOrder = minimumOrder.meetsMinOrder;
  evaluation.shortfallForMinOrder = minimumOrder.shortfallAmount;

  return res.json({
    success: true,
    data: {
      ...evaluation,
      minimumOrder,
    },
  });
}

// Public / Customer: Evaluate real-time delivery availability, matching zone, estimate, and charges
router.post('/check', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    return await evaluateDeliveryAvailabilityFromPayload(req, res, req.body || {});
  } catch (error: any) {
    return handleDeliveryZoneError(res, error);
  }
});

// Public / Customer: Dedicated delivery estimate retrieval endpoint (POST body)
router.post('/estimate', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    return await evaluateDeliveryAvailabilityFromPayload(req, res, req.body || {});
  } catch (error: any) {
    return handleDeliveryZoneError(res, error);
  }
});

// Public / Customer: Dedicated delivery estimate retrieval endpoint (GET query params)
router.get('/business/:businessId/estimate', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const q = req.query;
    const lat = q.latitude !== undefined ? Number(q.latitude) : undefined;
    const lng = q.longitude !== undefined ? Number(q.longitude) : undefined;
    return await evaluateDeliveryAvailabilityFromPayload(req, res, {
      businessId: req.params.businessId,
      deliveryType: typeof q.deliveryType === 'string' ? q.deliveryType : 'delivery',
      addressId: typeof q.addressId === 'string' ? q.addressId : undefined,
      subtotal: q.subtotal,
      address: {
        postalCode: typeof q.postalCode === 'string' ? q.postalCode : undefined,
        area: typeof q.area === 'string' ? q.area : undefined,
        street: typeof q.street === 'string' ? q.street : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        state: typeof q.state === 'string' ? q.state : undefined,
        country: typeof q.country === 'string' ? q.country : undefined,
        ...(lat !== undefined && Number.isFinite(lat) ? { latitude: lat } : {}),
        ...(lng !== undefined && Number.isFinite(lng) ? { longitude: lng } : {}),
      },
    });
  } catch (error: any) {
    return handleDeliveryZoneError(res, error);
  }
});

// Merchant / Admin: List all delivery zones (active & inactive) with historical order reference counts
router.get(
  '/merchant/:businessId',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const business = await authorizeBusinessManager(
        req.params.businessId,
        req.user!,
        true
      );

      const zones = await DeliveryZone.find({ business: String(business._id) })
        .sort({ priority: -1, createdAt: 1 })
        .lean();

      const orderStats = await Order.aggregate([
        {
          $match: {
            business: String(business._id),
            deliveryZoneId: { $ne: null },
          },
        },
        {
          $group: {
            _id: '$deliveryZoneId',
            orderCount: { $sum: 1 },
            deliveryFeeTotal: { $sum: { $ifNull: ['$deliveryFee', 0] } },
          },
        },
      ]);

      const statsMap = new Map<string, { orderCount: number; deliveryFeeTotal: number }>(
        orderStats.map((row: any) => [
          String(row._id),
          {
            orderCount: Number(row.orderCount || 0),
            deliveryFeeTotal: Number(Number(row.deliveryFeeTotal || 0).toFixed(2)),
          },
        ])
      );

      const enrichedZones = zones.map(z => {
        const stats = statsMap.get(String(z._id)) || { orderCount: 0, deliveryFeeTotal: 0 };
        return {
          ...z,
          orderCount: stats.orderCount,
          deliveryFeeTotal: stats.deliveryFeeTotal,
          canDelete: stats.orderCount === 0,
        };
      });

      const activeCount = enrichedZones.filter(z => z.isActive).length;
      const totalZoneOrders = enrichedZones.reduce((sum, z) => sum + z.orderCount, 0);

      return res.json({
        success: true,
        data: {
          businessId: String(business._id),
          businessName: business.name,
          deliveryAvailable: business.deliveryAvailable === true,
          pickupAvailable: business.pickupAvailable === true,
          minOrderAmount: Number(business.minOrderAmount || 0),
          storeCoordinates: resolveValidBusinessCoordinates(business),
          deliveryConfig: {
            enforceZones: Boolean(business.deliveryConfig?.enforceZones) || zones.length > 0,
            thirdPartyDeliveryEnabled: Boolean(business.deliveryConfig?.thirdPartyDeliveryEnabled),
            defaultDeliveryFee: Number(business.deliveryConfig?.defaultDeliveryFee || 0),
            freeDeliveryThreshold: business.deliveryConfig?.freeDeliveryThreshold ?? null,
            estimatedTimeMin: business.deliveryConfig?.estimatedTimeMin ?? null,
            estimatedTimeMax: business.deliveryConfig?.estimatedTimeMax ?? null,
          },
          summary: {
            totalZones: enrichedZones.length,
            activeZones: activeCount,
            inactiveZones: enrichedZones.length - activeCount,
            totalZoneOrders,
          },
          zones: enrichedZones,
        },
      });
    } catch (error: any) {
      return handleDeliveryZoneError(res, error);
    }
  }
);

// Merchant / Admin: Create a new delivery zone
router.post(
  '/',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const requestedBizId =
        typeof req.body?.businessId === 'string' && req.body.businessId.trim()
          ? req.body.businessId.trim()
          : '';

      if (!requestedBizId) {
        return res.status(400).json({ success: false, message: 'businessId is required.' });
      }

      const business = await authorizeBusinessManager(requestedBizId, req.user!, true);
      const normalized = validateAndNormalizeDeliveryZonePayload(req.body, business);
      const existingZones = await DeliveryZone.find({ business: String(business._id) }).lean();

      ensureNoZoneConflicts(normalized, existingZones as any);

      const zone = await DeliveryZone.create({
        business: String(business._id),
        ...normalized,
      });

      if (!business.deliveryConfig?.enforceZones) {
        await Business.findByIdAndUpdate(business._id, {
          $set: { 'deliveryConfig.enforceZones': true },
        });
      }

      return res.status(201).json({
        success: true,
        message: 'Delivery zone created successfully.',
        data: {
          ...zone.toObject(),
          orderCount: 0,
          deliveryFeeTotal: 0,
          canDelete: true,
        },
      });
    } catch (error: any) {
      return handleDeliveryZoneError(res, error);
    }
  }
);

// Merchant / Admin: Update an existing delivery zone (never mutates historical Order snapshots)
router.put(
  '/:zoneId',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const zone = await DeliveryZone.findById(req.params.zoneId);
      if (!zone) {
        return res.status(404).json({ success: false, message: 'Delivery zone not found.' });
      }

      const business = await authorizeBusinessManager(String(zone.business), req.user!, true);
      const normalized = validateAndNormalizeDeliveryZonePayload(
        req.body,
        business,
        zone.toObject()
      );
      const existingZones = await DeliveryZone.find({ business: String(business._id) }).lean();

      ensureNoZoneConflicts(normalized, existingZones as any, String(zone._id));

      Object.assign(zone, normalized);
      await zone.save();

      const orderCount = await Order.countDocuments({
        business: String(business._id),
        $or: [
          { deliveryZoneId: String(zone._id) },
          { 'deliverySnapshot.zoneId': String(zone._id) },
        ],
      });

      return res.json({
        success: true,
        message: 'Delivery zone updated successfully.',
        data: {
          ...zone.toObject(),
          orderCount,
          canDelete: orderCount === 0,
        },
      });
    } catch (error: any) {
      return handleDeliveryZoneError(res, error);
    }
  }
);

// Merchant / Admin: Activate or deactivate a delivery zone
router.patch(
  '/:zoneId/toggle',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const zone = await DeliveryZone.findById(req.params.zoneId);
      if (!zone) {
        return res.status(404).json({ success: false, message: 'Delivery zone not found.' });
      }

      const business = await authorizeBusinessManager(String(zone.business), req.user!, true);

      const nextActive =
        typeof req.body?.isActive === 'boolean' ? req.body.isActive : !zone.isActive;

      const normalized = validateAndNormalizeDeliveryZonePayload(
        { isActive: nextActive },
        business,
        zone.toObject()
      );
      const existingZones = await DeliveryZone.find({ business: String(business._id) }).lean();

      ensureNoZoneConflicts(normalized, existingZones as any, String(zone._id));

      zone.isActive = nextActive;
      await zone.save();

      const orderCount = await Order.countDocuments({
        business: String(business._id),
        $or: [
          { deliveryZoneId: String(zone._id) },
          { 'deliverySnapshot.zoneId': String(zone._id) },
        ],
      });

      return res.json({
        success: true,
        message: nextActive
          ? `Delivery zone "${zone.name}" activated.`
          : `Delivery zone "${zone.name}" deactivated.`,
        data: {
          ...zone.toObject(),
          orderCount,
          canDelete: orderCount === 0,
        },
      });
    } catch (error: any) {
      return handleDeliveryZoneError(res, error);
    }
  }
);

// Merchant / Admin: Safely delete a delivery zone (blocked when historical orders reference it)
router.delete(
  '/:zoneId',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const zone = await DeliveryZone.findById(req.params.zoneId);
      if (!zone) {
        return res.status(404).json({ success: false, message: 'Delivery zone not found.' });
      }

      const business = await authorizeBusinessManager(String(zone.business), req.user!, true);

      const referencedOrdersCount = await Order.countDocuments({
        business: String(business._id),
        $or: [
          { deliveryZoneId: String(zone._id) },
          { 'deliverySnapshot.zoneId': String(zone._id) },
        ],
      });

      if (referencedOrdersCount > 0) {
        return res.status(409).json({
          success: false,
          code: 'ZONE_REFERENCED_BY_ORDERS',
          message: `Cannot delete delivery zone "${zone.name}" because it is referenced by ${referencedOrdersCount} historical order(s). Deactivate the zone instead to stop new orders while preserving order records.`,
        });
      }

      await DeliveryZone.deleteOne({ _id: zone._id });

      return res.json({
        success: true,
        message: `Delivery zone "${zone.name}" deleted.`,
      });
    } catch (error: any) {
      return handleDeliveryZoneError(res, error);
    }
  }
);

// Merchant / Admin: View orders & zone customers placed inside a specific delivery zone
router.get(
  '/:zoneId/orders',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const zone = await DeliveryZone.findById(req.params.zoneId).lean();
      if (!zone) {
        return res.status(404).json({ success: false, message: 'Delivery zone not found.' });
      }

      const business = await authorizeBusinessManager(String(zone.business), req.user!, true);

      const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
      const orders = await Order.find({
        business: String(business._id),
        $or: [
          { deliveryZoneId: String(zone._id) },
          { 'deliverySnapshot.zoneId': String(zone._id) },
        ],
      })
        .sort({ createdAt: -1 })
        .limit(limit)
        .select(
          'orderNumber customer customerName phone deliveryAddress subtotal discount deliveryFee totalAmount orderStatus paymentStatus deliverySnapshot createdAt'
        )
        .lean();

      const customerSummaryMap = new Map<
        string,
        {
          customerId: string;
          customerName: string;
          phone: string;
          orderCount: number;
          totalSpent: number;
          lastOrderAt: Date;
        }
      >();

      for (const ord of orders) {
        const custId = String(ord.customer);
        const existing = customerSummaryMap.get(custId);
        if (!existing) {
          customerSummaryMap.set(custId, {
            customerId: custId,
            customerName: ord.customerName,
            phone: ord.phone,
            orderCount: 1,
            totalSpent: Number(ord.totalAmount || 0),
            lastOrderAt: ord.createdAt,
          });
        } else {
          existing.orderCount += 1;
          existing.totalSpent = Number((existing.totalSpent + Number(ord.totalAmount || 0)).toFixed(2));
        }
      }

      return res.json({
        success: true,
        data: {
          zone,
          orders,
          customers: Array.from(customerSummaryMap.values()),
        },
      });
    } catch (error: any) {
      return handleDeliveryZoneError(res, error);
    }
  }
);

export default router;
