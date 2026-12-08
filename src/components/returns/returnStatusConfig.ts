import {
  ReturnRequestPriority,
  ReturnRequestReason,
  ReturnRequestStatus,
  ReturnResolutionOutcome,
} from '../../types/index.js';

export const RETURN_REASONS: ReturnRequestReason[] = [
  'Damaged product',
  'Wrong product received',
  'Missing item',
  'Product not as described',
  'Quality issue',
  'Other',
];

export const RETURN_STATUSES: ReturnRequestStatus[] = [
  'Requested',
  'Under Merchant Review',
  'Awaiting Customer Information',
  'Approved',
  'Rejected',
  'Return In Transit',
  'Returned to Merchant',
  'Under Dispute Review',
  'Refund Processing',
  'Refunded',
  'Closed',
];

export const RETURN_STATUS_STYLES: Record<string, string> = {
  Requested: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  'Under Merchant Review':
    'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  'Awaiting Customer Information':
    'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30',
  Approved: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  Rejected: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
  'Return In Transit':
    'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
  'Returned to Merchant':
    'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30',
  'Under Dispute Review':
    'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
  'Refund Processing':
    'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
  Refunded:
    'bg-emerald-600/20 text-emerald-800 dark:text-emerald-200 border-emerald-600/40',
  Closed:
    'bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700',
};

export const RETURN_PRIORITY_STYLES: Record<ReturnRequestPriority, string> = {
  low: 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300',
  medium: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  high: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  urgent: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
};

export const RESOLUTION_OUTCOME_LABELS: Record<ReturnResolutionOutcome, string> = {
  none: 'Pending',
  approved_refund: 'Approved Full Refund',
  partial_refund: 'Approved Partial Refund',
  return_and_refund: 'Approve Return & Refund After Receipt',
  favor_customer: 'Resolved in Favor of Customer',
  favor_merchant: 'Resolved in Favor of Merchant',
  rejected: 'Rejected Return Request',
  closed_no_action: 'Closed Without Financial Action',
};

import {
  readFileAsDataUrl,
  validateClientUploadFile,
} from '../../utils/fileUpload.js';

export interface PendingReturnUpload {
  fileName: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
}

export async function readReturnEvidenceFiles(
  fileList: FileList | null,
  currentCount = 0
): Promise<{ files: PendingReturnUpload[]; errors: string[] }> {
  if (!fileList || fileList.length === 0) {
    return { files: [], errors: [] };
  }
  const files: PendingReturnUpload[] = [];
  const errors: string[] = [];

  for (const file of Array.from(fileList)) {
    if (currentCount + files.length >= 5) {
      errors.push('Maximum 5 supporting files can be attached at once.');
      break;
    }
    const validation = await validateClientUploadFile(file, 'return');
    if (!validation.valid) {
      errors.push(validation.error);
      continue;
    }
    const dataUrl = await readFileAsDataUrl(file);
    files.push({
      fileName: file.name,
      mimeType: validation.normalizedMime,
      dataUrl,
      sizeBytes: file.size,
    });
  }

  return { files, errors };
}
