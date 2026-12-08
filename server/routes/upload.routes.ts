import express, { NextFunction, Request, Response, Router } from 'express';
import { Business } from '../db/db.js';
import { MediaAsset } from '../models/MediaAsset.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import { uploadRateLimiter } from '../middleware/uploadRateLimit.js';
import {
  destroyCloudinaryAsset,
  parseMultipartFormData,
  processImageUpload,
  resolveCategoryFromFolder,
  UPLOAD_CATEGORY_RULES,
  UploadCategory,
  uploadPrivateAssetToCloudinary,
  UploadSecurityError,
  validateBinaryUploadFile,
  validateImageAssetInput,
  validateVerificationDocumentPayload,
} from '../services/secureUpload.service.js';

export {
  validateVerificationDocumentPayload,
  validateImageAssetInput,
  processImageUpload,
  UPLOAD_CATEGORY_RULES,
};

const router = Router();

// Parse multipart/form-data cleanly (raw binary up to 12 MB so 10 MB PDFs + form metadata fit safely)
const rawMultipartMiddleware = express.raw({
  type: 'multipart/form-data',
  limit: '12mb',
});

function handleMultipartParsing(req: Request, res: Response, next: NextFunction) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('multipart/form-data')) {
    return next();
  }
  return rawMultipartMiddleware(req, res, (err: any) => {
    if (err) {
      if (err.type === 'entity.too.large' || err.status === 413) {
        return res.status(413).json({
          success: false,
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Uploaded file exceeds the maximum allowed request size.',
        });
      }
      return res.status(400).json({
        success: false,
        code: 'INVALID_MULTIPART_BODY',
        message: err?.message || 'Unable to parse uploaded multipart file.',
      });
    }
    return next();
  });
}

router.use(handleMultipartParsing);

function extractSingleUploadedImagePayload(
  req: AuthRequest,
  category: UploadCategory
): {
  image: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
  folder?: string;
  businessId?: string;
} {
  if (Buffer.isBuffer(req.body)) {
    const contentType = String(req.headers['content-type'] || '');
    const { fields, files } = parseMultipartFormData(req.body, contentType, 8);
    if (files.length === 0) {
      throw new UploadSecurityError(400, 'MISSING_FILE', 'No file was provided in the multipart upload.');
    }
    if (files.length > 1) {
      throw new UploadSecurityError(400, 'TOO_MANY_FILES', 'Please upload one file at a time to this endpoint.');
    }
    const part = files[0];
    const validated = validateBinaryUploadFile({
      buffer: part.data,
      fileName: part.fileName,
      declaredMime: part.contentType,
      category,
      requireFileName: true,
    });
    if (!validated.valid) {
      throw new UploadSecurityError(400, validated.code, validated.message);
    }
    return {
      image: validated.dataUrl,
      fileName: validated.fileName,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      folder: fields.folder,
      businessId: fields.businessId,
    };
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
  if (typeof body.image !== 'string' || !body.image.trim()) {
    throw new UploadSecurityError(400, 'MISSING_IMAGE', 'Image data or URL is required.');
  }

  if (typeof body.fileName === 'string' && body.fileName.trim() && body.image.trim().startsWith('data:')) {
    const trimmed = body.image.trim();
    const normalized = trimmed.startsWith('data:image/jpg;base64,')
      ? trimmed.replace('data:image/jpg;base64,', 'data:image/jpeg;base64,')
      : trimmed;
    const commaIdx = normalized.indexOf(',');
    if (commaIdx === -1) {
      throw new UploadSecurityError(400, 'INVALID_DATA_URL', 'Invalid image data URL encoding.');
    }
    const header = normalized.slice(0, commaIdx).toLowerCase();
    const mimeMatch = /^data:([^;]+);base64$/.exec(header);
    const declaredMime = body.mimeType || mimeMatch?.[1] || '';
    const base64Body = normalized.slice(commaIdx + 1);
    if (!base64Body || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
      throw new UploadSecurityError(400, 'CORRUPTED_BASE64', 'Corrupted base64 image payload.');
    }
    const binaryCheck = validateBinaryUploadFile({
      buffer: Buffer.from(base64Body, 'base64'),
      fileName: body.fileName,
      declaredMime,
      category,
      requireFileName: true,
    });
    if (!binaryCheck.valid) {
      throw new UploadSecurityError(400, binaryCheck.code, binaryCheck.message);
    }
    return {
      image: binaryCheck.dataUrl,
      fileName: binaryCheck.fileName,
      mimeType: binaryCheck.mimeType,
      sizeBytes: binaryCheck.sizeBytes,
      folder: typeof body.folder === 'string' ? body.folder : undefined,
      businessId: typeof body.businessId === 'string' ? body.businessId : undefined,
    };
  }

  const validatedImage = validateImageAssetInput(body.image, { category });
  if (!validatedImage.valid) {
    throw new UploadSecurityError(400, 'INVALID_IMAGE', validatedImage.message);
  }

  return {
    image: validatedImage.url,
    fileName: typeof body.fileName === 'string' ? body.fileName.trim() : undefined,
    mimeType: validatedImage.mimeType,
    sizeBytes: validatedImage.sizeBytes,
    folder: typeof body.folder === 'string' ? body.folder : undefined,
    businessId: typeof body.businessId === 'string' ? body.businessId : undefined,
  };
}

function handleUploadRouteError(res: Response, error: any) {
  if (error instanceof UploadSecurityError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || 'File upload processing failed.',
  });
}

