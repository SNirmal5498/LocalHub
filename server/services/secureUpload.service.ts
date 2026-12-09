import crypto from 'crypto';
import path from 'path';
import { MediaAsset, MediaAssetCategory } from '../models/MediaAsset.js';
import { hasAsciiControlChars } from '../utils/controlChars.js';

export type UploadCategory = MediaAssetCategory;

export class UploadSecurityError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'UploadSecurityError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface UploadCategoryRule {
  category: UploadCategory;
  allowedMimes: ReadonlySet<string>;
  allowedExtensions: ReadonlySet<string>;
  maxBytes: number;
  maxFiles: number;
  isPrivate: boolean;
  defaultFolder: string;
  cloudinaryTransform?: string;
}

const MB = 1024 * 1024;
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const DOC_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const DOC_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp']);

export const UPLOAD_CATEGORY_RULES: Record<UploadCategory, UploadCategoryRule> = {
  profile: {
    category: 'profile',
    allowedMimes: IMAGE_MIMES,
    allowedExtensions: IMAGE_EXTENSIONS,
    maxBytes: 3 * MB,
    maxFiles: 1,
    isPrivate: false,
    defaultFolder: 'localhub/profiles',
    cloudinaryTransform: 'c_limit,w_512,h_512,q_auto:good,f_webp',
  },
  product: {
    category: 'product',
    allowedMimes: IMAGE_MIMES,
    allowedExtensions: IMAGE_EXTENSIONS,
    maxBytes: 5 * MB,
    maxFiles: 8,
    isPrivate: false,
    defaultFolder: 'localhub/products',
    cloudinaryTransform: 'c_limit,w_1400,h_1400,q_auto:good,f_webp',
  },
  business: {
    category: 'business',
    allowedMimes: IMAGE_MIMES,
    allowedExtensions: IMAGE_EXTENSIONS,
    maxBytes: 5 * MB,
    maxFiles: 5,
    isPrivate: false,
    defaultFolder: 'localhub/businesses',
    cloudinaryTransform: 'c_limit,w_1600,h_1200,q_auto:good,f_webp',
  },
  review: {
    category: 'review',
    allowedMimes: IMAGE_MIMES,
    allowedExtensions: IMAGE_EXTENSIONS,
    maxBytes: 5 * MB,
    maxFiles: 4,
    isPrivate: false,
    defaultFolder: 'localhub/reviews',
    cloudinaryTransform: 'c_limit,w_1200,h_1200,q_auto:good,f_webp',
  },
  category: {
    category: 'category',
    allowedMimes: IMAGE_MIMES,
    allowedExtensions: IMAGE_EXTENSIONS,
    maxBytes: 5 * MB,
    maxFiles: 1,
    isPrivate: false,
    defaultFolder: 'localhub/categories',
    cloudinaryTransform: 'c_limit,w_800,h_800,q_auto:good,f_webp',
  },
  campaign: {
    category: 'campaign',
    allowedMimes: IMAGE_MIMES,
    allowedExtensions: IMAGE_EXTENSIONS,
    maxBytes: 5 * MB,
    maxFiles: 1,
    isPrivate: false,
    defaultFolder: 'localhub/campaigns',
    cloudinaryTransform: 'c_limit,w_1600,h_900,q_auto:good,f_webp',
  },
  platform: {
    category: 'platform',
    allowedMimes: IMAGE_MIMES,
    allowedExtensions: IMAGE_EXTENSIONS,
    maxBytes: 5 * MB,
    maxFiles: 1,
    isPrivate: false,
    defaultFolder: 'localhub/platform',
    cloudinaryTransform: 'c_limit,w_800,h_800,q_auto:good,f_webp',
  },
  document: {
    category: 'document',
    allowedMimes: DOC_MIMES,
    allowedExtensions: DOC_EXTENSIONS,
    maxBytes: 10 * MB,
    maxFiles: 5,
    isPrivate: true,
    defaultFolder: 'localhub/private/documents',
  },
  support: {
    category: 'support',
    allowedMimes: DOC_MIMES,
    allowedExtensions: DOC_EXTENSIONS,
    maxBytes: 10 * MB,
    maxFiles: 5,
    isPrivate: true,
    defaultFolder: 'localhub/private/support',
  },
  return: {
    category: 'return',
    allowedMimes: DOC_MIMES,
    allowedExtensions: DOC_EXTENSIONS,
    maxBytes: 10 * MB,
    maxFiles: 5,
    isPrivate: true,
    defaultFolder: 'localhub/private/returns',
  },
  dispute: {
    category: 'dispute',
    allowedMimes: DOC_MIMES,
    allowedExtensions: DOC_EXTENSIONS,
    maxBytes: 10 * MB,
    maxFiles: 3,
    isPrivate: true,
    defaultFolder: 'localhub/private/disputes',
  },
};

const DANGEROUS_EXTENSIONS = new Set([
  '.svg',
  '.svgz',
  '.html',
  '.htm',
  '.xhtml',
  '.xml',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.jsx',
  '.tsx',
  '.php',
  '.phtml',
  '.phar',
  '.sh',
  '.bash',
  '.zsh',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.vbe',
  '.wsf',
  '.exe',
  '.dll',
  '.com',
  '.scr',
  '.msi',
  '.jar',
  '.war',
  '.ear',
  '.py',
  '.rb',
  '.pl',
  '.cgi',
  '.asp',
  '.aspx',
  '.jsp',
  '.hta',
  '.lnk',
  '.iso',
  '.dmg',
]);

