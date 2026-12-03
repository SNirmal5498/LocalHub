import crypto from 'crypto';
import { Router, Response } from 'express';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';

const router = Router();

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024; // 5 MB

function matchesMagicBytes(mimeType: string, buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 4).toString('ascii') === '%PDF';
  }
  if (mimeType === 'image/png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export function validateVerificationDocumentPayload(raw: unknown):
  | {
      valid: true;
      doc: {
        _id: string;
        title: string;
        documentType: string;
        fileName: string;
        mimeType: string;
        sizeBytes: number;
        storageProvider: string;
        storageData: string;
      };
    }
  | { valid: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, message: 'Supporting document payload must be an object.' };
  }

  const input = raw as Record<string, unknown>;
  const fileName = typeof input.fileName === 'string' ? input.fileName.trim() : '';
  const mimeType = typeof input.mimeType === 'string' ? input.mimeType.trim().toLowerCase() : '';
  const dataUrl =
    typeof input.dataUrl === 'string'
      ? input.dataUrl.trim()
      : typeof input.storageData === 'string'
        ? input.storageData.trim()
        : '';
  const title =
    typeof input.title === 'string' && input.title.trim()
      ? input.title.trim().slice(0, 120)
      : fileName.slice(0, 120);
  const documentType =
    typeof input.documentType === 'string' && input.documentType.trim()
      ? input.documentType.trim().slice(0, 60)
      : 'business_license';

  if (!fileName || fileName.length > 180) {
    return { valid: false, message: 'Valid document file name is required.' };
  }

  if (!ALLOWED_DOC_MIMES.has(mimeType)) {
    return {
      valid: false,
      message: 'Unsupported document type. Only PDF, PNG, JPG, and WEBP files are allowed.',
    };
  }

  const expectedPrefix = `data:${mimeType};base64,`;
  // Allow image/jpg alias to normalize cleanly with image/jpeg
  const normalizedDataUrl = dataUrl.startsWith('data:image/jpg;base64,')
    ? dataUrl.replace('data:image/jpg;base64,', 'data:image/jpeg;base64,')
    : dataUrl;

  if (!normalizedDataUrl.startsWith(expectedPrefix)) {
    return {
      valid: false,
      message: 'Invalid document data format or MIME header mismatch.',
    };
  }

  const base64Body = normalizedDataUrl.slice(expectedPrefix.length);
  if (!base64Body || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
    return { valid: false, message: 'Corrupted base64 document payload.' };
  }

  const decoded = Buffer.from(base64Body, 'base64');
  if (decoded.length === 0 || decoded.length > MAX_DOCUMENT_BYTES) {
    return {
      valid: false,
      message: 'Document size must be greater than 0 bytes and at most 5 MB.',
    };
  }

  if (!matchesMagicBytes(mimeType, decoded)) {
    return {
      valid: false,
      message: 'Document binary signature does not match the declared file type.',
    };
  }

  const id =
    typeof input._id === 'string' && input._id.trim()
      ? input._id.trim()
      : crypto.randomUUID();

  return {
    valid: true,
    doc: {
      _id: id,
      title: title || fileName,
      documentType,
      fileName,
      mimeType,
      sizeBytes: decoded.length,
      storageProvider: 'private_db',
      storageData: normalizedDataUrl,
    },
  };
}

// Validate & stage private supporting document for merchant verification (never public)
router.post('/document', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const result = validateVerificationDocumentPayload(req.body);
    if (!result.valid) {
      return res.status(400).json({ success: false, message: result.message });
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
        storageProvider: result.doc.storageProvider,
        dataUrl: result.doc.storageData,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Upload image (Cloudinary or Base64 data URL)
router.post('/', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const { image, folder = 'localhub' } = req.body;

    if (!image) {
      return res.status(400).json({ success: false, message: 'Image data or URL is required.' });
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;

    if (cloudName && apiKey && apiSecret) {
      try {
        // Upload to Cloudinary via REST API
        const timestamp = Math.round(new Date().getTime() / 1000);
        const crypto = await import('crypto');
        const signature = crypto
          .createHash('sha1')
          .update(`folder=${folder}&timestamp=${timestamp}${apiSecret}`)
          .digest('hex');

        const formData = new URLSearchParams();
        formData.append('file', image);
        formData.append('api_key', apiKey);
        formData.append('timestamp', timestamp.toString());
        formData.append('signature', signature);
        formData.append('folder', folder);

        const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
          method: 'POST',
          body: formData,
        });

        const uploadData = await uploadRes.json();
        if (uploadData.secure_url) {
          return res.json({
            success: true,
            data: {
              url: uploadData.secure_url,
              provider: 'cloudinary',
            },
          });
        } else {
          console.warn('[Upload] Cloudinary upload returned error:', uploadData);
        }
      } catch (cloudErr: any) {
        console.error('[Upload] Cloudinary error:', cloudErr);
      }
    }

    // If Cloudinary is not configured, notify via headers/response while allowing data URL
    return res.json({
      success: true,
      data: {
        url: image,
        provider: 'local_data_url',
      },
      message: cloudName
        ? 'Image processed.'
        : 'Cloudinary credentials (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET) are not configured. Storing image as direct asset URL.',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