async function assertBusinessOwnershipForUpload(
  businessId: string,
  user: { _id: string; role: string },
  requireActiveStore: boolean
): Promise<void> {
  const cleanBizId = String(businessId || '').trim();
  if (!cleanBizId) {
    if (requireActiveStore && !isAdminRole(user.role)) {
      const hasActiveStore = await Business.exists({
        owner: String(user._id),
        status: 'active',
        isDeleted: { $ne: true },
      });
      if (!hasActiveStore) {
        throw new UploadSecurityError(
          403,
          'ACTIVE_STORE_REQUIRED',
          'An approved and active storefront is required before uploading product images.'
        );
      }
    }
    return;
  }

  const business = await Business.findById(cleanBizId).select('owner status isDeleted');
  if (!business || business.isDeleted) {
    throw new UploadSecurityError(404, 'BUSINESS_NOT_FOUND', 'Business not found.');
  }
  if (!isAdminRole(user.role) && String(business.owner) !== String(user._id)) {
    throw new UploadSecurityError(403, 'FORBIDDEN_BUSINESS', 'Forbidden. You do not own this business.');
  }
  if (requireActiveStore && !isAdminRole(user.role) && business.status !== 'active') {
    throw new UploadSecurityError(
      403,
      'STOREFRONT_NOT_ACTIVE',
      'Storefront must be approved and active before uploading product images.'
    );
  }
}

// Validate & stage private supporting document (merchant KYC / support / return / dispute; never public URL)
router.post('/document', authenticateToken, uploadRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    let rawPayload: any = req.body;
    let docCategory: 'document' | 'support' | 'return' | 'dispute' = 'document';
    let businessId = '';
    let persistPrivateCloud = false;

    if (Buffer.isBuffer(req.body)) {
      const { fields, files } = parseMultipartFormData(req.body, String(req.headers['content-type'] || ''), 8);
      if (files.length === 0) {
        throw new UploadSecurityError(400, 'MISSING_FILE', 'No supporting file was attached.');
      }
      if (files.length > 1) {
        throw new UploadSecurityError(400, 'TOO_MANY_FILES', 'Please attach one supporting file per request.');
      }
      const part = files[0];
      const requestedCat = String(fields.category || 'document').trim().toLowerCase();
      if (requestedCat === 'support' || requestedCat === 'return' || requestedCat === 'dispute' || requestedCat === 'document') {
        docCategory = requestedCat;
      }
      businessId = String(fields.businessId || '').trim();
      persistPrivateCloud = fields.persistPrivate === 'true';

      const binaryCheck = validateBinaryUploadFile({
        buffer: part.data,
        fileName: part.fileName,
        declaredMime: part.contentType,
        category: docCategory,
        requireFileName: true,
      });
      if (!binaryCheck.valid) {
        throw new UploadSecurityError(400, binaryCheck.code, binaryCheck.message);
      }

      rawPayload = {
        fileName: binaryCheck.fileName,
        mimeType: binaryCheck.mimeType,
        dataUrl: binaryCheck.dataUrl,
        title: fields.title || binaryCheck.fileName,
        documentType: fields.documentType || 'business_license',
      };
    } else if (req.body && typeof req.body === 'object') {
      const requestedCat = String(req.body.category || 'document').trim().toLowerCase();
      if (requestedCat === 'support' || requestedCat === 'return' || requestedCat === 'dispute' || requestedCat === 'document') {
        docCategory = requestedCat;
      }
      businessId = typeof req.body.businessId === 'string' ? req.body.businessId.trim() : '';
      persistPrivateCloud = req.body.persistPrivate === true;
    }

    if (businessId) {
      await assertBusinessOwnershipForUpload(
        businessId,
        { _id: String(req.user!._id), role: req.user!.role },
        false
      );
    }

    const result = validateVerificationDocumentPayload(rawPayload, { category: docCategory });
    if (!result.valid) {
      return res.status(400).json({ success: false, message: result.message });
    }

    let finalStorageProvider = result.doc.storageProvider;
    let finalDataUrl = result.doc.storageData;
    let publicId: string | undefined;

    if (persistPrivateCloud) {
      const privateStored = await uploadPrivateAssetToCloudinary({
        doc: result.doc,
        category: docCategory,
        ownerId: String(req.user!._id),
        ownerRole: req.user!.role,
        businessId,
      });
      finalStorageProvider = privateStored.storageProvider;
      finalDataUrl = privateStored.storageData;
      publicId = privateStored.publicId;
    }

    return res.json({
      success: true,
      message: 'Verification document validated for private submission.',
      data: {
        _id: result.doc._id,
        title: result.doc.title,
        documentType: result.doc.documentType,
        fileName: result.doc.fileName,
        mimeType: result.doc.mimeType,
        sizeBytes: result.doc.sizeBytes,
        storageProvider: finalStorageProvider,
        dataUrl: finalDataUrl,
        ...(publicId ? { publicId } : {}),
      },
    });
  } catch (error: any) {
    return handleUploadRouteError(res, error);
  }
});