const EXTENSION_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

const MIME_TO_DEFAULT_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const LEGACY_FOLDER_TO_CATEGORY: Record<string, UploadCategory> = {
  localhub: 'review',
  localhub_reviews: 'review',
  'localhub/reviews': 'review',
  localhub_profiles: 'profile',
  'localhub/profiles': 'profile',
  localhub_products: 'product',
  'localhub/products': 'product',
  localhub_businesses: 'business',
  'localhub/businesses': 'business',
  localhub_services: 'business',
  'localhub/services': 'business',
  localhub_categories: 'category',
  'localhub/categories': 'category',
  localhub_campaigns: 'campaign',
  'localhub/campaigns': 'campaign',
  localhub_platform: 'platform',
  'localhub/platform': 'platform',
};

type FetchLike = typeof fetch;
let customCloudinaryFetch: FetchLike | null = null;

export function setCloudinaryFetchForTesting(fn: FetchLike | null): void {
  customCloudinaryFetch = fn;
}

function getCloudinaryFetch(): FetchLike {
  return customCloudinaryFetch || fetch;
}

export function normalizeMimeAlias(rawMime: unknown): string {
  const clean = typeof rawMime === 'string' ? rawMime.trim().toLowerCase() : '';
  if (clean === 'image/jpg') return 'image/jpeg';
  return clean;
}

/**
 * Strip path traversal, directory prefixes, and control characters from a user-supplied filename.
 */
export function sanitizeUploadFileName(rawName: unknown): string {
  if (typeof rawName !== 'string') return '';
  if (hasAsciiControlChars(rawName, true)) {
    throw new UploadSecurityError(400, 'UNSAFE_FILENAME', 'File name contains invalid control characters.');
  }
  const normalizedSlashes = rawName.replace(/\\/g, '/').trim();
  if (normalizedSlashes.includes('..') || normalizedSlashes.includes('/')) {
    throw new UploadSecurityError(400, 'PATH_TRAVERSAL', 'File name cannot contain directory paths or traversal sequences.');
  }
  const cleaned = path.basename(normalizedSlashes).replace(/[^a-zA-Z0-9._ -]/g, '_').replace(/^\.+/, '');
  if (!cleaned || cleaned.length > 180) {
    throw new UploadSecurityError(400, 'INVALID_FILENAME', 'A valid file name (1-180 characters) is required.');
  }
  if (
    /\.(svg|svgz|html?|xhtml|xml|php\d?|phtml|phar|js|mjs|cjs|ts|jsx|tsx|sh|bash|bat|cmd|ps1|vbs|exe|dll|msi|jar|py|rb|pl|cgi|asp|aspx|jsp)\.[a-z0-9]+$/i.test(
      cleaned
    )
  ) {
    throw new UploadSecurityError(
      400,
      'DISALLOWED_DOUBLE_EXTENSION',
      'File name contains a suspicious dangerous double extension.'
    );
  }
  return cleaned;
}

/**
 * Detect actual file format strictly by magic bytes; never trusts client headers or extensions.
 */
export function detectActualMimeFromBytes(buffer: Buffer): string | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null;

  // Reject executable headers (Windows PE MZ, ELF, Mach-O, ZIP/JAR archives)
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) return null;
  if (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) return null;
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) return null;

  // PDF (%PDF-)
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  // PNG (89 50 4E 47 0D 0A 1A 0A)
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG (FF D8 FF)
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // WEBP (RIFF....WEBP)
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Detect markup, script, SVG, or executable payloads disguised inside uploaded buffers.
 */
export function hasDisallowedExecutableOrMarkupContent(buffer: Buffer): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return true;

  // Executable & archive magic signatures
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) return true; // PE / EXE / DLL
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) || // ELF
      (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04)) // ZIP/JAR
  ) {
    return true;
  }

  const head = buffer.subarray(0, 512).toString('utf8').replace(/^\uFEFF/, '').trimStart().toLowerCase();
  if (
    head.startsWith('#!') ||
    head.startsWith('<svg') ||
    head.startsWith('<html') ||
    head.startsWith('<!doctype') ||
    head.startsWith('<script') ||
    head.startsWith('<?php') ||
    head.startsWith('<?xml')
  ) {
    return true;
  }

  // Also check small buffers or ASCII header chunks for embedded <svg or <script polyglot markers in image prefixes
  const asciiProbe = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('latin1').toLowerCase();
  if (
    buffer[0] !== 0x25 && // non-PDF image payloads should never carry raw <script or <svg or <?php tags in header
    (asciiProbe.includes('<script') || asciiProbe.includes('<svg') || asciiProbe.includes('<?php'))
  ) {
    return true;
  }

  return false;
}

export function matchesMagicBytes(mimeType: string, buffer: Buffer): boolean {
  const normalized = normalizeMimeAlias(mimeType);
  if (!normalized || hasDisallowedExecutableOrMarkupContent(buffer)) return false;
  return detectActualMimeFromBytes(buffer) === normalized;
}

/**
 * Validate extension (if present), declared MIME, and binary buffer against category policy.
 */
