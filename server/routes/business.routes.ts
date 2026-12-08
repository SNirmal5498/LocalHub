import { Router, Response } from 'express';
import bcrypt from 'bcryptjs';
import { AuditLog, Business, Product, Service, Offer, Order, Notification, PlatformSetting, User, calculateIsOpenNow } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole, optionalAuth } from '../middleware/auth.js';
import { isAdminRole, verifyBusinessOwnership } from '../middleware/rbac.js';
import { geocodeAddress, isSanFranciscoPlaceholder, isValidCoordinate } from '../utils/geocoder.js';
import { isIndiaCountry } from '../utils/addressValidation.js';
import { validateVerificationDocumentPayload } from './upload.routes.js';
import {
  reconcileOwnedImageReplacements,
  resolvePrivateAttachmentBuffer,
  validateImageAssetInput,
} from '../services/secureUpload.service.js';
import { queryMarketplaceProducts } from '../services/productQuery.js';
import { fromPaise, toPaise } from '../utils/currency.js';
import { getEffectivePlatformSettings } from '../services/superAdminPlatformSettings.service.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { escapeRegex } from '../utils/offerHelpers.js';
import { validateStrictPagination } from '../utils/schema.js';
import { businessListQuerySchema, geocodeQuerySchema } from '../validation/schemas.js';

const router = Router();
const publicSearchLimiter = createRateLimiter(RATE_LIMIT_POLICIES.publicSearch);
const geocodeLimiter = createRateLimiter(RATE_LIMIT_POLICIES.geocode);
const merchantCatalogWriteLimiter = createRateLimiter(RATE_LIMIT_POLICIES.merchantCatalogWrite);
const VALID_BUSINESS_IDENTIFIER = /^[a-zA-Z0-9_-]{1,120}$/;
const MAX_MIN_ORDER_AMOUNT_INR = 10_000_000;

function parseMinOrderAmountInput(
  raw: unknown
): { amount: number; paise: number } | { error: string } {
  if (
    raw === null ||
    raw === undefined ||
    typeof raw === 'boolean' ||
    Array.isArray(raw) ||
    typeof raw === 'object'
  ) {
    return { error: 'minOrderAmount must be a non-negative number (0 for no minimum).' };
  }
  const numeric =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw.trim())
        : NaN;

  if (!Number.isFinite(numeric) || numeric < 0) {
    return { error: 'minOrderAmount must be a valid non-negative number (0 for no minimum).' };
  }
  if (numeric > MAX_MIN_ORDER_AMOUNT_INR) {
    return { error: `minOrderAmount cannot exceed ₹${MAX_MIN_ORDER_AMOUNT_INR.toLocaleString('en-IN')}.` };
  }
  const paise = toPaise(numeric);
  return {
    paise,
    amount: fromPaise(paise),
  };
}