// Self-scoped user profile avatar upload (JPEG/PNG/WEBP, max 3 MB)
router.post('/profile', authenticateToken, uploadRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const payload = extractSingleUploadedImagePayload(req, 'profile');
    const result = await processImageUpload(payload.image, 'localhub/profiles', {
      category: 'profile',
      ownerId: String(req.user!._id),
      ownerRole: req.user!.role,
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      sizeBytes: payload.sizeBytes,
      trackAsset: true,
    });

    return res.json({
      success: true,
      data: {
        url: result.url,
        provider: result.provider,
        publicId: result.publicId,
        optimized: result.optimized,
        format: result.format,
        bytes: result.bytes,
      },
      message: result.message,
    });
  } catch (error: any) {
    return handleUploadRouteError(res, error);
  }
});

// Storefront branding / service image upload (JPEG/PNG/WEBP, max 5 MB; onboarding customer, owning merchant, or admin)
router.post('/business', authenticateToken, uploadRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const payload = extractSingleUploadedImagePayload(req, 'business');
    if (payload.businessId) {
      await assertBusinessOwnershipForUpload(
        payload.businessId,
        { _id: String(req.user!._id), role: req.user!.role },
        false
      );
    }

    const result = await processImageUpload(payload.image, 'localhub/businesses', {
      category: 'business',
      ownerId: String(req.user!._id),
      ownerRole: req.user!.role,
      businessId: payload.businessId,
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      sizeBytes: payload.sizeBytes,
      trackAsset: true,
    });

    return res.json({
      success: true,
      data: {
        url: result.url,
        provider: result.provider,
        publicId: result.publicId,
        optimized: result.optimized,
        format: result.format,
        bytes: result.bytes,
      },
      message: result.message,
    });
  } catch (error: any) {
    return handleUploadRouteError(res, error);
  }
});

// Authorized product image upload (Approved Owning Merchant or Admin only)
router.post('/product', authenticateToken, requireRole('owner', 'admin'), uploadRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const payload = extractSingleUploadedImagePayload(req, 'product');
    await assertBusinessOwnershipForUpload(
      payload.businessId || '',
      { _id: String(req.user!._id), role: req.user!.role },
      true
    );

    const result = await processImageUpload(payload.image, 'localhub_products', {
      category: 'product',
      ownerId: String(req.user!._id),
      ownerRole: req.user!.role,
      businessId: payload.businessId,
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      sizeBytes: payload.sizeBytes,
      trackAsset: true,
    });

    return res.json({
      success: true,
      data: {
        url: result.url,
        provider: result.provider,
        publicId: result.publicId,
        optimized: result.optimized,
        format: result.format,
        bytes: result.bytes,
      },
      message: result.message,
    });
  } catch (error: any) {
    return handleUploadRouteError(res, error);
  }
});