export function validateBinaryUploadFile(params: {
  buffer: Buffer;
  fileName?: unknown;
  declaredMime?: unknown;
  category: UploadCategory;
  requireFileName?: boolean;
}): {
  valid: true;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
} | { valid: false; message: string; code: string } {
  const rule = UPLOAD_CATEGORY_RULES[params.category];
  if (!rule) {
    return { valid: false, code: 'INVALID_CATEGORY', message: 'Unsupported upload category.' };
  }

  let cleanFileName = '';
  if (params.fileName !== undefined && String(params.fileName || '').trim() !== '') {
    try {
      cleanFileName = sanitizeUploadFileName(params.fileName);
    } catch (err: any) {
      return {
        valid: false,
        code: err?.code || 'INVALID_FILENAME',
        message: err?.message || 'Invalid file name.',
      };
    }
  } else if (params.requireFileName) {
    return { valid: false, code: 'INVALID_FILENAME', message: 'Valid document file name is required.' };
  }

  if (cleanFileName) {
    const ext = path.extname(cleanFileName).toLowerCase();
    if (DANGEROUS_EXTENSIONS.has(ext)) {
      return {
        valid: false,
        code: 'DISALLOWED_FILE_TYPE',
        message: `File type "${ext}" is blocked for security reasons.`,
      };
    }
    if (!ext || !rule.allowedExtensions.has(ext)) {
      const allowedList = Array.from(rule.allowedExtensions).join(', ');
      return {
        valid: false,
        code: 'DISALLOWED_EXTENSION',
        message: `Unsupported file extension "${ext || '(none)'}". Allowed extensions: ${allowedList}.`,
      };
    }
  }

  const buffer = params.buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, code: 'EMPTY_FILE', message: 'Uploaded file cannot be empty.' };
  }
  if (buffer.length > rule.maxBytes) {
    const mbLimit = Math.round(rule.maxBytes / MB);
    return {
      valid: false,
      code: 'FILE_TOO_LARGE',
      message: `File size exceeds maximum limit of ${mbLimit} MB for ${params.category} uploads.`,
    };
  }

  if (hasDisallowedExecutableOrMarkupContent(buffer)) {
    return {
      valid: false,
      code: 'MALICIOUS_SIGNATURE',
      message: 'Executable, script, HTML, or SVG file content is strictly prohibited.',
    };
  }

  const actualMime = detectActualMimeFromBytes(buffer);
  if (!actualMime || !rule.allowedMimes.has(actualMime)) {
    return {
      valid: false,
      code: 'INVALID_MAGIC_BYTES',
      message: rule.allowedMimes.has('application/pdf')
        ? 'Unsupported or invalid binary file signature. Only PDF, PNG, JPG, and WEBP files are allowed.'
        : 'Unsupported or invalid binary image signature. Only PNG, JPG, and WEBP images are allowed.',
    };
  }

  const normalizedDeclared = normalizeMimeAlias(params.declaredMime);
  if (
    normalizedDeclared &&
    normalizedDeclared !== 'application/octet-stream' &&
    normalizedDeclared !== actualMime
  ) {
    return {
      valid: false,
      code: 'MIME_SIGNATURE_MISMATCH',
      message: 'File binary signature does not match the declared file type.',
    };
  }

  const ext = cleanFileName ? path.extname(cleanFileName).toLowerCase() : MIME_TO_DEFAULT_EXT[actualMime] || '';
  if (cleanFileName && EXTENSION_TO_MIME[ext] !== actualMime) {
    return {
      valid: false,
      code: 'EXTENSION_CONTENT_MISMATCH',
      message: 'File extension does not match the actual binary content.',
    };
  }

  const finalName = cleanFileName || `upload_${Date.now()}${MIME_TO_DEFAULT_EXT[actualMime] || ''}`;
  const dataUrl = `data:${actualMime};base64,${buffer.toString('base64')}`;

  return {
    valid: true,
    fileName: finalName,
    extension: ext,
    mimeType: actualMime,
    sizeBytes: buffer.length,
    dataUrl,
  };
}