function validateBusinessIdentifier(raw: string): string | null {
  const trimmed = decodeURIComponent(String(raw || '')).trim();
  if (!trimmed || !VALID_BUSINESS_IDENTIFIER.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function sanitizePublicBusiness(business: any, includeOwner = false) {
  const doc = typeof business?.toObject === 'function' ? business.toObject() : { ...business };
  doc.isOpen = business?.openingHours
    ? calculateIsOpenNow(business.openingHours, business.timezone)
    : undefined;
  delete doc.documents;
  delete doc.applicantDetails;
  delete doc.registrationDetails;
  delete doc.statusAudit;
  delete doc.statusReason;
  delete doc.reviewedAt;
  delete doc.reviewedBy;
  delete doc.isDeleted;
  delete doc.deletedAt;
  delete doc.deletedBy;
  delete doc.__v;

  if (!includeOwner) {
    delete doc.owner;
    if (business?.contactVisibility?.showPhone === false) {
      doc.phone = '';
    }
    if (business?.contactVisibility?.showEmail === false) {
      doc.email = '';
    }
    if (business?.contactVisibility?.showAddress === false) {
      doc.address = '';
      doc.postalCode = '';
      doc.latitude = null;
      doc.longitude = null;
    }
  }
  return doc;
}

function validateOptionalPostal(postalCode: string, country: string): string | null {
  if (!postalCode) return null;
  if (isIndiaCountry(country)) {
    const clean = postalCode.replace(/\s+/g, '');
    if (!/^[1-9][0-9]{5}$/.test(clean)) {
      return 'Please enter a valid 6-digit Indian PIN code (e.g. 560001).';
    }
  } else if (!/^[A-Za-z0-9][A-Za-z0-9\s-]{1,10}[A-Za-z0-9]$/.test(postalCode.trim())) {
    return 'Please enter a valid postal code (3 to 12 characters).';
  }
  return null;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Get all businesses (with discovery search, pagination, active-only enforcement & distance sorting)
router.get('/', optionalAuth, publicSearchLimiter, validateRequest({ query: businessListQuerySchema }), async (req: AuthRequest, res: Response) => {
  try {
    const { q, category, minRating, openNow, sort, city, limit, page, lat, lng } = req.query;

    if (limit !== undefined || page !== undefined) {
      const pagCheck = validateStrictPagination({ page, limit }, { maxLimit: 100, defaultLimit: 12, maxPage: 2000 });
      if (!pagCheck.ok) {
        return res.status(400).json({ success: false, code: pagCheck.code, message: pagCheck.message });
      }
    }

    if (minRating !== undefined && String(minRating).trim() !== '') {
      const minNum = Number(minRating);
      if (!Number.isFinite(minNum) || minNum < 1 || minNum > 5) {
        return res.status(400).json({ success: false, message: 'minRating must be between 1 and 5.' });
      }
    }

    const isAdmin = isAdminRole(req.user?.role);
    const dbFilter: Record<string, any> = { isDeleted: { $ne: true } };
    if (!isAdmin) {
      dbFilter.status = 'active';
    }
    if (minRating !== undefined && String(minRating).trim() !== '') {
      const min = parseFloat(String(minRating));
      if (Number.isFinite(min)) {
        dbFilter.rating = { $gte: min };
      }
    }

    const publicProjection =
      '-documents -applicantDetails -registrationDetails -statusAudit -statusReason -reviewedAt -reviewedBy -isDeleted -deletedAt -deletedBy -deliveryAdminControl -settlementConfig.linkedAccountId -__v';

    const parsedLimit = limit ? Math.min(50, Math.max(1, parseInt(String(limit), 10) || 12)) : 0;
    const parsedPage = page ? Math.max(1, parseInt(String(page), 10) || 1) : 1;

    const userLat = lat !== undefined ? Number(lat) : NaN;
    const userLng = lng !== undefined ? Number(lng) : NaN;
    const hasValidUserCoords =
      Number.isFinite(userLat) &&
      Number.isFinite(userLng) &&
      Math.abs(userLat) <= 90 &&
      Math.abs(userLng) <= 180;

    const canPaginateDirectlyInDb =
      parsedLimit > 0 &&
      (!category || category === 'all' || category === 'All Categories') &&
      !city &&
      openNow !== 'true' &&
      !q &&
      sort !== 'distance' &&
      !hasValidUserCoords;

    if (canPaginateDirectlyInDb) {
      const sortSpec: Record<string, 1 | -1> =
        sort === 'reviews'
          ? { reviewCount: -1, _id: -1 }
          : sort === 'name'
            ? { name: 1, _id: 1 }
            : { rating: -1, _id: -1 };
      const skip = (parsedPage - 1) * parsedLimit;
      const [totalCount, pagedDocs] = await Promise.all([
        Business.countDocuments(dbFilter),
        Business.find(dbFilter)
          .select(publicProjection)
          .sort(sortSpec)
          .skip(skip)
          .limit(parsedLimit)
          .lean(),
      ]);
      const data = pagedDocs.map(b => sanitizePublicBusiness(b));
      return res.json({
        success: true,
        data,
        count: data.length,
        total: totalCount,
        page: parsedPage,
        limit: parsedLimit,
      });
    }

    const rawBusinesses = await Business.find(dbFilter).select(publicProjection).lean();

    // Dynamically calculate Open Now status for every business and strip private verification fields
    let businesses = rawBusinesses.map(b => sanitizePublicBusiness(b));

    if (category && category !== 'all' && category !== 'All Categories') {
      const targetCat = decodeURIComponent(String(category)).trim().toLowerCase();
      const targetSlug = slugify(targetCat);
      businesses = businesses.filter(b => {
        if (!b.category) return false;
        const bCat = b.category.trim().toLowerCase();
        const bSlug = slugify(bCat);
        return (
          bCat === targetCat ||
          bSlug === targetSlug ||
          bCat.includes(targetCat) ||
          targetCat.includes(bCat) ||
          (targetSlug && bSlug.includes(targetSlug)) ||
          (bSlug && targetSlug.includes(bSlug))
        );
      });
    }

    if (city) {
      businesses = businesses.filter(b =>
        b.city?.toLowerCase().includes(String(city).toLowerCase())
      );
    }

    if (openNow === 'true') {
      businesses = businesses.filter(b => b.isOpen === true);
    }

    if (q) {
      const normalizedQ = String(q).trim().toLowerCase();
      const escapedQuery = escapeRegex(normalizedQ);
      const [matchingProductBizIds, matchingServiceBizIds] = await Promise.all([
        Product.distinct('business', {
          isDeleted: { $ne: true },
          isAvailable: true,
          moderationStatus: { $ne: 'hidden' },
          $or: [
            { name: { $regex: escapedQuery, $options: 'i' } },
            { description: { $regex: escapedQuery, $options: 'i' } },
            { category: { $regex: escapedQuery, $options: 'i' } },
          ],
        }),
        Service.distinct('business', {
          $or: [
            { name: { $regex: escapedQuery, $options: 'i' } },
            { description: { $regex: escapedQuery, $options: 'i' } },
          ],
        }),
      ]);
      const matchedBusinessIds = new Set([
        ...matchingProductBizIds.map((id: any) => String(id)),
        ...matchingServiceBizIds.map((id: any) => String(id)),
      ]);

      // Search in business name, tagline, description, address, city, category, or matching catalog items
      businesses = businesses.filter(b => {
        const idStr = b._id.toString();
        return (
          b.name?.toLowerCase().includes(normalizedQ) ||
          b.tagline?.toLowerCase().includes(normalizedQ) ||
          b.description?.toLowerCase().includes(normalizedQ) ||
          b.category?.toLowerCase().includes(normalizedQ) ||
          b.city?.toLowerCase().includes(normalizedQ) ||
          b.address?.toLowerCase().includes(normalizedQ) ||
          b.state?.toLowerCase().includes(normalizedQ) ||
          matchedBusinessIds.has(idStr)
        );
      });
    }

    // Optional reliable coordinate distance calculation

    if (hasValidUserCoords) {
      const toRad = (deg: number) => (deg * Math.PI) / 180;
      businesses = businesses.map(b => {
        if (
          typeof b.latitude === 'number' &&
          typeof b.longitude === 'number' &&
          isValidCoordinate(b.latitude, b.longitude)
        ) {
          const dLat = toRad(b.latitude - userLat);
          const dLon = toRad(b.longitude - userLng);
          const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(toRad(userLat)) *
            Math.cos(toRad(b.latitude)) *
            Math.sin(dLon / 2) *
            Math.sin(dLon / 2);
          const distanceKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
          return { ...b, distanceKm: Number(distanceKm.toFixed(2)) };
        }
        return b;
      });
    }

    // Sorting
    if (sort === 'distance' && hasValidUserCoords) {
      businesses = businesses
        .filter(b => typeof b.distanceKm === 'number')
        .sort((a, b) => a.distanceKm - b.distanceKm);
    } else if (sort === 'rating') {
      businesses.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    } else if (sort === 'reviews') {
      businesses.sort((a, b) => (b.reviewCount || 0) - (a.reviewCount || 0));
    } else if (sort === 'name') {
      businesses.sort((a, b) => a.name.localeCompare(b.name));
    } else {
      // Default: active and rating
      businesses.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    }

    const total = businesses.length;

    if (parsedLimit > 0) {
      const start = (parsedPage - 1) * parsedLimit;
      businesses = businesses.slice(start, start + parsedLimit);
    }

    return res.json({
      success: true,
      data: businesses,
      count: businesses.length,
      total,
      page: parsedPage,
      limit: parsedLimit || total,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Geocode an address/city on the fly
router.get('/geocode', geocodeLimiter, validateRequest({ query: geocodeQuerySchema }), async (req, res) => {
  try {
    const { address, city, state, postalCode, country } = req.query;
    const result = await geocodeAddress({
      address: address ? String(address) : undefined,
      city: city ? String(city) : undefined,
      state: state ? String(state) : undefined,
      postalCode: postalCode ? String(postalCode) : undefined,
      country: country ? String(country) : undefined,
    });
    if (result) {
      return res.json({ success: true, data: result });
    }
    return res.status(404).json({ success: false, message: 'Could not resolve coordinates for this location.' });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get all businesses owned by current logged in merchant
router.get('/owner/my-businesses', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const businesses = await Business.find({
      owner: req.user!._id,
      isDeleted: { $ne: true },
    })
      .select('-documents.storageData')
      .sort({ createdAt: 1 })
      .lean();
    const enriched = businesses.map((b: any) => {
      const doc = typeof b.toObject === 'function' ? b.toObject() : { ...b };
      doc.isOpen = calculateIsOpenNow(b.openingHours, b.timezone);
      return doc;
    });
    return res.json({
      success: true,
      data: enriched,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get primary (or selected) business owned by current logged in owner
router.get('/owner/my-business', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const requestedBusinessId = typeof req.query.businessId === 'string' ? req.query.businessId.trim() : '';

    if (requestedBusinessId) {
      const selected = await Business.findById(requestedBusinessId)
        .select('-documents.storageData')
        .lean();
      if (!selected || selected.isDeleted) {
        return res.status(404).json({ success: false, message: 'Business not found.' });
      }
      if (!isAdminRole(req.user!.role) && String(selected.owner) !== String(req.user!._id)) {
        return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
      }
      const doc = typeof (selected as any).toObject === 'function' ? (selected as any).toObject() : { ...selected };
      doc.isOpen = calculateIsOpenNow(selected.openingHours, selected.timezone);
      return res.json({
        success: true,
        data: doc,
      });
    }

    const owned = await Business.find({
      owner: req.user!._id,
      isDeleted: { $ne: true },
    })
      .select('-documents.storageData')
      .sort({ createdAt: 1 })
      .lean();
    if (!owned || owned.length === 0) {
      return res.status(404).json({ success: false, message: 'No business profile found for this owner.' });
    }

    const primary = owned.find((b: any) => b.status === 'active') || owned[0];
    const doc = typeof (primary as any).toObject === 'function' ? (primary as any).toObject() : { ...primary };
    doc.isOpen = calculateIsOpenNow(primary.openingHours, primary.timezone);

    return res.json({
      success: true,
      data: doc,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// -------------------------------------------------------------
// Merchant Onboarding Applications (Customer & Merchant Applicants)
// -------------------------------------------------------------
router.get('/applications/my', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const applications = await Business.find({
      owner: req.user!._id,
      isDeleted: { $ne: true },
    })
      .select('-documents.storageData')
      .sort({ createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      data: applications,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/applications/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const application = await Business.findById(req.params.id);
    if (!application || application.isDeleted) {
      return res.status(404).json({ success: false, message: 'Merchant application not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(application.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this application.' });
    }
    return res.json({
      success: true,
      data: application,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.put('/applications/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const application = await Business.findById(req.params.id).select('+documents.storageData');
    if (!application || application.isDeleted) {
      return res.status(404).json({ success: false, message: 'Merchant application not found.' });
    }
    if (String(application.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this application.' });
    }

    if (!['draft', 'changes_requested', 'rejected'].includes(application.status)) {
      return res.status(403).json({
        success: false,
        message: `Applications in "${application.status}" state cannot be modified by the applicant.`,
      });
    }

    const body = req.body || {};
    if (body.role !== undefined || body.owner !== undefined) {
      return res.status(403).json({ success: false, message: 'Forbidden. Protected ownership/role fields cannot be changed.' });
    }

    if (application.status === 'rejected' && body.saveAsDraft === true) {
      return res.status(400).json({
        success: false,
        message: 'Rejected applications must be resubmitted for review rather than saved as draft.',
      });
    }

    const requestedStatus = body.saveAsDraft === true ? 'draft' : 'pending';
    if (body.status !== undefined && !['draft', 'pending'].includes(String(body.status))) {
      return res.status(403).json({
        success: false,
        message: 'Applicants cannot self-approve or assign administrative verification statuses.',
      });
    }

    const cleanName = typeof body.name === 'string' ? body.name.trim() : application.name;
    const cleanCategory = typeof body.category === 'string' ? body.category.trim() : application.category;
    const cleanPhone = typeof body.phone === 'string' ? body.phone.trim() : application.phone;
    const cleanAddress = typeof body.address === 'string' ? body.address.trim() : application.address;
    const cleanCity = typeof body.city === 'string' ? body.city.trim() : application.city;
    const cleanState = typeof body.state === 'string' ? body.state.trim() : application.state;
    const cleanCountry = typeof body.country === 'string' && body.country.trim() ? body.country.trim() : (application.country || 'India');
    const rawPostal = typeof body.postalCode === 'string' ? body.postalCode.trim() : application.postalCode;
    const cleanPostal = isIndiaCountry(cleanCountry) ? rawPostal.replace(/\s+/g, '') : rawPostal;

    if (!cleanName || !cleanCategory || !cleanPhone || !cleanAddress || !cleanCity) {
      return res.status(400).json({
        success: false,
        message: 'Business name, category, phone, street address, and city are required.',
      });
    }

    const postalErr = validateOptionalPostal(cleanPostal, cleanCountry);
    if (postalErr) {
      return res.status(400).json({ success: false, message: postalErr });
    }

    if (Array.isArray(body.documents)) {
      if (body.documents.length > 5) {
        return res.status(400).json({ success: false, message: 'At most 5 supporting documents may be attached.' });
      }
      const existingDocsMap = new Map(
        (application.documents || []).map((d: any) => [String(d._id), typeof d.toObject === 'function' ? d.toObject() : d])
      );
      const nextDocs = [];
      for (const entry of body.documents) {
        // Keep already-stored private document if unchanged reference passed without re-uploading bytes
        if (entry && entry._id && existingDocsMap.has(String(entry._id)) && !entry.dataUrl && !entry.storageData) {
          nextDocs.push(existingDocsMap.get(String(entry._id)));
          continue;
        }
        const docCheck = validateVerificationDocumentPayload(entry);
        if (!docCheck.valid) {
          return res.status(400).json({ success: false, message: docCheck.message });
        }
        nextDocs.push({ ...docCheck.doc, uploadedAt: new Date() });
      }
      application.documents = nextDocs as any;
    }

    application.name = cleanName;
    application.category = cleanCategory;
    application.phone = cleanPhone;
    application.email = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : application.email;
    if (body.tagline !== undefined) application.tagline = String(body.tagline).trim();
    if (body.description !== undefined) application.description = String(body.description).trim();
    if (body.website !== undefined) application.website = String(body.website).trim();
    application.address = cleanAddress;
    application.city = cleanCity;
    application.state = cleanState;
    application.country = cleanCountry;
    application.postalCode = cleanPostal;
    const previousAppImages = [application.logo, application.coverImage];
    if (body.logo !== undefined) {
      const rawLogo = String(body.logo || '').trim();
      if (!rawLogo) {
        application.logo = '';
      } else {
        const logoCheck = validateImageAssetInput(rawLogo, { category: 'business' });
        if (!logoCheck.valid) {
          return res.status(400).json({ success: false, message: logoCheck.message });
        }
        application.logo = logoCheck.url;
      }
    }
    if (body.coverImage !== undefined) {
      const rawCover = String(body.coverImage || '').trim();
      if (!rawCover) {
        application.coverImage = '';
      } else {
        const coverCheck = validateImageAssetInput(rawCover, { category: 'business' });
        if (!coverCheck.valid) {
          return res.status(400).json({ success: false, message: coverCheck.message });
        }
        application.coverImage = coverCheck.url;
      }
    }
    if (body.openingHours) application.openingHours = body.openingHours;

    if (body.applicantDetails && typeof body.applicantDetails === 'object') {
      application.applicantDetails = {
        fullName: String(body.applicantDetails.fullName || req.user!.name).trim(),
        email: String(body.applicantDetails.email || req.user!.email).trim().toLowerCase(),
        phone: String(body.applicantDetails.phone || cleanPhone).trim(),
      };
    }

    if (body.registrationDetails && typeof body.registrationDetails === 'object') {
      application.registrationDetails = {
        registrationNumber: String(body.registrationDetails.registrationNumber || '').trim(),
        licenseType: String(body.registrationDetails.licenseType || '').trim(),
        taxId: String(body.registrationDetails.taxId || '').trim(),
      };
    }

    const previousStatus = application.status;
    application.status = requestedStatus;
    if (requestedStatus === 'pending') {
      application.submittedAt = new Date();
      application.statusReason = '';
      application.statusAudit = application.statusAudit || [];
      application.statusAudit.push({
        status: 'pending',
        reason:
          previousStatus === 'rejected'
            ? 'Rejected application updated and resubmitted by applicant'
            : previousStatus === 'changes_requested'
              ? 'Application updated and resubmitted by applicant'
              : 'Application submitted by applicant',
        changedBy: req.user!.email,
        changedAt: new Date(),
      });
    }

    await application.save();

    if (body.logo !== undefined || body.coverImage !== undefined) {
      await reconcileOwnedImageReplacements({
        previousUrls: previousAppImages,
        nextUrls: [application.logo, application.coverImage],
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'business',
        entityId: String(application._id),
      });
    }

    if (requestedStatus === 'pending') {
      await Notification.create({
        user: req.user!._id,
        title: previousStatus === 'changes_requested' ? 'Application Resubmitted' : 'Merchant Application Submitted',
        message: `Your merchant application for "${application.name}" has been submitted for administrator verification.`,
        type: 'message',
        relatedId: String(application._id),
        isRead: false,
      });
    }

    const updatedResponse = await Business.findById(application._id);
    return res.json({
      success: true,
      message: requestedStatus === 'draft' ? 'Application draft saved.' : 'Application submitted for review.',
      data: updatedResponse,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Secure private document download/preview (owning applicant or admin ONLY; never public)
router.get('/:id/documents/:docId', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.id).select('+documents.storageData');
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business or application not found.' });
    }

    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You are not authorized to access verification documents.' });
    }

    const doc = (business.documents || []).find((d: any) => String(d._id) === String(req.params.docId));
    if (!doc) {
      return res.status(404).json({ success: false, message: 'Verification document not found.' });
    }

    let resolvedDocDataUrl = doc.storageData;
    if (
      typeof doc.storageData === 'string' &&
      doc.storageData.startsWith('cloudinary-auth://')
    ) {
      const buf = await resolvePrivateAttachmentBuffer(doc.storageData);
      if (!buf) {
        return res.status(404).json({ success: false, message: 'Private verification document bytes unavailable.' });
      }
      resolvedDocDataUrl = `data:${doc.mimeType};base64,${buf.toString('base64')}`;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      success: true,
      data: {
        _id: doc._id,
        title: doc.title,
        documentType: doc.documentType,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        dataUrl: resolvedDocDataUrl,
        uploadedAt: doc.uploadedAt,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get active products scoped strictly to a specific approved storefront slug (with filters & pagination)
router.get('/slug/:slug/products', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const slugIdent = validateBusinessIdentifier(req.params.slug);
    if (!slugIdent) {
      return res.status(400).json({ success: false, message: 'Invalid storefront slug.' });
    }

    const business = await Business.findOne({ slug: slugIdent.toLowerCase() });
    const isPrivilegedViewer =
      req.user &&
      business &&
      (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));

    if (!business || business.isDeleted || (business.status !== 'active' && !isPrivilegedViewer)) {
      return res.status(404).json({ success: false, message: 'Business storefront not found.' });
    }

    const result = await queryMarketplaceProducts({
      ...req.query,
      business: String(business._id),
      includeFacets: 'true',
    });

    return res.status(result.statusCode).json(result.body);
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get business by slug (approved active storefront for public callers; owner/admin may preview own)
router.get('/slug/:slug', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const slugIdent = validateBusinessIdentifier(req.params.slug);
    if (!slugIdent) {
      return res.status(400).json({ success: false, message: 'Invalid storefront slug.' });
    }

    const business = await Business.findOne({ slug: slugIdent.toLowerCase() });
    const isPrivilegedViewer =
      req.user &&
      business &&
      (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));

    if (!business || business.isDeleted || (business.status !== 'active' && !isPrivilegedViewer)) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }
    return res.json({
      success: true,
      data: sanitizePublicBusiness(business, Boolean(isPrivilegedViewer)),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get business by ID (approved active storefront for public callers; owner/admin allowed for own/admin views)
router.get('/:id', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const idIdent = validateBusinessIdentifier(req.params.id);
    if (!idIdent) {
      return res.status(400).json({ success: false, message: 'Invalid business ID.' });
    }

    const business = await Business.findById(idIdent);
    const isPrivilegedViewer =
      req.user &&
      business &&
      (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));

    if (!business || business.isDeleted || (business.status !== 'active' && !isPrivilegedViewer)) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }
    return res.json({
      success: true,
      data: sanitizePublicBusiness(business, Boolean(isPrivilegedViewer)),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Create business / submit merchant onboarding application
router.post('/', authenticateToken, merchantCatalogWriteLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const effectiveSettings = await getEffectivePlatformSettings();
    if (
      (!effectiveSettings.allowMerchantOnboarding ||
        !effectiveSettings.marketplaceConfig.allowNewBusinessListings) &&
      !isAdminRole(req.user!.role)
    ) {
      return res.status(403).json({
        success: false,
        code: 'BUSINESS_LISTINGS_DISABLED',
        message: 'Merchant onboarding applications are temporarily paused by the platform administrator.',
      });
    }

    if (
      req.body?.status !== undefined &&
      !['draft', 'pending'].includes(String(req.body.status))
    ) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Applicants cannot self-approve or assign administrative status.',
      });
    }

    const existingActiveApplication = await Business.findOne({
      owner: req.user!._id,
      status: { $in: ['draft', 'pending', 'under_review', 'changes_requested'] },
      isDeleted: { $ne: true },
    });
    if (existingActiveApplication) {
      return res.status(409).json({
        success: false,
        message: 'You already have an active merchant onboarding application in progress.',
        data: { applicationId: String(existingActiveApplication._id), status: existingActiveApplication.status },
      });
    }

    const {
      name,
      tagline,
      description,
      category,
      phone,
      email,
      website,
      address,
      city,
      state,
      postalCode,
      country,
      latitude,
      longitude,
      openingHours,
      logo,
      coverImage,
      minOrderAmount,
      applicantDetails,
      registrationDetails,
      documents,
      saveAsDraft,
    } = req.body;

    if (!name || !category || !phone || !address || !city) {
      return res.status(400).json({
        success: false,
        message: 'Business name, category, phone, street address, and city are required.',
      });
    }

    let baseSlug = slugify(name) || 'business';
    let finalSlug = baseSlug;
    let counter = 2;

    while (await Business.findOne({ slug: finalSlug })) {
      finalSlug = `${baseSlug}-${counter}`;
      counter++;
    }

    const defaultHours = {
      monday: { open: '09:00', close: '18:00', isClosed: false },
      tuesday: { open: '09:00', close: '18:00', isClosed: false },
      wednesday: { open: '09:00', close: '18:00', isClosed: false },
      thursday: { open: '09:00', close: '18:00', isClosed: false },
      friday: { open: '09:00', close: '19:00', isClosed: false },
      saturday: { open: '10:00', close: '19:00', isClosed: false },
      sunday: { open: '10:00', close: '16:00', isClosed: false },
    };

    const cleanCity = city.trim();
    const cleanState = state?.trim() || '';
    const cleanCountry = country?.trim() || 'India';
    const rawPostal = postalCode?.trim() || '';
    const cleanPostal = isIndiaCountry(cleanCountry) ? rawPostal.replace(/\s+/g, '') : rawPostal;

    const postalErr = validateOptionalPostal(cleanPostal, cleanCountry);
    if (postalErr) {
      return res.status(400).json({ success: false, message: postalErr });
    }

    let sanitizedLogo = '';
    if (typeof logo === 'string' && logo.trim()) {
      const logoCheck = validateImageAssetInput(logo, { category: 'business' });
      if (!logoCheck.valid) {
        return res.status(400).json({ success: false, message: logoCheck.message });
      }
      sanitizedLogo = logoCheck.url;
    }

    let sanitizedCoverImage = '';
    if (typeof coverImage === 'string' && coverImage.trim()) {
      const coverCheck = validateImageAssetInput(coverImage, { category: 'business' });
      if (!coverCheck.valid) {
        return res.status(400).json({ success: false, message: coverCheck.message });
      }
      sanitizedCoverImage = coverCheck.url;
    }

    const validatedDocuments = [];
    if (documents !== undefined) {
      if (!Array.isArray(documents) || documents.length > 5) {
        return res.status(400).json({ success: false, message: 'Up to 5 supporting verification documents are allowed.' });
      }
      for (const entry of documents) {
        const docCheck = validateVerificationDocumentPayload(entry);
        if (!docCheck.valid) {
          return res.status(400).json({ success: false, message: docCheck.message });
        }
        validatedDocuments.push({ ...docCheck.doc, uploadedAt: new Date() });
      }
    }

    const isDraftRequest = saveAsDraft === true || req.body?.status === 'draft';
    const canAutoActivateExistingMerchant =
      !isDraftRequest &&
      effectiveSettings.requireManualBusinessApproval === false &&
      (req.user!.role === 'owner' ||
        req.user!.role === 'business_owner' ||
        isAdminRole(req.user!.role));
    const targetStatus = isDraftRequest
      ? 'draft'
      : canAutoActivateExistingMerchant
        ? 'active'
        : 'pending';

    let finalLat: number | null = null;
    let finalLng: number | null = null;

    const parsedLat = latitude !== undefined && latitude !== null && latitude !== '' ? Number(latitude) : null;
    const parsedLng = longitude !== undefined && longitude !== null && longitude !== '' ? Number(longitude) : null;

    if (
      isValidCoordinate(parsedLat, parsedLng) &&
      !isSanFranciscoPlaceholder(parsedLat, parsedLng, cleanCity)
    ) {
      finalLat = parsedLat;
      finalLng = parsedLng;
    } else {
      // Auto-geocode actual address
      const geocoded = await geocodeAddress({
        address: address.trim(),
        city: cleanCity,
        state: cleanState,
        postalCode: cleanPostal,
        country: cleanCountry,
      });
      if (geocoded && isValidCoordinate(geocoded.latitude, geocoded.longitude)) {
        finalLat = geocoded.latitude;
        finalLng = geocoded.longitude;
      }
    }

    const cleanApplicantDetails = {
      fullName:
        typeof applicantDetails?.fullName === 'string' && applicantDetails.fullName.trim()
          ? applicantDetails.fullName.trim()
          : req.user!.name,
      email:
        typeof applicantDetails?.email === 'string' && applicantDetails.email.trim()
          ? applicantDetails.email.trim().toLowerCase()
          : req.user!.email,
      phone:
        typeof applicantDetails?.phone === 'string' && applicantDetails.phone.trim()
          ? applicantDetails.phone.trim()
          : phone.trim(),
    };

    const cleanRegistrationDetails = {
      registrationNumber:
        typeof registrationDetails?.registrationNumber === 'string'
          ? registrationDetails.registrationNumber.trim()
          : '',
      licenseType:
        typeof registrationDetails?.licenseType === 'string'
          ? registrationDetails.licenseType.trim()
          : '',
      taxId:
        typeof registrationDetails?.taxId === 'string'
          ? registrationDetails.taxId.trim()
          : '',
    };

    let parsedCreateMinOrder = { amount: 0, paise: 0 };
    if (minOrderAmount !== undefined && minOrderAmount !== null && minOrderAmount !== '') {
      const parsed = parseMinOrderAmountInput(minOrderAmount);
      if ('error' in parsed) {
        return res.status(400).json({ success: false, message: parsed.error });
      }
      parsedCreateMinOrder = parsed;
    }

    const newBusiness = await Business.create({
      owner: req.user!._id,
      name: name.trim(),
      slug: finalSlug,
      tagline: tagline || '',
      description: description || '',
      category: category.trim(),
      phone: phone.trim(),
      email: email?.trim() || req.user!.email,
      website: typeof website === 'string' ? website.trim() : '',
      address: address.trim(),
      city: cleanCity,
      state: cleanState,
      postalCode: cleanPostal,
      country: cleanCountry,
      latitude: finalLat,
      longitude: finalLng,
      applicantDetails: cleanApplicantDetails,
      registrationDetails: cleanRegistrationDetails,
      documents: validatedDocuments,
      openingHours: openingHours || defaultHours,
      status: targetStatus,
      submittedAt: targetStatus === 'pending' ? new Date() : null,
      statusAudit: [
        {
          status: targetStatus,
          reason: targetStatus === 'draft' ? 'Draft saved by applicant' : 'Application submitted by applicant',
          changedBy: req.user!.email,
          changedAt: new Date(),
        },
      ],
      rating: 0,
      reviewCount: 0,
      logo: sanitizedLogo,
      coverImage: sanitizedCoverImage,
      deliveryAvailable: true,
      deliveryInstructions: '',
      pickupAvailable: true,
      pickupInstructions: '',
      minOrderAmount: parsedCreateMinOrder.amount,
      minOrderAmountPaise: parsedCreateMinOrder.paise,
    });

    // Applicant intentionally remains a customer until an administrator approves the application.
    if (targetStatus === 'pending') {
      await Notification.create({
        user: req.user!._id,
        title: 'Merchant Application Submitted',
        message: `Your storefront application for "${newBusiness.name}" is now pending administrator verification.`,
        type: 'message',
        relatedId: String(newBusiness._id),
        isRead: false,
      });
    }

    const cleanCreated = await Business.findById(newBusiness._id);

    return res.status(201).json({
      success: true,
      message: targetStatus === 'draft' ? 'Application draft saved.' : 'Merchant application submitted successfully.',
      data: cleanCreated || newBusiness,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

const PROTECTED_BUSINESS_FIELDS = new Set([
  '_id',
  'id',
  'owner',
  'status',
  'statusReason',
  'statusAudit',
  'rating',
  'reviewCount',
  'slug',
  'isDeleted',
  'deletedAt',
  'deletedBy',
  'createdAt',
  'updatedAt',
  'commissionRate',
  'settlementConfig',
]);

const ALLOWED_BUSINESS_UPDATE_FIELDS = new Set([
  'name',
  'tagline',
  'description',
  'category',
  'phone',
  'email',
  'website',
  'address',
  'city',
  'state',
  'postalCode',
  'country',
  'timezone',
  'latitude',
  'longitude',
  'openingHours',
  'logo',
  'coverImage',
  'deliveryAvailable',
  'deliveryInstructions',
  'pickupAvailable',
  'pickupInstructions',
  'minOrderAmount',
  'minOrderAmountPaise',
  'deliveryConfig',
  'contactVisibility',
  'policies',
  'isOpen', // accepted from existing UI forms as a computed-property no-op
]);

// Update business (Owning Merchant or Admin profile edits; status changes belong to /api/admin/businesses/:id/status)
router.put('/:id', authenticateToken, requireRole('owner', 'admin'), merchantCatalogWriteLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.id);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
    }

    if (!isAdminRole(req.user!.role) && ['suspended', 'rejected'].includes(business.status)) {
      return res.status(403).json({
        success: false,
        code: 'BUSINESS_MODIFICATION_BLOCKED',
        message:
          business.status === 'suspended'
            ? 'This business is currently suspended. Storefront edits are blocked until reinstated by SuperAdmin.'
            : 'Rejected business applications cannot be edited directly here. Please update and resubmit your application.',
      });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ success: false, message: 'Invalid update payload.' });
    }

    for (const key of Object.keys(body)) {
      if (PROTECTED_BUSINESS_FIELDS.has(key)) {
        return res.status(403).json({
          success: false,
          message: `Forbidden. Protected business field "${key}" cannot be modified through this endpoint.`,
        });
      }
      if (!ALLOWED_BUSINESS_UPDATE_FIELDS.has(key)) {
        return res.status(400).json({
          success: false,
          message: `Field "${key}" is not a valid editable business profile field.`,
        });
      }
    }

    const updates: Record<string, any> = {};

    const requiredNonEmptyStrings = ['name', 'category', 'phone', 'address', 'city'] as const;
    for (const field of requiredNonEmptyStrings) {
      if (body[field] !== undefined) {
        if (typeof body[field] !== 'string' || !body[field].trim()) {
          return res.status(400).json({ success: false, message: `${field} must be a non-empty string.` });
        }
        updates[field] = body[field].trim();
      }
    }

    const optionalStrings = ['tagline', 'description', 'website', 'state', 'postalCode', 'country', 'logo', 'coverImage'] as const;
    for (const field of optionalStrings) {
      if (body[field] !== undefined) {
        if (typeof body[field] !== 'string') {
          return res.status(400).json({ success: false, message: `${field} must be a string.` });
        }
        if (field === 'logo' || field === 'coverImage') {
          const cleanMedia = body[field].trim();
          if (!cleanMedia) {
            updates[field] = '';
          } else {
            const mediaCheck = validateImageAssetInput(cleanMedia, { category: 'business' });
            if (!mediaCheck.valid) {
              return res.status(400).json({ success: false, message: mediaCheck.message });
            }
            updates[field] = mediaCheck.url;
          }
        } else {
          updates[field] = body[field].trim();
        }
      }
    }

    if (body.email !== undefined) {
      if (typeof body.email !== 'string') {
        return res.status(400).json({ success: false, message: 'email must be a string.' });
      }
      const trimmedEmail = body.email.trim();
      if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        return res.status(400).json({ success: false, message: 'Please provide a valid email address.' });
      }
      updates.email = trimmedEmail;
    }

    if (body.timezone !== undefined) {
      if (typeof body.timezone !== 'string' || !body.timezone.trim()) {
        return res.status(400).json({ success: false, message: 'timezone must be a valid IANA timezone string.' });
      }
      const candidateTz = body.timezone.trim();
      try {
        Intl.DateTimeFormat(undefined, { timeZone: candidateTz });
      } catch {
        return res.status(400).json({
          success: false,
          message: `Invalid timezone "${candidateTz}". Provide a valid IANA timezone such as "Asia/Kolkata".`,
        });
      }
      updates.timezone = candidateTz;
    }

    if (body.deliveryAvailable !== undefined) {
      if (typeof body.deliveryAvailable !== 'boolean') {
        return res.status(400).json({ success: false, message: 'deliveryAvailable must be a boolean.' });
      }
      updates.deliveryAvailable = body.deliveryAvailable;
    }

    if (body.deliveryInstructions !== undefined) {
      if (typeof body.deliveryInstructions !== 'string') {
        return res.status(400).json({ success: false, message: 'deliveryInstructions must be a string.' });
      }
      updates.deliveryInstructions = body.deliveryInstructions.trim().slice(0, 1000);
    }

    if (body.pickupAvailable !== undefined) {
      if (typeof body.pickupAvailable !== 'boolean') {
        return res.status(400).json({ success: false, message: 'pickupAvailable must be a boolean.' });
      }
      updates.pickupAvailable = body.pickupAvailable;
    }

    if (body.pickupInstructions !== undefined) {
      if (typeof body.pickupInstructions !== 'string') {
        return res.status(400).json({ success: false, message: 'pickupInstructions must be a string.' });
      }
      updates.pickupInstructions = body.pickupInstructions.trim().slice(0, 1000);
    }

    let parsedMinPaiseFromRupees: number | null = null;
    if (body.minOrderAmount !== undefined) {
      const parsed = parseMinOrderAmountInput(body.minOrderAmount);
      if ('error' in parsed) {
        return res.status(400).json({ success: false, message: parsed.error });
      }
      parsedMinPaiseFromRupees = parsed.paise;
      updates.minOrderAmount = parsed.amount;
      updates.minOrderAmountPaise = parsed.paise;
    }

    if (body.minOrderAmountPaise !== undefined) {
      if (
        typeof body.minOrderAmountPaise !== 'number' ||
        !Number.isInteger(body.minOrderAmountPaise) ||
        body.minOrderAmountPaise < 0
      ) {
        return res.status(400).json({
          success: false,
          message: 'minOrderAmountPaise must be a non-negative integer.',
        });
      }
      if (body.minOrderAmountPaise > MAX_MIN_ORDER_AMOUNT_INR * 100) {
        return res.status(400).json({
          success: false,
          message: `minOrderAmountPaise cannot exceed ${MAX_MIN_ORDER_AMOUNT_INR * 100}.`,
        });
      }
      if (
        parsedMinPaiseFromRupees !== null &&
        parsedMinPaiseFromRupees !== body.minOrderAmountPaise
      ) {
        return res.status(400).json({
          success: false,
          message: 'minOrderAmount and minOrderAmountPaise disagree.',
        });
      }
      updates.minOrderAmountPaise = body.minOrderAmountPaise;
      updates.minOrderAmount = fromPaise(body.minOrderAmountPaise);
    }

    if (body.deliveryConfig !== undefined) {
      if (!body.deliveryConfig || typeof body.deliveryConfig !== 'object' || Array.isArray(body.deliveryConfig)) {
        return res.status(400).json({ success: false, message: 'deliveryConfig must be an object.' });
      }
      const prevCfg = (business as any).deliveryConfig || {};
      if (
        body.deliveryConfig.thirdPartyDeliveryEnabled !== undefined &&
        typeof body.deliveryConfig.thirdPartyDeliveryEnabled !== 'boolean'
      ) {
        return res.status(400).json({
          success: false,
          message: 'thirdPartyDeliveryEnabled must be a boolean.',
        });
      }
      const nextCfg: Record<string, any> = {
        enforceZones:
          body.deliveryConfig.enforceZones !== undefined
            ? Boolean(body.deliveryConfig.enforceZones)
            : Boolean(prevCfg.enforceZones),
        usePlatformDefaults:
          body.deliveryConfig.usePlatformDefaults !== undefined
            ? Boolean(body.deliveryConfig.usePlatformDefaults)
            : Boolean(prevCfg.usePlatformDefaults),
        thirdPartyDeliveryEnabled:
          body.deliveryConfig.thirdPartyDeliveryEnabled !== undefined
            ? body.deliveryConfig.thirdPartyDeliveryEnabled
            : Boolean(prevCfg.thirdPartyDeliveryEnabled),
        defaultDeliveryFee: prevCfg.defaultDeliveryFee ?? 0,
        freeDeliveryThreshold: prevCfg.freeDeliveryThreshold ?? null,
        estimatedTimeMin: prevCfg.estimatedTimeMin ?? null,
        estimatedTimeMax: prevCfg.estimatedTimeMax ?? null,
      };
      if (body.deliveryConfig.defaultDeliveryFee !== undefined) {
        const parsedFee = Number(body.deliveryConfig.defaultDeliveryFee);
        if (!Number.isFinite(parsedFee) || parsedFee < 0) {
          return res.status(400).json({ success: false, message: 'Default delivery fee must be a non-negative number.' });
        }
        nextCfg.defaultDeliveryFee = Number(parsedFee.toFixed(2));
      }
      if (body.deliveryConfig.freeDeliveryThreshold !== undefined) {
        if (body.deliveryConfig.freeDeliveryThreshold === null || body.deliveryConfig.freeDeliveryThreshold === '') {
          nextCfg.freeDeliveryThreshold = null;
        } else {
          const parsedThreshold = Number(body.deliveryConfig.freeDeliveryThreshold);
          if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
            return res.status(400).json({ success: false, message: 'Free delivery threshold must be a non-negative number.' });
          }
          nextCfg.freeDeliveryThreshold = Number(parsedThreshold.toFixed(2));
        }
      }
      if (body.deliveryConfig.estimatedTimeMin !== undefined || body.deliveryConfig.estimatedTimeMax !== undefined) {
        const rawMin = body.deliveryConfig.estimatedTimeMin !== undefined
          ? body.deliveryConfig.estimatedTimeMin
          : nextCfg.estimatedTimeMin;
        const rawMax = body.deliveryConfig.estimatedTimeMax !== undefined
          ? body.deliveryConfig.estimatedTimeMax
          : nextCfg.estimatedTimeMax;
        const hasMin = rawMin !== null && rawMin !== undefined && rawMin !== '';
        const hasMax = rawMax !== null && rawMax !== undefined && rawMax !== '';
        if (!hasMin && !hasMax) {
          nextCfg.estimatedTimeMin = null;
          nextCfg.estimatedTimeMax = null;
        } else if (hasMin !== hasMax) {
          return res.status(400).json({
            success: false,
            message: 'Both minimum and maximum delivery time estimates must be set together, or leave both empty.',
          });
        } else {
          const tMin = Number(rawMin);
          const tMax = Number(rawMax);
          if (!Number.isInteger(tMin) || !Number.isInteger(tMax) || tMin < 5 || tMax > 1440 || tMin > tMax) {
            return res.status(400).json({ success: false, message: 'Delivery estimated time range must be whole minutes (min <= max, 5..1440).' });
          }
          nextCfg.estimatedTimeMin = tMin;
          nextCfg.estimatedTimeMax = tMax;
        }
      }
      updates.deliveryConfig = nextCfg;
    }

    if (body.paymentSettings !== undefined) {
      if (!body.paymentSettings || typeof body.paymentSettings !== 'object' || Array.isArray(body.paymentSettings)) {
        return res.status(400).json({ success: false, message: 'paymentSettings must be an object.' });
      }
      const prevPayCfg = (business as any).paymentSettings || {};
      for (const boolKey of ['codEnabled', 'payAtStoreEnabled', 'allowCodWithThirdParty'] as const) {
        if (
          body.paymentSettings[boolKey] !== undefined &&
          typeof body.paymentSettings[boolKey] !== 'boolean'
        ) {
          return res.status(400).json({
            success: false,
            message: `${boolKey} must be a boolean.`,
          });
        }
      }

      let maxCodOrderAmount = prevPayCfg.maxCodOrderAmount ?? null;
      if (body.paymentSettings.maxCodOrderAmount !== undefined) {
        if (
          body.paymentSettings.maxCodOrderAmount === null ||
          body.paymentSettings.maxCodOrderAmount === ''
        ) {
          maxCodOrderAmount = null;
        } else {
          const parsedMax = Number(body.paymentSettings.maxCodOrderAmount);
          if (!Number.isFinite(parsedMax) || parsedMax <= 0 || parsedMax > 500000) {
            return res.status(400).json({
              success: false,
              message: 'maxCodOrderAmount must be a positive amount up to ₹5,00,000, or empty for no limit.',
            });
          }
          maxCodOrderAmount = Number(parsedMax.toFixed(2));
        }
      }

      updates.paymentSettings = {
        codEnabled:
          body.paymentSettings.codEnabled !== undefined
            ? body.paymentSettings.codEnabled
            : prevPayCfg.codEnabled !== false,
        payAtStoreEnabled:
          body.paymentSettings.payAtStoreEnabled !== undefined
            ? body.paymentSettings.payAtStoreEnabled
            : prevPayCfg.payAtStoreEnabled !== false,
        allowCodWithThirdParty:
          body.paymentSettings.allowCodWithThirdParty !== undefined
            ? body.paymentSettings.allowCodWithThirdParty
            : prevPayCfg.allowCodWithThirdParty !== false,
        maxCodOrderAmount,
        codInstructions:
          typeof body.paymentSettings.codInstructions === 'string'
            ? body.paymentSettings.codInstructions.trim().slice(0, 500)
            : String(prevPayCfg.codInstructions || ''),
        payAtStoreInstructions:
          typeof body.paymentSettings.payAtStoreInstructions === 'string'
            ? body.paymentSettings.payAtStoreInstructions.trim().slice(0, 500)
            : String(prevPayCfg.payAtStoreInstructions || ''),
      };
    }

    if (body.openingHours !== undefined) {
      if (!body.openingHours || typeof body.openingHours !== 'object' || Array.isArray(body.openingHours)) {
        return res.status(400).json({ success: false, message: 'openingHours must be a valid schedule object.' });
      }
      updates.openingHours = body.openingHours;
    }

    if (body.contactVisibility !== undefined) {
      if (!body.contactVisibility || typeof body.contactVisibility !== 'object' || Array.isArray(body.contactVisibility)) {
        return res.status(400).json({ success: false, message: 'contactVisibility must be a settings object.' });
      }
      updates.contactVisibility = {
        showPhone: body.contactVisibility.showPhone !== false,
        showEmail: body.contactVisibility.showEmail !== false,
        showAddress: body.contactVisibility.showAddress !== false,
      };
    }

    if (body.policies !== undefined) {
      if (!body.policies || typeof body.policies !== 'object' || Array.isArray(body.policies)) {
        return res.status(400).json({ success: false, message: 'policies must be an object.' });
      }
      const prevPolicies = (business.policies || {}) as Record<string, any>;
      let nextReturnsEnabled =
        prevPolicies.returnsEnabled !== undefined ? Boolean(prevPolicies.returnsEnabled) : true;
      if (body.policies.returnsEnabled !== undefined) {
        if (typeof body.policies.returnsEnabled !== 'boolean') {
          return res.status(400).json({ success: false, message: 'policies.returnsEnabled must be a boolean.' });
        }
        nextReturnsEnabled = body.policies.returnsEnabled;
      }
      let nextReturnWindowDays: number | null =
        typeof prevPolicies.returnWindowDays === 'number' ? prevPolicies.returnWindowDays : null;
      if (body.policies.returnWindowDays !== undefined) {
        if (body.policies.returnWindowDays === null || body.policies.returnWindowDays === '') {
          nextReturnWindowDays = null;
        } else {
          const parsedDays = Number(body.policies.returnWindowDays);
          if (!Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 90) {
            return res.status(400).json({
              success: false,
              message: 'policies.returnWindowDays must be an integer between 0 and 90 (or null).',
            });
          }
          nextReturnWindowDays = parsedDays;
        }
      }
      updates.policies = {
        returnPolicy: typeof body.policies.returnPolicy === 'string' ? body.policies.returnPolicy.trim().slice(0, 1000) : '',
        cancellationPolicy: typeof body.policies.cancellationPolicy === 'string' ? body.policies.cancellationPolicy.trim().slice(0, 1000) : '',
        deliveryInfo: typeof body.policies.deliveryInfo === 'string' ? body.policies.deliveryInfo.trim().slice(0, 1000) : '',
        returnsEnabled: nextReturnsEnabled,
        returnWindowDays: nextReturnWindowDays,
      };
    }

    const effectiveAddress = (updates.address !== undefined ? updates.address : business.address) || '';
    const effectiveCity = (updates.city !== undefined ? updates.city : business.city) || '';
    const effectiveState = (updates.state !== undefined ? updates.state : business.state) || '';
    const effectivePostal = (updates.postalCode !== undefined ? updates.postalCode : business.postalCode) || '';
    const effectiveCountry = (updates.country !== undefined ? updates.country : business.country) || 'India';

    const effectivePickupEnabled =
      updates.pickupAvailable !== undefined
        ? Boolean(updates.pickupAvailable)
        : business.pickupAvailable !== false;
    if (
      updates.pickupAvailable === true &&
      (!String(effectiveAddress).trim() || !String(effectiveCity).trim())
    ) {
      return res.status(400).json({
        success: false,
        message: 'A registered store street address and city are required before enabling customer pickup.',
      });
    }
    if (
      effectivePickupEnabled &&
      (updates.address !== undefined || updates.city !== undefined) &&
      (!String(effectiveAddress).trim() || !String(effectiveCity).trim())
    ) {
      return res.status(400).json({
        success: false,
        message: 'Store street address and city cannot be blank while customer pickup is enabled.',
      });
    }

    const effectiveDeliveryEnabled =
      updates.deliveryAvailable !== undefined
        ? Boolean(updates.deliveryAvailable)
        : business.deliveryAvailable !== false;
    if (
      updates.deliveryAvailable === true &&
      (!String(effectiveAddress).trim() || !String(effectiveCity).trim())
    ) {
      return res.status(400).json({
        success: false,
        message: 'A registered store street address and city are required before enabling merchant delivery.',
      });
    }
    if (
      effectiveDeliveryEnabled &&
      (updates.address !== undefined || updates.city !== undefined) &&
      (!String(effectiveAddress).trim() || !String(effectiveCity).trim())
    ) {
      return res.status(400).json({
        success: false,
        message: 'Store street address and city cannot be blank while merchant delivery is enabled.',
      });
    }

    const effectiveDeliveryConfig = updates.deliveryConfig ?? (business as any).deliveryConfig ?? {};
    const requestedThirdPartyOn = body.deliveryConfig?.thirdPartyDeliveryEnabled === true;
    if (updates.deliveryAvailable === false && !requestedThirdPartyOn && effectiveDeliveryConfig.thirdPartyDeliveryEnabled) {
      updates.deliveryConfig = {
        ...effectiveDeliveryConfig,
        thirdPartyDeliveryEnabled: false,
      };
    } else if (Boolean(effectiveDeliveryConfig.thirdPartyDeliveryEnabled)) {
      if (!effectiveDeliveryEnabled) {
        return res.status(400).json({
          success: false,
          message: 'Enable delivery for your store before enabling third-party courier delivery.',
        });
      }
      if (!String(effectiveAddress).trim() || !String(effectiveCity).trim()) {
        return res.status(400).json({
          success: false,
          message: 'A registered store street address and city are required before enabling third-party courier delivery.',
        });
      }
    }

    const parsedLat = body.latitude !== undefined && body.latitude !== null && body.latitude !== '' ? Number(body.latitude) : null;
    const parsedLng = body.longitude !== undefined && body.longitude !== null && body.longitude !== '' ? Number(body.longitude) : null;

    const hasValidExplicitCoords = isValidCoordinate(parsedLat, parsedLng) && !isSanFranciscoPlaceholder(parsedLat, parsedLng, effectiveCity);
    const addressChanged = (updates.address && updates.address !== business.address) || (updates.city && updates.city !== business.city);

    if (hasValidExplicitCoords) {
      updates.latitude = parsedLat;
      updates.longitude = parsedLng;
    } else if (
      !isValidCoordinate(business.latitude, business.longitude) ||
      isSanFranciscoPlaceholder(business.latitude, business.longitude, effectiveCity) ||
      addressChanged
    ) {
      const geocoded = await geocodeAddress({
        address: effectiveAddress,
        city: effectiveCity,
        state: effectiveState,
        postalCode: effectivePostal,
        country: effectiveCountry,
      });
      if (geocoded && isValidCoordinate(geocoded.latitude, geocoded.longitude)) {
        updates.latitude = geocoded.latitude;
        updates.longitude = geocoded.longitude;
      } else if (!hasValidExplicitCoords) {
        updates.latitude = null;
        updates.longitude = null;
      }
    }

    const prevBusinessMedia = [business.logo, business.coverImage];
    const updated = await Business.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { returnDocument: 'after' }
    );
    if (updated && (updates.logo !== undefined || updates.coverImage !== undefined)) {
      await reconcileOwnedImageReplacements({
        previousUrls: prevBusinessMedia,
        nextUrls: [updated.logo, updated.coverImage],
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'business',
        entityId: String(updated._id),
      });
    }
    return res.json({
      success: true,
      message: 'Business profile updated successfully.',
      data: updated,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Soft-delete / archive business while preserving historical order records
router.delete('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.id);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const isAdmin = isAdminRole(req.user!.role);
    if (!isAdmin && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
    }

    const preservedOrdersCount = await Order.countDocuments({ business: String(business._id) });
    const archiveReason = isAdmin ? 'Business archived by administrator' : 'Business deleted by owner';

    business.isDeleted = true;
    business.deletedAt = new Date();
    business.deletedBy = String(req.user!._id);
    business.status = 'suspended';
    business.statusReason = archiveReason;
    business.deliveryAvailable = false;
    business.pickupAvailable = false;
    if (!business.statusAudit) {
      business.statusAudit = [];
    }
    business.statusAudit.push({
      status: 'suspended',
      reason: archiveReason,
      changedBy: req.user!.email || req.user!.name || String(req.user!._id),
      changedAt: new Date(),
    });
    await business.save();

    // Deactivate catalog & offers without destroying historical order references
    await Promise.all([
      Product.updateMany({ business: String(business._id) }, { isAvailable: false }),
      Service.updateMany({ business: String(business._id) }, { isAvailable: false }),
      Offer.updateMany({ business: String(business._id) }, { isActive: false }),
    ]);

    return res.json({
      success: true,
      message:
        preservedOrdersCount > 0
          ? 'Business archived and deactivated while preserving historical order records.'
          : 'Business archived and deactivated successfully.',
      data: {
        _id: business._id,
        isDeleted: true,
        status: business.status,
        preservedOrdersCount,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// List merchant-managed delivery personnel for this business (Owning Merchant or Admin)
router.get(
  '/:id/delivery-personnel',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const ownership = await verifyBusinessOwnership(String(req.params.id || ''), req.user!);
      if (!ownership.ok || !ownership.business) {
        return res.status(ownership.status || 403).json({
          success: false,
          message: ownership.message || 'Forbidden.',
        });
      }

      const businessId = String(ownership.business._id);
      const staffDocs = await User.find({
        role: 'delivery_person',
        assignedBusiness: businessId,
      })
        .select('_id name email phone role status assignedBusiness createdAt updatedAt')
        .sort({ createdAt: -1 })
        .lean();

      const activeCountsRaw = await Order.aggregate([
        {
          $match: {
            business: businessId,
            deliveryType: 'delivery',
            orderStatus: { $in: ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery'] },
            'deliveryAssignment.deliveryPersonId': { $exists: true, $ne: null },
          },
        },
        {
          $group: {
            _id: '$deliveryAssignment.deliveryPersonId',
            count: { $sum: 1 },
          },
        },
      ]);
      const countMap = new Map<string, number>(
        activeCountsRaw.map((entry: any) => [String(entry._id), Number(entry.count || 0)])
      );

      return res.json({
        success: true,
        data: staffDocs.map((staff: any) => ({
          _id: String(staff._id),
          name: staff.name || '',
          email: staff.email || '',
          phone: staff.phone || '',
          role: 'delivery_person' as const,
          status: (staff.status || 'active') as 'active' | 'suspended' | 'disabled',
          assignedBusiness: String(staff.assignedBusiness || businessId),
          activeAssignedOrdersCount: countMap.get(String(staff._id)) || 0,
          createdAt: staff.createdAt,
          updatedAt: staff.updatedAt,
        })),
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Create a store-scoped delivery_person account (Owning Merchant or Admin; never hijacks existing users)
router.post(
  '/:id/delivery-personnel',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const ownership = await verifyBusinessOwnership(String(req.params.id || ''), req.user!);
      if (!ownership.ok || !ownership.business) {
        return res.status(ownership.status || 403).json({
          success: false,
          message: ownership.message || 'Forbidden.',
        });
      }

      const business = ownership.business;
      const isAdmin = isAdminRole(req.user!.role);
      if (!isAdmin && business.status !== 'active') {
        return res.status(403).json({
          success: false,
          message: 'Storefront must be approved and active before adding delivery personnel.',
        });
      }

      const body = req.body || {};
      if (body.role !== undefined && body.role !== 'delivery_person') {
        return res.status(400).json({
          success: false,
          message: 'Merchant staff accounts can only be created with the "delivery_person" role.',
        });
      }
      if (
        body.assignedBusiness !== undefined &&
        String(body.assignedBusiness).trim() !== String(business._id)
      ) {
        return res.status(403).json({
          success: false,
          message: 'Cannot assign delivery personnel to a different business.',
        });
      }

      const cleanName = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
      const cleanEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const cleanPhone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 20) : '';
      const rawPassword = typeof body.password === 'string' ? body.password : '';

      if (cleanName.length < 2) {
        return res.status(400).json({
          success: false,
          message: 'Delivery person name must be at least 2 characters.',
        });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid email address for delivery staff.',
        });
      }
      if (!cleanPhone || cleanPhone.replace(/\D/g, '').length < 7) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid contact phone number (at least 7 digits).',
        });
      }
      if (rawPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Temporary password must be at least 6 characters.',
        });
      }

      const existingUser = await User.findOne({ email: cleanEmail }).select('_id').lean();
      if (existingUser) {
        return res.status(409).json({
          success: false,
          message: 'An account with this email already exists. Use a dedicated staff email address.',
        });
      }

      const hashedPassword = await bcrypt.hash(rawPassword, 10);
      const created = await User.create({
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        password: hashedPassword,
        role: 'delivery_person',
        assignedBusiness: String(business._id),
        status: 'active',
      });

      try {
        await AuditLog.create({
          actor: String(req.user!._id),
          actorRole: req.user!.role,
          action: 'business.delivery_person_created',
          targetType: 'business',
          targetId: String(business._id),
          details: {
            deliveryPersonId: String(created._id),
            deliveryPersonEmail: cleanEmail,
          },
        });
      } catch {
        // Non-blocking audit log fallback
      }

      return res.status(201).json({
        success: true,
        message: `Delivery person "${created.name}" added to ${business.name}.`,
        data: {
          _id: String(created._id),
          name: created.name,
          email: created.email,
          phone: created.phone || '',
          role: 'delivery_person' as const,
          status: (created.status || 'active') as 'active' | 'suspended' | 'disabled',
          assignedBusiness: String(created.assignedBusiness || business._id),
          activeAssignedOrdersCount: 0,
          createdAt: created.createdAt,
          updatedAt: created.updatedAt,
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Update a store's delivery person status or contact details (Owning Merchant or Admin)
router.patch(
  '/:id/delivery-personnel/:staffId',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const ownership = await verifyBusinessOwnership(String(req.params.id || ''), req.user!);
      if (!ownership.ok || !ownership.business) {
        return res.status(ownership.status || 403).json({
          success: false,
          message: ownership.message || 'Forbidden.',
        });
      }

      const staffId = String(req.params.staffId || '').trim();
      if (!VALID_BUSINESS_IDENTIFIER.test(staffId)) {
        return res.status(400).json({ success: false, message: 'Invalid delivery staff ID.' });
      }

      const staffUser = await User.findById(staffId);
      if (!staffUser || staffUser.role !== 'delivery_person') {
        return res.status(404).json({ success: false, message: 'Delivery person not found.' });
      }

      if (String(staffUser.assignedBusiness || '') !== String(ownership.business._id)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. This delivery person does not belong to your business.',
        });
      }

      const { name, phone, status } = req.body || {};
      if (name !== undefined) {
        const cleanName = typeof name === 'string' ? name.trim().slice(0, 80) : '';
        if (cleanName.length < 2) {
          return res.status(400).json({ success: false, message: 'Name must be at least 2 characters.' });
        }
        staffUser.name = cleanName;
      }
      if (phone !== undefined) {
        const cleanPhone = typeof phone === 'string' ? phone.trim().slice(0, 20) : '';
        if (!cleanPhone || cleanPhone.replace(/\D/g, '').length < 7) {
          return res.status(400).json({ success: false, message: 'Valid phone number required.' });
        }
        staffUser.phone = cleanPhone;
      }
      if (status !== undefined) {
        if (status !== 'active' && status !== 'disabled') {
          return res.status(400).json({
            success: false,
            message: 'Delivery personnel status must be "active" or "disabled".',
          });
        }
        if (staffUser.status !== status) {
          staffUser.status = status;
          if (status === 'disabled') {
            staffUser.tokenVersion = Number(staffUser.tokenVersion || 0) + 1;
          }
        }
      }

      await staffUser.save();

      return res.json({
        success: true,
        message: 'Delivery person updated successfully.',
        data: {
          _id: String(staffUser._id),
          name: staffUser.name,
          email: staffUser.email,
          phone: staffUser.phone || '',
          role: 'delivery_person' as const,
          status: (staffUser.status || 'active') as 'active' | 'suspended' | 'disabled',
          assignedBusiness: String(staffUser.assignedBusiness || ownership.business._id),
          createdAt: staffUser.createdAt,
          updatedAt: staffUser.updatedAt,
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }
);

export default router;