// Generic role-checked image upload (allowlisted folders & strict category validation)
router.post('/', authenticateToken, uploadRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const requestedFolder =
      Buffer.isBuffer(req.body)
        ? parseMultipartFormData(Buffer.from(req.body), String(req.headers['content-type'] || ''), 8).fields.folder || 'localhub'
        : req.body?.folder ?? 'localhub';

    const resolved = resolveCategoryFromFolder(requestedFolder);
    const userRole = req.user!.role;
    const isAdmin = isAdminRole(userRole);

    if (
      (resolved.category === 'category' || resolved.category === 'campaign' || resolved.category === 'platform') &&
      !isAdmin
    ) {
      throw new UploadSecurityError(
        403,
        'ADMIN_REQUIRED',
        'Administrator permissions are required to upload into platform/category folders.'
      );
    }

    if (resolved.category === 'product' && !isAdmin && userRole !== 'owner') {
      throw new UploadSecurityError(
        403,
        'MERCHANT_REQUIRED',
        'Merchant or administrator role is required for product image uploads.'
      );
    }

    const payload = extractSingleUploadedImagePayload(req, resolved.category);
    if (resolved.category === 'product') {
      await assertBusinessOwnershipForUpload(
        payload.businessId || '',
        { _id: String(req.user!._id), role: userRole },
        true
      );
    } else if (resolved.category === 'business' && payload.businessId) {
      await assertBusinessOwnershipForUpload(
        payload.businessId,
        { _id: String(req.user!._id), role: userRole },
        false
      );
    }

    const result = await processImageUpload(payload.image, resolved.folderKey, {
      category: resolved.category,
      ownerId: String(req.user!._id),
      ownerRole: userRole,
      businessId: payload.businessId,
      fileName: payload.fileName,
      mimeType: payload.mimeType,
      sizeBytes: payload.sizeBytes,
      trackAsset: true,
    });

    return res.json({
      success: true,
      data: {
        url: result.url,
        provider: result.provider,
        publicId: result.publicId,
        optimized: result.optimized,
        format: result.format,
        bytes: result.bytes,
      },
      message: result.message,
    });
  } catch (error: any) {
    return handleUploadRouteError(res, error);
  }
});

// Owner-restricted or SuperAdmin cleanup of uploaded media assets
router.delete('/asset', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const publicId =
      typeof req.body?.publicId === 'string'
        ? req.body.publicId.trim()
        : typeof req.query.publicId === 'string'
          ? String(req.query.publicId).trim()
          : '';
    const url =
      typeof req.body?.url === 'string'
        ? req.body.url.trim()
        : typeof req.query.url === 'string'
          ? String(req.query.url).trim()
          : '';

    if (!publicId && !url) {
      return res.status(400).json({ success: false, message: 'Asset publicId or url is required.' });
    }

    const asset = await MediaAsset.findOne({
      ...(publicId ? { publicId } : { url }),
      status: { $ne: 'deleted' },
    });

    if (!asset) {
      return res.status(404).json({ success: false, message: 'Uploaded asset record not found.' });
    }

    const isAdmin = isAdminRole(req.user!.role);
    let ownsBusiness = false;
    if (!isAdmin && asset.businessId) {
      const biz = await Business.findById(asset.businessId).select('owner').lean();
      if (biz && String(biz.owner) === String(req.user!._id)) {
        ownsBusiness = true;
      }
    }

    if (!isAdmin && String(asset.ownerId) !== String(req.user!._id) && !ownsBusiness) {
      return res.status(403).json({
        success: false,
        code: 'FORBIDDEN_ASSET_DELETE',
        message: 'Forbidden. You can only delete files belonging to your own account or business.',
      });
    }

    if (asset.provider === 'cloudinary' || asset.provider === 'cloudinary_authenticated') {
      await destroyCloudinaryAsset({
        publicId: asset.publicId,
        resourceType: asset.resourceType === 'raw' ? 'raw' : 'image',
        type: asset.accessType === 'authenticated' ? 'authenticated' : 'upload',
      });
    }

    asset.status = 'deleted';
    asset.deletedAt = new Date();
    await asset.save();

    return res.json({
      success: true,
      message: 'Uploaded asset removed successfully.',
      data: {
        publicId: asset.publicId,
        status: asset.status,
      },
    });
  } catch (error: any) {
    return handleUploadRouteError(res, error);
  }
});

export default router;