export function validateImageAssetInput(
  rawImage: unknown,
  options: { category?: UploadCategory; allowRelativeAsset?: boolean } = {}
): { valid: true; url: string; mimeType?: string; sizeBytes?: number } | { valid: false; message: string } {
  const category = options.category || 'product';
  const rule = UPLOAD_CATEGORY_RULES[category] || UPLOAD_CATEGORY_RULES.product;
  const maxMb = Math.round(rule.maxBytes / MB);

  if (typeof rawImage !== 'string' || !rawImage.trim()) {
    return { valid: false, message: 'Image data or URL is required.' };
  }

  const trimmed = rawImage.trim();

  if (trimmed.startsWith('data:')) {
    const normalizedDataUrl = trimmed.startsWith('data:image/jpg;base64,')
      ? trimmed.replace('data:image/jpg;base64,', 'data:image/jpeg;base64,')
      : trimmed;

    const commaIndex = normalizedDataUrl.indexOf(',');
    if (commaIndex === -1) {
      return { valid: false, message: 'Invalid image data URL encoding.' };
    }

    const header = normalizedDataUrl.slice(0, commaIndex).toLowerCase();
    const matchedMime = Array.from(IMAGE_MIMES).find(mime => header === `data:${mime};base64`);
    if (!matchedMime) {
      return {
        valid: false,
        message: 'Only PNG, JPG, and WEBP images are permitted.',
      };
    }

    const base64Body = normalizedDataUrl.slice(commaIndex + 1);
    if (!base64Body || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
      return { valid: false, message: 'Corrupted base64 image payload.' };
    }

    const decoded = Buffer.from(base64Body, 'base64');
    if (decoded.length === 0 || decoded.length > rule.maxBytes) {
      return {
        valid: false,
        message: `Image size must be greater than 0 bytes and at most ${maxMb} MB.`,
      };
    }

    if (!matchesMagicBytes(matchedMime, decoded)) {
      return { valid: false, message: 'Image binary signature does not match declared file format.' };
    }

    return {
      valid: true,
      url: normalizedDataUrl,
      mimeType: matchedMime,
      sizeBytes: decoded.length,
    };
  }

  if (options.allowRelativeAsset && (trimmed.startsWith('/uploads/') || trimmed.startsWith('/assets/'))) {
    if (trimmed.includes('..') || trimmed.includes('\\') || hasAsciiControlChars(trimmed) || trimmed.length > 400) {
      return { valid: false, message: 'Invalid local asset path.' };
    }
    const ext = path.extname(trimmed.split('?')[0]).toLowerCase();
    if (ext && DANGEROUS_EXTENSIONS.has(ext)) {
      return { valid: false, message: 'SVG, HTML, and script asset URLs are not allowed.' };
    }
    return { valid: true, url: trimmed };
  }

  if (trimmed.length > 2048) {
    return { valid: false, message: 'Image URL exceeds maximum allowed length.' };
  }

  try {
    const parsed = new URL(trimmed);
    const isProd = process.env.NODE_ENV === 'production';
    const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && (parsed.protocol !== 'http:' || (isProd && !isLocalHost))) {
      return {
        valid: false,
        message: isProd
          ? 'External image URLs in production must use HTTPS.'
          : 'Only HTTP/HTTPS image URLs are allowed.',
      };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, message: 'Image URLs cannot contain embedded credentials.' };
    }
    if (
      /\/businesses\/[^/]+\/documents\//i.test(parsed.pathname) ||
      /\/support-tickets\/[^/]+\/attachments\//i.test(parsed.pathname) ||
      /\/returns\/[^/]+\/attachments\//i.test(parsed.pathname) ||
      /\/disputes\/[^/]+\/attachments\//i.test(parsed.pathname)
    ) {
      return {
        valid: false,
        message: 'Private verification or evidence document URLs cannot be exposed as public images.',
      };
    }
    const pathnameExt = path.extname(parsed.pathname).toLowerCase();
    if (pathnameExt && (DANGEROUS_EXTENSIONS.has(pathnameExt) || pathnameExt === '.pdf')) {
      return {
        valid: false,
        message: `URL points to disallowed non-image file extension "${pathnameExt}".`,
      };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, message: 'Invalid image URL format.' };
  }
}

export function validateVerificationDocumentPayload(
  raw: unknown,
  options: { category?: 'document' | 'support' | 'return' | 'dispute' } = {}
):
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

  const category = options.category || 'document';
  const input = raw as Record<string, unknown>;
  const rawFileName = typeof input.fileName === 'string' ? input.fileName.trim() : '';
  const mimeType = normalizeMimeAlias(input.mimeType);
  const dataUrl =
    typeof input.dataUrl === 'string'
      ? input.dataUrl.trim()
      : typeof input.storageData === 'string'
        ? input.storageData.trim()
        : '';

  if (!rawFileName || rawFileName.length > 180) {
    return { valid: false, message: 'Valid document file name is required.' };
  }

  let cleanFileName = rawFileName;
  try {
    cleanFileName = sanitizeUploadFileName(rawFileName);
  } catch (err: any) {
    return { valid: false, message: err?.message || 'Unsafe document file name.' };
  }

  const title =
    typeof input.title === 'string' && input.title.trim()
      ? input.title.trim().slice(0, 120)
      : cleanFileName.slice(0, 120);
  const documentType =
    typeof input.documentType === 'string' && input.documentType.trim()
      ? input.documentType.trim().slice(0, 60)
      : 'business_license';

  if (!DOC_MIMES.has(mimeType)) {
    return {
      valid: false,
      message: 'Unsupported document type. Only PDF, PNG, JPG, and WEBP files are allowed.',
    };
  }

  const normalizedDataUrl = dataUrl.startsWith('data:image/jpg;base64,')
    ? dataUrl.replace('data:image/jpg;base64,', 'data:image/jpeg;base64,')
    : dataUrl;

  const expectedPrefix = `data:${mimeType};base64,`;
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
  const validated = validateBinaryUploadFile({
    buffer: decoded,
    fileName: cleanFileName,
    declaredMime: mimeType,
    category,
    requireFileName: true,
  });

  if (!validated.valid) {
    return { valid: false, message: validated.message };
  }

  const id =
    typeof input._id === 'string' && input._id.trim()
      ? input._id.trim()
      : crypto.randomUUID();

  return {
    valid: true,
    doc: {
      _id: id,
      title: title || validated.fileName,
      documentType,
      fileName: validated.fileName,
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      storageProvider: 'private_db',
      storageData: validated.dataUrl,
    },
  };
}

