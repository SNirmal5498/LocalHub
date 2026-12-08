import React, { useId, useRef, useState } from 'react';
import { CheckCircle2, Image as ImageIcon, Loader2, Trash2, UploadCloud, AlertCircle } from 'lucide-react';
import { api } from '../../services/api.js';
import {
  CLIENT_UPLOAD_RULES,
  ClientUploadCategory,
  validateClientUploadFile,
} from '../../utils/fileUpload.js';

interface SecureImageUploaderProps {
  category: Exclude<ClientUploadCategory, 'document' | 'support' | 'return' | 'dispute'>;
  value: string;
  onChange: (nextUrl: string) => void;
  label?: string;
  hint?: string;
  businessId?: string;
  allowUrlInput?: boolean;
  urlPlaceholder?: string;
  disabled?: boolean;
  previewVariant?: 'avatar' | 'square' | 'banner';
  avatarFallbackText?: string;
}

function resolveUploadEndpoint(
  category: SecureImageUploaderProps['category']
): { endpoint: string; folder?: string } {
  if (category === 'profile') return { endpoint: '/upload/profile' };
  if (category === 'business') return { endpoint: '/upload/business' };
  if (category === 'product') return { endpoint: '/upload/product' };
  if (category === 'category') return { endpoint: '/upload', folder: 'localhub_categories' };
  if (category === 'campaign') return { endpoint: '/upload', folder: 'localhub_campaigns' };
  return { endpoint: '/upload', folder: 'localhub_reviews' };
}

export const SecureImageUploader: React.FC<SecureImageUploaderProps> = ({
  category,
  value,
  onChange,
  label,
  hint,
  businessId,
  allowUrlInput = false,
  urlPlaceholder = 'Enter HTTPS image URL or upload a file',
  disabled = false,
  previewVariant = 'square',
  avatarFallbackText = 'L',
}) => {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [confirmedSaved, setConfirmedSaved] = useState(false);
  const [stagedUrl, setStagedUrl] = useState<string | null>(null);

  const rule = CLIENT_UPLOAD_RULES[category];
  const { endpoint, folder } = resolveUploadEndpoint(category);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setConfirmedSaved(false);

    const validation = await validateClientUploadFile(file, category);
    if (!validation.valid) {
      setError(validation.error);
      return;
    }

    setUploading(true);
    setProgress(10);

    const res = await api.uploadFileMultipart(
      endpoint,
      file,
      {
        ...(businessId ? { businessId } : {}),
        ...(folder ? { folder } : {}),
      },
      pct => setProgress(pct)
    );

    setUploading(false);

    if (res.success && res.data?.url) {
      const nextUrl = String(res.data.url);
      if (stagedUrl && stagedUrl !== nextUrl && res.data?.provider === 'cloudinary') {
        void api.deleteUploadedAsset({ url: stagedUrl });
      }
      setStagedUrl(res.data?.provider === 'cloudinary' ? nextUrl : null);
      setConfirmedSaved(true);
      onChange(nextUrl);
    } else {
      setProgress(0);
      setError(res.message || 'Image upload failed on the server. Existing asset left unchanged.');
    }
  };

  const handleRemove = async () => {
    setError(null);
    setConfirmedSaved(false);
    setProgress(0);
    if (stagedUrl && value === stagedUrl) {
      await api.deleteUploadedAsset({ url: stagedUrl }).catch(() => {});
      setStagedUrl(null);
    }
    onChange('');
  };

  return (
    <div className="space-y-2">
      {label && (
        <label htmlFor={inputId} className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
          {label}
        </label>
      )}

      {previewVariant === 'banner' && value && (
        <div className="relative overflow-hidden rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-900">
          <img
            src={value}
            alt={label || 'Uploaded banner preview'}
            className="w-full h-24 object-cover"
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {previewVariant !== 'banner' && (
          value ? (
            <img
              src={value}
              alt={label || 'Uploaded preview'}
              className={
                previewVariant === 'avatar'
                  ? 'w-14 h-14 rounded-full object-cover border-2 border-amber-500 shrink-0'
                  : 'w-14 h-14 rounded-2xl object-cover border border-neutral-200 dark:border-neutral-700 shrink-0'
              }
            />
          ) : (
            <div
              className={
                previewVariant === 'avatar'
                  ? 'w-14 h-14 rounded-full bg-amber-500 text-neutral-950 flex items-center justify-center font-black text-xl shrink-0'
                  : 'w-14 h-14 rounded-2xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-neutral-400 shrink-0'
              }
            >
              {previewVariant === 'avatar' ? (
                avatarFallbackText.charAt(0).toUpperCase()
              ) : (
                <ImageIcon className="w-6 h-6" />
              )}
            </div>
          )
        )}

        <div className="flex-1 min-w-[200px] space-y-1.5">
          {allowUrlInput && (
            <input
              type="url"
              value={value}
              onChange={e => {
                setConfirmedSaved(false);
                setError(null);
                onChange(e.target.value);
              }}
              placeholder={urlPlaceholder}
              disabled={disabled || uploading}
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <label
              htmlFor={inputId}
              className={`cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 transition-colors ${
                disabled || uploading ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
              ) : (
                <UploadCloud className="w-3.5 h-3.5 text-amber-500" />
              )}
              <span>{uploading ? `Uploading ${progress}%` : value ? 'Replace Image' : 'Upload Image'}</span>
              <input
                ref={inputRef}
                id={inputId}
                type="file"
                accept={rule.acceptAttr}
                onChange={e => void handleFileSelected(e)}
                disabled={disabled || uploading}
                className="sr-only"
              />
            </label>

            {value && !uploading && (
              <button
                type="button"
                onClick={() => void handleRemove()}
                disabled={disabled}
                aria-label={`Remove ${label || 'image'}`}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-neutral-500 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove</span>
              </button>
            )}

            {confirmedSaved && !uploading && !error && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" /> Verified upload
              </span>
            )}
          </div>

          {uploading && (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              className="w-full h-1.5 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden"
            >
              <div
                className="h-full bg-amber-500 transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}

          <p className="text-[11px] text-neutral-500">
            {hint || `PNG, JPG, or WEBP · Max ${rule.maxMbLabel}`}
          </p>

          {error && (
            <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
