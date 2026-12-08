export type ClientUploadCategory =
  | 'profile'
  | 'product'
  | 'business'
  | 'review'
  | 'category'
  | 'campaign'
  | 'platform'
  | 'document'
  | 'support'
  | 'return'
  | 'dispute';

export interface ClientUploadRule {
  maxBytes: number;
  maxMbLabel: string;
  acceptAttr: string;
  allowedMimes: ReadonlySet<string>;
  allowedExtensions: ReadonlySet<string>;
  allowPdf: boolean;
}

const MB = 1024 * 1024;
const IMG_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const IMG_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const DOC_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const DOC_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.pdf']);

export const CLIENT_UPLOAD_RULES: Record<ClientUploadCategory, ClientUploadRule> = {
  profile: {
    maxBytes: 3 * MB,
    maxMbLabel: '3 MB',
    acceptAttr: '.png,.jpg,.jpeg,.webp',
    allowedMimes: IMG_MIMES,
    allowedExtensions: IMG_EXTS,
    allowPdf: false,
  },
  product: {
    maxBytes: 5 * MB,
    maxMbLabel: '5 MB',
    acceptAttr: '.png,.jpg,.jpeg,.webp',
    allowedMimes: IMG_MIMES,
    allowedExtensions: IMG_EXTS,
    allowPdf: false,
  },
  business: {
    maxBytes: 5 * MB,
    maxMbLabel: '5 MB',
    acceptAttr: '.png,.jpg,.jpeg,.webp',
    allowedMimes: IMG_MIMES,
    allowedExtensions: IMG_EXTS,
    allowPdf: false,
  },
  review: {
    maxBytes: 5 * MB,
    maxMbLabel: '5 MB',
    acceptAttr: '.png,.jpg,.jpeg,.webp',
    allowedMimes: IMG_MIMES,
    allowedExtensions: IMG_EXTS,
    allowPdf: false,
  },
  category: {
    maxBytes: 5 * MB,
    maxMbLabel: '5 MB',
    acceptAttr: '.png,.jpg,.jpeg,.webp',
    allowedMimes: IMG_MIMES,
    allowedExtensions: IMG_EXTS,
    allowPdf: false,
  },
  campaign: {
    maxBytes: 5 * MB,
    maxMbLabel: '5 MB',
    acceptAttr: '.png,.jpg,.jpeg,.webp',
    allowedMimes: IMG_MIMES,
    allowedExtensions: IMG_EXTS,
    allowPdf: false,
  },
  platform: {
    maxBytes: 5 * MB,
    maxMbLabel: '5 MB',
    acceptAttr: '.png,.jpg,.jpeg,.webp',
    allowedMimes: IMG_MIMES,
    allowedExtensions: IMG_EXTS,
    allowPdf: false,
  },
  document: {
    maxBytes: 10 * MB,
    maxMbLabel: '10 MB',
    acceptAttr: '.pdf,.png,.jpg,.jpeg,.webp',
    allowedMimes: DOC_MIMES,
    allowedExtensions: DOC_EXTS,
    allowPdf: true,
  },
  support: {
    maxBytes: 10 * MB,
    maxMbLabel: '10 MB',
    acceptAttr: '.pdf,.png,.jpg,.jpeg,.webp',
    allowedMimes: DOC_MIMES,
    allowedExtensions: DOC_EXTS,
    allowPdf: true,
  },
  return: {
    maxBytes: 10 * MB,
    maxMbLabel: '10 MB',
    acceptAttr: '.pdf,.png,.jpg,.jpeg,.webp',
    allowedMimes: DOC_MIMES,
    allowedExtensions: DOC_EXTS,
    allowPdf: true,
  },
  dispute: {
    maxBytes: 10 * MB,
    maxMbLabel: '10 MB',
    acceptAttr: '.pdf,.png,.jpg,.jpeg,.webp',
    allowedMimes: DOC_MIMES,
    allowedExtensions: DOC_EXTS,
    allowPdf: true,
  },
};