export function isCloudinaryConfigured(): boolean {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim() || '';
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim() || '';
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim() || '';
  return Boolean(cloudName && apiKey && apiSecret);
}

/**
 * Compute Cloudinary SHA-1 signature strictly sorted alphabetically over signed parameters.
 */
export function signCloudinaryParams(
  params: Record<string, string | number | boolean | undefined>,
  apiSecret: string
): string {
  const payload = Object.entries(params)
    .filter(([, val]) => val !== undefined && val !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, val]) => `${key}=${val}`)
    .join('&');
  return crypto
    .createHash('sha1')
    .update(`${payload}${apiSecret}`)
    .digest('hex');
}

function buildSafeScopeId(rawId: unknown, fallback = 'shared'): string {
  const clean = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return clean.slice(0, 48) || fallback;
}

export function resolveCategoryFromFolder(
  requestedFolder: unknown,
  explicitCategory?: UploadCategory
): { category: UploadCategory; folderKey: string } {
  if (explicitCategory && UPLOAD_CATEGORY_RULES[explicitCategory]) {
    return {
      category: explicitCategory,
      folderKey: UPLOAD_CATEGORY_RULES[explicitCategory].defaultFolder,
    };
  }
  const raw = typeof requestedFolder === 'string' ? requestedFolder.trim().toLowerCase() : 'localhub';
  if (!raw || raw.includes('..') || raw.includes('\\') || hasAsciiControlChars(raw)) {
    throw new UploadSecurityError(400, 'INVALID_FOLDER', 'Invalid upload folder specified.');
  }
  const mappedCategory = LEGACY_FOLDER_TO_CATEGORY[raw];
  if (!mappedCategory) {
    throw new UploadSecurityError(403, 'FOLDER_NOT_ALLOWED', `Upload folder "${raw}" is not permitted.`);
  }
  return {
    category: mappedCategory,
    folderKey: UPLOAD_CATEGORY_RULES[mappedCategory].defaultFolder,
  };
}

export function buildScopedFolderPath(
  category: UploadCategory,
  ownerId?: string,
  businessId?: string
): string {
  const base = UPLOAD_CATEGORY_RULES[category].defaultFolder;
  if (category === 'profile' || category === 'review' || category === 'support' || category === 'return' || category === 'dispute') {
    return `${base}/${buildSafeScopeId(ownerId)}`;
  }
  if (category === 'product' || category === 'business' || category === 'document') {
    return `${base}/${buildSafeScopeId(businessId || ownerId)}`;
  }
  return base;
}

export interface UploadedImageResult {
  url: string;
  originalUrl: string;
  publicId: string;
  provider: 'cloudinary' | 'local_data_url' | 'external_url';
  format?: string;
  bytes?: number;
  width?: number | null;
  height?: number | null;
  optimized: boolean;
  message: string;
}

/**
 * Process validated public image upload via signed Cloudinary REST API (with incoming resize/WebP optimization),
 * failing closed when Cloudinary is configured so corrupted/failed uploads never write partial URLs.
 */