const DANGEROUS_DOUBLE_EXT_RE =
  /\.(svg|svgz|html?|xhtml|xml|php\d?|phtml|js|mjs|cjs|ts|jsx|tsx|sh|bat|cmd|ps1|vbs|exe|dll|msi|jar|asp|aspx|jsp)\.[a-z0-9]+$/i;

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx === -1 ? '' : fileName.slice(idx).toLowerCase();
}

export async function detectBrowserFileMagicMime(file: File): Promise<string | null> {
  try {
    const slice = await file.slice(0, 64).arrayBuffer();
    const bytes = new Uint8Array(slice);
    if (bytes.length < 4) return null;

    // Executable/script headers rejected immediately
    if (bytes[0] === 0x4d && bytes[1] === 0x5a) return null;
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return null;
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return null;

    const head = new TextDecoder('ascii', { fatal: false }).decode(bytes.slice(0, 64)).trimStart().toLowerCase();
    if (
      head.startsWith('<svg') ||
      head.startsWith('<html') ||
      head.startsWith('<!doctype') ||
      head.startsWith('<script') ||
      head.startsWith('<?php') ||
      head.startsWith('<?xml') ||
      head.startsWith('#!')
    ) {
      return null;
    }

    if (
      bytes.length >= 5 &&
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    ) {
      return 'application/pdf';
    }
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return 'image/png';
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }

    return null;
  } catch {
    return null;
  }
}

export async function validateClientUploadFile(
  file: File,
  category: ClientUploadCategory
): Promise<{ valid: true; normalizedMime: string } | { valid: false; error: string }> {
  const rule = CLIENT_UPLOAD_RULES[category];
  if (!file) {
    return { valid: false, error: 'Please select a file.' };
  }
  const fileName = String(file.name || '').trim();
  if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
    return { valid: false, error: 'Invalid file name.' };
  }
  if (DANGEROUS_DOUBLE_EXT_RE.test(fileName)) {
    return { valid: false, error: `"${fileName}" uses a disallowed file extension.` };
  }
  const ext = getExtension(fileName);
  if (!ext || !rule.allowedExtensions.has(ext)) {
    return {
      valid: false,
      error: rule.allowPdf
        ? `"${fileName}": Only PDF, PNG, JPG, or WEBP files are allowed.`
        : `"${fileName}": Only PNG, JPG, or WEBP images are allowed.`,
    };
  }
  if (file.size === 0) {
    return { valid: false, error: `"${fileName}" is empty (0 bytes).` };
  }
  if (file.size > rule.maxBytes) {
    return {
      valid: false,
      error: `"${fileName}" exceeds the ${rule.maxMbLabel} size limit.`,
    };
  }

  const normalizedMime = file.type === 'image/jpg' ? 'image/jpeg' : (file.type || '').toLowerCase();
  if (normalizedMime && !rule.allowedMimes.has(normalizedMime)) {
    return {
      valid: false,
      error: rule.allowPdf
        ? `"${fileName}": Unsupported format. Only PDF, PNG, JPG, and WEBP are allowed.`
        : `"${fileName}": Unsupported image format. Only PNG, JPG, and WEBP are allowed.`,
    };
  }

  const magicMime = await detectBrowserFileMagicMime(file);
  if (!magicMime || !rule.allowedMimes.has(magicMime)) {
    return {
      valid: false,
      error: `"${fileName}" failed security signature verification (corrupted or unsupported content).`,
    };
  }
  if (EXT_TO_MIME[ext] !== magicMime) {
    return {
      valid: false,
      error: `"${fileName}": File extension (${ext}) does not match actual file content.`,
    };
  }
  if (normalizedMime && normalizedMime !== magicMime) {
    return {
      valid: false,
      error: `"${fileName}": File content does not match declared MIME type.`,
    };
  }

  return { valid: true, normalizedMime: magicMime };
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export function formatFileBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