export async function processImageUpload(
  safeImage: string,
  folderOrCategory: string,
  options: {
    category?: UploadCategory;
    ownerId?: string;
    ownerRole?: string;
    businessId?: string;
    fileName?: string;
    mimeType?: string;
    sizeBytes?: number;
    trackAsset?: boolean;
  } = {}
): Promise<UploadedImageResult> {
  const category = options.category || resolveCategoryFromFolder(folderOrCategory).category;
  const rule = UPLOAD_CATEGORY_RULES[category];
  const scopedFolder = options.ownerId
    ? buildScopedFolderPath(category, options.ownerId, options.businessId)
    : folderOrCategory.replace(/^\/+|\/+$/g, '') || rule.defaultFolder;

  const uniqueToken = crypto.randomBytes(8).toString('hex');
  const publicIdLeaf = `${category}_${Date.now()}_${uniqueToken}`;
  const fullPublicId = `${scopedFolder}/${publicIdLeaf}`;

  if (isCloudinaryConfigured()) {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME!.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY!.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET!.trim();

    const timestamp = Math.floor(Date.now() / 1000);
    const signedParams: Record<string, string | number> = {
      folder: scopedFolder,
      public_id: publicIdLeaf,
      timestamp,
      ...(rule.cloudinaryTransform ? { transformation: rule.cloudinaryTransform } : {}),
    };
    const signature = signCloudinaryParams(signedParams, apiSecret);

    const formData = new URLSearchParams();
    formData.append('file', safeImage);
    formData.append('api_key', apiKey);
    formData.append('timestamp', String(timestamp));
    formData.append('signature', signature);
    formData.append('folder', scopedFolder);
    formData.append('public_id', publicIdLeaf);
    if (rule.cloudinaryTransform) {
      formData.append('transformation', rule.cloudinaryTransform);
    }

    let uploadRes: globalThis.Response;
    try {
      uploadRes = await getCloudinaryFetch()(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
        {
          method: 'POST',
          body: formData,
        }
      );
    } catch (cloudErr: any) {
      throw new UploadSecurityError(
        502,
        'CLOUDINARY_UNREACHABLE',
        `Cloud storage upload failed cleanly without saving changes: ${cloudErr?.message || 'Network error'}`
      );
    }

    let uploadData: any = null;
    try {
      uploadData = await uploadRes.json();
    } catch {
      uploadData = null;
    }

    if (!uploadRes.ok || !uploadData?.secure_url) {
      const errMsg = uploadData?.error?.message || `Cloudinary rejected upload (HTTP ${uploadRes.status}).`;
      throw new UploadSecurityError(502, 'CLOUDINARY_UPLOAD_FAILED', errMsg);
    }

    const storedPublicId = String(uploadData.public_id || fullPublicId);
    const secureUrl = String(uploadData.secure_url);

    if (options.trackAsset !== false && options.ownerId) {
      await MediaAsset.create({
        publicId: storedPublicId,
        url: secureUrl,
        originalUrl: String(uploadData.url || secureUrl),
        ownerId: options.ownerId,
        ownerRole: options.ownerRole || 'customer',
        businessId: options.businessId || '',
        category,
        folder: scopedFolder,
        resourceType: 'image',
        accessType: 'public',
        provider: 'cloudinary',
        fileName: options.fileName || '',
        mimeType: options.mimeType || (uploadData.format ? `image/${uploadData.format}` : ''),
        sizeBytes: Number(uploadData.bytes || options.sizeBytes || 0),
        width: typeof uploadData.width === 'number' ? uploadData.width : null,
        height: typeof uploadData.height === 'number' ? uploadData.height : null,
        format: String(uploadData.format || 'webp'),
        status: 'staged',
      }).catch(async dbErr => {
        // Roll back Cloudinary asset immediately if DB metadata tracking fails
        await destroyCloudinaryAsset({ publicId: storedPublicId, resourceType: 'image', type: 'upload' }).catch(() => {});
        throw dbErr;
      });
    }

    return {
      url: secureUrl,
      originalUrl: String(uploadData.url || secureUrl),
      publicId: storedPublicId,
      provider: 'cloudinary',
      format: String(uploadData.format || 'webp'),
      bytes: Number(uploadData.bytes || options.sizeBytes || 0),
      width: typeof uploadData.width === 'number' ? uploadData.width : null,
      height: typeof uploadData.height === 'number' ? uploadData.height : null,
      optimized: Boolean(rule.cloudinaryTransform),
      message: 'Image optimized and uploaded to Cloudinary successfully.',
    };
  }

  const localProvider = safeImage.startsWith('data:') ? 'local_data_url' : 'external_url';
  if (options.trackAsset && options.ownerId && localProvider === 'local_data_url') {
    await MediaAsset.create({
      publicId: fullPublicId,
      url: safeImage,
      ownerId: options.ownerId,
      ownerRole: options.ownerRole || 'customer',
      businessId: options.businessId || '',
      category,
      folder: scopedFolder,
      resourceType: 'image',
      accessType: 'public',
      provider: localProvider,
      fileName: options.fileName || '',
      mimeType: options.mimeType || '',
      sizeBytes: Number(options.sizeBytes || 0),
      status: 'staged',
    }).catch(() => {});
  }

  return {
    url: safeImage,
    originalUrl: safeImage,
    publicId: fullPublicId,
    provider: localProvider,
    bytes: options.sizeBytes,
    optimized: false,
    message:
      localProvider === 'local_data_url'
        ? 'Validated image prepared safely (Cloudinary credentials not configured in local environment).'
        : 'Validated external image URL accepted.',
  };
}

/**
 * Destroy an uploaded Cloudinary asset safely (used on replacement, deletion, and DB-failure rollback).
 */
export async function destroyCloudinaryAsset(params: {
  publicId: string;
  resourceType?: 'image' | 'raw';
  type?: 'upload' | 'authenticated';
}): Promise<{ destroyed: boolean; result: string }> {
  const publicId = String(params.publicId || '').trim();
  if (!publicId || !isCloudinaryConfigured()) {
    return { destroyed: false, result: 'skipped' };
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME!.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY!.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET!.trim();
  const resourceType = params.resourceType || 'image';
  const type = params.type || 'upload';
  const timestamp = Math.floor(Date.now() / 1000);

  const signedParams: Record<string, string | number> = {
    invalidate: 'true',
    public_id: publicId,
    timestamp,
  };
  const signature = signCloudinaryParams(signedParams, apiSecret);

  const formData = new URLSearchParams();
  formData.append('public_id', publicId);
  formData.append('api_key', apiKey);
  formData.append('timestamp', String(timestamp));
  formData.append('invalidate', 'true');
  formData.append('type', type);
  formData.append('signature', signature);

  try {
    const res = await getCloudinaryFetch()(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/destroy`,
      { method: 'POST', body: formData }
    );
    const body: any = await res.json().catch(() => null);
    const outcome = String(body?.result || (res.ok ? 'ok' : 'error'));
    if (res.ok && (outcome === 'ok' || outcome === 'not found')) {
      await MediaAsset.updateOne(
        { publicId },
        { $set: { status: 'deleted', deletedAt: new Date() } }
      ).catch(() => {});
      return { destroyed: outcome === 'ok', result: outcome };
    }
    return { destroyed: false, result: outcome };
  } catch (err: any) {
    console.warn('[Upload] Failed to destroy Cloudinary asset cleanly:', err?.message || 'Unknown error');
    return { destroyed: false, result: 'error' };
  }
}

/**
 * Mark newly referenced Cloudinary/staged URLs as attached, and clean up replaced URLs only if owned by the actor
 * and no longer referenced anywhere on the updated resource.
 */
export async function reconcileOwnedImageReplacements(params: {
  previousUrls: Array<string | undefined | null>;
  nextUrls: Array<string | undefined | null>;
  ownerId: string;
  isAdmin?: boolean;
  entityType: string;
  entityId: string;
}): Promise<void> {
  const prevClean = Array.from(
    new Set(params.previousUrls.map(u => String(u || '').trim()).filter(Boolean))
  );
  const nextClean = Array.from(
    new Set(params.nextUrls.map(u => String(u || '').trim()).filter(Boolean))
  );
  const nextSet = new Set(nextClean);

  if (nextClean.length > 0) {
    await MediaAsset.updateMany(
      { url: { $in: nextClean }, status: { $ne: 'deleted' } },
      {
        $set: {
          status: 'attached',
          attachedEntityType: params.entityType,
          attachedEntityId: params.entityId,
        },
      }
    ).catch(() => {});
  }

  const removedUrls = prevClean.filter(u => !nextSet.has(u));
  if (removedUrls.length === 0) return;

  const ownedAssets = await MediaAsset.find({
    url: { $in: removedUrls },
    status: { $ne: 'deleted' },
    provider: { $in: ['cloudinary', 'cloudinary_authenticated'] },
    ...(params.isAdmin ? {} : { ownerId: params.ownerId }),
  })
    .select('publicId resourceType accessType')
    .lean()
    .catch(() => []);

  for (const asset of ownedAssets) {
    await destroyCloudinaryAsset({
      publicId: asset.publicId,
      resourceType: asset.resourceType === 'raw' ? 'raw' : 'image',
      type: asset.accessType === 'authenticated' ? 'authenticated' : 'upload',
    }).catch(() => {});
  }
}

/**
 * Upload private supporting documentation or evidence strictly as an authenticated/private resource
 * so it can NEVER be accessed via an unauthenticated public CDN URL.
 */
export async function uploadPrivateAssetToCloudinary(params: {
  doc: {
    _id: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    storageData: string;
  };
  category: 'document' | 'support' | 'return' | 'dispute';
  ownerId: string;
  ownerRole: string;
  businessId?: string;
}): Promise<{
  storageProvider: 'private_db' | 'cloudinary_authenticated';
  storageData: string;
  publicId?: string;
}> {
  if (!isCloudinaryConfigured()) {
    return {
      storageProvider: 'private_db',
      storageData: params.doc.storageData,
    };
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME!.trim();
  const apiKey = process.env.CLOUDINARY_API_KEY!.trim();
  const apiSecret = process.env.CLOUDINARY_API_SECRET!.trim();
  const resourceType: 'image' | 'raw' = params.doc.mimeType === 'application/pdf' ? 'raw' : 'image';
  const scopedFolder = buildScopedFolderPath(params.category, params.ownerId, params.businessId);
  const publicIdLeaf = `${params.category}_${params.doc._id}_${crypto.randomBytes(6).toString('hex')}`;
  const timestamp = Math.floor(Date.now() / 1000);

  const signedParams = {
    access_mode: 'authenticated',
    folder: scopedFolder,
    public_id: publicIdLeaf,
    timestamp,
    type: 'authenticated',
  };
  const signature = signCloudinaryParams(signedParams, apiSecret);

  const formData = new URLSearchParams();
  formData.append('file', params.doc.storageData);
  formData.append('api_key', apiKey);
  formData.append('timestamp', String(timestamp));
  formData.append('signature', signature);
  formData.append('folder', scopedFolder);
  formData.append('public_id', publicIdLeaf);
  formData.append('type', 'authenticated');
  formData.append('access_mode', 'authenticated');

  let uploadRes: globalThis.Response;
  try {
    uploadRes = await getCloudinaryFetch()(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/upload`,
      { method: 'POST', body: formData }
    );
  } catch (err: any) {
    throw new UploadSecurityError(
      502,
      'CLOUDINARY_PRIVATE_UPLOAD_FAILED',
      `Failed to store private document securely: ${err?.message || 'Network error'}`
    );
  }

  const data: any = await uploadRes.json().catch(() => null);
  if (!uploadRes.ok || !data?.public_id) {
    throw new UploadSecurityError(
      502,
      'CLOUDINARY_PRIVATE_UPLOAD_FAILED',
      data?.error?.message || 'Private cloud storage upload failed.'
    );
  }

  const storedPublicId = String(data.public_id);
  const pointer = `cloudinary-auth://${resourceType}/${storedPublicId}`;

  await MediaAsset.create({
    publicId: storedPublicId,
    url: pointer,
    ownerId: params.ownerId,
    ownerRole: params.ownerRole,
    businessId: params.businessId || '',
    category: params.category,
    folder: scopedFolder,
    resourceType,
    accessType: 'authenticated',
    provider: 'cloudinary_authenticated',
    fileName: params.doc.fileName,
    mimeType: params.doc.mimeType,
    sizeBytes: params.doc.sizeBytes,
    status: 'staged',
  }).catch(async dbErr => {
    await destroyCloudinaryAsset({ publicId: storedPublicId, resourceType, type: 'authenticated' }).catch(() => {});
    throw dbErr;
  });

  return {
    storageProvider: 'cloudinary_authenticated',
    storageData: pointer,
    publicId: storedPublicId,
  };
}

/**
 * Decode stored private attachment data (`data:...` or `cloudinary-auth://...`) cleanly on authorized download routes.
 */
export async function resolvePrivateAttachmentBuffer(storageData: string): Promise<Buffer | null> {
  if (!storageData || typeof storageData !== 'string') return null;

  if (storageData.startsWith('data:')) {
    const commaIdx = storageData.indexOf(',');
    if (commaIdx === -1) return null;
    return Buffer.from(storageData.slice(commaIdx + 1), 'base64');
  }

  if (storageData.startsWith('cloudinary-auth://') && isCloudinaryConfigured()) {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME!.trim();
    const apiKey = process.env.CLOUDINARY_API_KEY!.trim();
    const apiSecret = process.env.CLOUDINARY_API_SECRET!.trim();

    const rest = storageData.slice('cloudinary-auth://'.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx === -1) return null;
    const resourceType = rest.slice(0, slashIdx) === 'raw' ? 'raw' : 'image';
    const publicId = rest.slice(slashIdx + 1);
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signCloudinaryParams({ public_id: publicId, timestamp, type: 'authenticated' }, apiSecret);

    const url =
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourceType}/download` +
      `?api_key=${encodeURIComponent(apiKey)}&public_id=${encodeURIComponent(publicId)}&timestamp=${timestamp}&type=authenticated&signature=${signature}`;
    const res = await getCloudinaryFetch()(url, { method: 'GET' });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    return Buffer.from(arr);
  }

  return null;
}

export interface ParsedMultipartPart {
  name: string;
  fileName?: string;
  contentType?: string;
  data: Buffer;
}

/**
 * Zero-dependency RFC 7578 multipart/form-data parser with bounded part & payload limits.
 */
export function parseMultipartFormData(
  rawBody: Buffer,
  contentTypeHeader: string,
  maxParts = 10
): { fields: Record<string, string>; files: ParsedMultipartPart[] } {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentTypeHeader || '');
  if (!boundaryMatch) {
    throw new UploadSecurityError(400, 'INVALID_MULTIPART', 'Missing multipart boundary in Content-Type header.');
  }
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  if (!boundary || boundary.length > 200) {
    throw new UploadSecurityError(400, 'INVALID_MULTIPART', 'Invalid multipart boundary.');
  }

  const delimiter = Buffer.from(`--${boundary}`);
  const crlf = Buffer.from('\r\n');
  const headerEndSep = Buffer.from('\r\n\r\n');

  const fields: Record<string, string> = {};
  const files: ParsedMultipartPart[] = [];

  let offset = rawBody.indexOf(delimiter);
  if (offset === -1) {
    throw new UploadSecurityError(400, 'INVALID_MULTIPART', 'Malformed multipart form body.');
  }

  let partCount = 0;
  while (offset !== -1) {
    const startAfterDelim = offset + delimiter.length;
    // End boundary "--"
    if (
      rawBody[startAfterDelim] === 0x2d &&
      rawBody[startAfterDelim + 1] === 0x2d
    ) {
      break;
    }

    partCount++;
    if (partCount > maxParts) {
      throw new UploadSecurityError(400, 'TOO_MANY_PARTS', `At most ${maxParts} form parts allowed per upload.`);
    }

    const bodyStartSearch = rawBody.indexOf(crlf, startAfterDelim);
    if (bodyStartSearch === -1) break;
    const headerStart = bodyStartSearch + crlf.length;
    const headerEnd = rawBody.indexOf(headerEndSep, headerStart);
    if (headerEnd === -1) break;

    const headersStr = rawBody.subarray(headerStart, headerEnd).toString('utf8');
    const contentStart = headerEnd + headerEndSep.length;
    const nextDelimiter = rawBody.indexOf(delimiter, contentStart);
    if (nextDelimiter === -1) break;

    // Trim trailing CRLF immediately preceding next boundary
    let contentEnd = nextDelimiter;
    if (contentEnd >= 2 && rawBody[contentEnd - 2] === 0x0d && rawBody[contentEnd - 1] === 0x0a) {
      contentEnd -= 2;
    }

    const partData = rawBody.subarray(contentStart, contentEnd);
    const dispMatch = /Content-Disposition:\s*form-data;\s*([^;\r\n]+(?:;\s*[^;\r\n]+)*)/i.exec(headersStr);
    const nameMatch = dispMatch ? /\bname="([^"]+)"/i.exec(dispMatch[1]) : null;
    const fileMatch = dispMatch ? /\bfilename="([^"]*)"/i.exec(dispMatch[1]) : null;
    const ctMatch = /Content-Type:\s*([^\r\n;]+)/i.exec(headersStr);

    const fieldName = nameMatch ? nameMatch[1] : '';
    if (fileMatch) {
      files.push({
        name: fieldName || 'file',
        fileName: fileMatch[1],
        contentType: ctMatch ? ctMatch[1].trim() : undefined,
        data: Buffer.from(partData),
      });
    } else if (fieldName) {
      fields[fieldName] = partData.toString('utf8');
    }

    offset = nextDelimiter;
  }

  return { fields, files };
}
