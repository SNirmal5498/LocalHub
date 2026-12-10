import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Business, RefreshToken, User } from '../db/db.js';
import {
  authenticateToken,
  AuthRequest,
  getJwtSecret,
  getRefreshTokenSecret,
} from '../middleware/auth.js';
import { getAccessTokenExpiry, getRefreshTokenExpiry } from '../config/env.js';
import { isMerchantRole } from '../middleware/rbac.js';
import { EmailLog } from '../db/db.js';
import {
  buildPasswordResetEmailContent,
  buildRegistrationWelcomeEmailContent,
  dispatchTransactionalEmail,
  getConfiguredFrontendUrl,
  getVerifiedEmailBrandContext,
  hashEmailForLog,
  maskEmailForLog,
  sendEmail,
} from '../services/email.service.js';
import { getEffectivePlatformSettings } from '../services/superAdminPlatformSettings.service.js';
import {
  attachReferralOnRegistration,
  validateReferralCodeForSignup,
} from '../services/referral.service.js';
import { ensureCustomerLoyaltyAccount, LoyaltyError } from '../services/loyalty.service.js';
import {
  buildAddressDuplicateKey,
  enforceSingleDefaultAddress,
  normalizePhoneDigitsCount,
  validateAndNormalizeAddress,
} from '../utils/addressValidation.js';
import {
  reconcileOwnedImageReplacements,
  validateImageAssetInput,
} from '../services/secureUpload.service.js';
import {
  clearAllRateLimitsForTesting,
  createRateLimiter,
  RATE_LIMIT_POLICIES,
} from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  acceptPoliciesBodySchema,
  forgotPasswordBodySchema,
  loginBodySchema,
  refreshBodySchema,
  registerBodySchema,
  resetPasswordBodySchema,
} from '../validation/schemas.js';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
} from '../config/legal.js';

const router = Router();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+]?[0-9\s\-().]{10,15}$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function clearPasswordResetRateLimitsForTesting() {
  void clearAllRateLimitsForTesting();
}

const authRegisterLimiter = createRateLimiter(RATE_LIMIT_POLICIES.authRegister, {
  identityExtractor: req => (typeof req.body?.email === 'string' ? req.body.email : undefined),
});
const authLoginLimiter = createRateLimiter(RATE_LIMIT_POLICIES.authLogin, {
  identityExtractor: req => (typeof req.body?.email === 'string' ? req.body.email : undefined),
});
const authRefreshLimiter = createRateLimiter(RATE_LIMIT_POLICIES.authRefresh);
const authForgotPasswordLimiter = createRateLimiter(RATE_LIMIT_POLICIES.authForgotPassword, {
  identityExtractor: req => (typeof req.body?.email === 'string' ? req.body.email : undefined),
});
const authPasswordResetLimiter = createRateLimiter(RATE_LIMIT_POLICIES.authPasswordReset);

function getResetExpiryMinutes(configuredMinutes?: number): number {
  if (process.env.PASSWORD_RESET_EXPIRES_MINUTES) {
    const envRaw = parseInt(process.env.PASSWORD_RESET_EXPIRES_MINUTES, 10);
    if (!Number.isNaN(envRaw)) return Math.min(120, Math.max(5, envRaw));
  }
  const raw = Number(configuredMinutes ?? 20);
  if (!Number.isFinite(raw)) return 20;
  return Math.min(120, Math.max(5, Math.floor(raw)));
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function sanitizeUser(user: any) {
  const userObj = typeof user?.toObject === 'function' ? user.toObject() : { ...user };
  const { password: _, __v: __, ...userWithoutPassword } = userObj;
  return userWithoutPassword;
}

async function buildAuthUserPayload(user: any) {
  const safeUser = sanitizeUser(user);

  const owned = await Business.find({
    owner: String(safeUser._id),
    isDeleted: { $ne: true },
  }).sort({ createdAt: 1 });

  if (!isMerchantRole(safeUser.role) && owned.length === 0) {
    return safeUser;
  }

  const activeCount = owned.filter((b: any) => b.status === 'active').length;
  const pendingCount = owned.filter((b: any) => b.status === 'pending').length;
  const underReviewCount = owned.filter((b: any) => b.status === 'under_review').length;
  const changesRequestedCount = owned.filter((b: any) => b.status === 'changes_requested').length;
  const draftCount = owned.filter((b: any) => b.status === 'draft').length;
  const suspendedCount = owned.filter((b: any) => b.status === 'suspended').length;
  const rejectedCount = owned.filter((b: any) => b.status === 'rejected').length;

  const primary =
    owned.find((b: any) => b.status === 'active') ||
    owned.find((b: any) => b.status === 'changes_requested') ||
    owned.find((b: any) => b.status === 'under_review') ||
    owned.find((b: any) => b.status === 'pending') ||
    owned.find((b: any) => b.status === 'draft') ||
    owned[0] ||
    null;

  const primaryStatus = !primary
    ? 'none'
    : activeCount > 0
      ? 'active'
      : changesRequestedCount > 0
        ? 'changes_requested'
        : underReviewCount > 0
          ? 'under_review'
          : pendingCount > 0
            ? 'pending'
            : draftCount > 0
              ? 'draft'
              : suspendedCount > 0
                ? 'suspended'
                : 'rejected';

  return {
    ...safeUser,
    ownedBusinessesSummary: {
      count: owned.length,
      activeCount,
      pendingCount,
      underReviewCount,
      changesRequestedCount,
      draftCount,
      suspendedCount,
      rejectedCount,
      primaryBusinessId: primary ? String(primary._id) : null,
      primaryStatus,
      businesses: owned.map((b: any) => ({
        _id: String(b._id),
        name: b.name,
        slug: b.slug,
        status: b.status,
        statusReason: b.statusReason || '',
      })),
    },
  };
}

function validatePasswordStrength(
  password: unknown,
  policy?: { minPasswordLength?: number; requireUppercaseInPassword?: boolean }
): string | null {
  if (typeof password !== 'string' || !password) {
    return 'Password is required.';
  }
  const minLength = Math.max(
    MIN_PASSWORD_LENGTH,
    Math.min(64, Math.floor(Number(policy?.minPasswordLength || MIN_PASSWORD_LENGTH)))
  );
  if (password.length < minLength) {
    return `Password must be at least ${minLength} characters long.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters.`;
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9!@#$%^&*(),.?":{}|<>_\-\\[\]/~`+=;']/.test(password)) {
    return 'Password must include at least one letter and one number or special character.';
  }
  if (policy?.requireUppercaseInPassword && !/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter.';
  }
  return null;
}

function signAccessToken(userId: string, tokenVersion = 0): string {
  // Minimal payload (identifier, token type & version); roles and status are loaded fresh from DB
  return jwt.sign(
    { id: String(userId), type: 'access', tokenVersion: Number(tokenVersion || 0) },
    getJwtSecret(),
    { algorithm: 'HS256', expiresIn: getAccessTokenExpiry() as jwt.SignOptions['expiresIn'] }
  );
}

async function issueTokenPair(userId: string, tokenVersion = 0, existingFamilyId?: string) {
  const familyId = existingFamilyId || crypto.randomUUID();
  const jti = crypto.randomUUID();
  const accessToken = signAccessToken(userId, tokenVersion);
  const refreshToken = jwt.sign(
    { id: String(userId), jti, familyId, type: 'refresh' },
    getRefreshTokenSecret(),
    { algorithm: 'HS256', expiresIn: getRefreshTokenExpiry() as jwt.SignOptions['expiresIn'] }
  );

  const tokenHash = hashToken(refreshToken);
  const decoded = jwt.decode(refreshToken) as { exp?: number } | null;
  const expiresAt = decoded?.exp ? new Date(decoded.exp * 1000) : new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

  await RefreshToken.create({
    user: String(userId),
    familyId,
    tokenHash,
    expiresAt,
  });

  return { accessToken, refreshToken, tokenHash, familyId };
}

async function revokeTokenFamily(familyId: string, reason: string) {
  await RefreshToken.updateMany(
    { familyId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } }
  );
}

// Register
router.post('/register', authRegisterLimiter, validateRequest({ body: registerBodySchema }), async (req: Request, res: Response) => {
  try {
    const effectiveSettings = await getEffectivePlatformSettings();
    if (!effectiveSettings.allowNewRegistrations) {
      return res.status(403).json({
        success: false,
        code: 'REGISTRATIONS_DISABLED',
        message: 'New account registrations are currently paused by the platform administrator.',
      });
    }

    const {
      name,
      email,
      phone,
      password,
      role,
      profileImage,
      referralCode,
      acceptedPolicies,
      acceptedTermsVersion,
      acceptedPrivacyVersion,
    } = req.body || {};

    if (acceptedPolicies === false) {
      return res.status(400).json({
        success: false,
        code: 'POLICIES_NOT_ACCEPTED',
        message: 'You must accept the Terms & Conditions and Privacy Policy to create an account.',
      });
    }

    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid full name (2 to 100 characters).',
      });
    }

    if (typeof email !== 'string' || !email.trim() || email.trim().length > 254 || !EMAIL_REGEX.test(email.trim())) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    const passwordError = validatePasswordStrength(password, effectiveSettings.securityConfig);
    if (passwordError) {
      return res.status(400).json({ success: false, message: passwordError });
    }

    // Strictly allow only public registration roles; reject admin/owner escalation attempts
    let assignedRole: 'customer' | 'business_owner' = 'customer';
    if (role !== undefined && role !== null && role !== '') {
      if (role !== 'customer' && role !== 'business_owner') {
        return res.status(403).json({
          success: false,
          message: 'Public registration only supports customer or business_owner roles.',
        });
      }
      assignedRole = role;
    }

    if (assignedRole === 'customer' && !effectiveSettings.marketplaceConfig.allowCustomerRegistrations) {
      return res.status(403).json({
        success: false,
        code: 'CUSTOMER_REGISTRATIONS_DISABLED',
        message: 'Customer account registrations are currently paused by the platform administrator.',
      });
    }
    if (assignedRole === 'business_owner' && !effectiveSettings.marketplaceConfig.allowMerchantRegistrations) {
      return res.status(403).json({
        success: false,
        code: 'MERCHANT_REGISTRATIONS_DISABLED',
        message: 'Merchant account registrations are currently paused by the platform administrator.',
      });
    }

    if (phone !== undefined && phone !== null && typeof phone !== 'string') {
      return res.status(400).json({ success: false, message: 'Invalid phone number format.' });
    }

    const cleanPhone = typeof phone === 'string' ? phone.trim() : '';
    if (assignedRole === 'business_owner' && (!cleanPhone || !PHONE_REGEX.test(cleanPhone))) {
      return res.status(400).json({
        success: false,
        message: 'A valid 10-digit contact phone number is required for business owners.',
      });
    } else if (cleanPhone && !PHONE_REGEX.test(cleanPhone)) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid phone number (e.g. +91 98765 43210).',
      });
    }

    let sanitizedRegisterProfileImage = '';
    if (profileImage !== undefined) {
      if (typeof profileImage !== 'string') {
        return res.status(400).json({ success: false, message: 'Invalid profile image format.' });
      }
      if (profileImage.trim()) {
        const imgCheck = validateImageAssetInput(profileImage, { category: 'profile' });
        if (!imgCheck.valid) {
          return res.status(400).json({ success: false, message: imgCheck.message });
        }
        sanitizedRegisterProfileImage = imgCheck.url;
      }
    }

    const cleanEmail = email.toLowerCase().trim();
    const existingUser = await User.findOne({ email: cleanEmail });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists. Please sign in instead.',
      });
    }

    const rawRefCode =
      typeof referralCode === 'string' ? referralCode.trim().toUpperCase() : '';
    if (rawRefCode) {
      if (assignedRole !== 'customer') {
        return res.status(400).json({
          success: false,
          code: 'REFERRAL_CUSTOMER_ONLY',
          message: 'Referral codes can only be used when registering a customer account.',
        });
      }
      try {
        await validateReferralCodeForSignup({
          code: rawRefCode,
          requesterEmail: cleanEmail,
          requesterPhone: cleanPhone,
          ipKey: req.ip || cleanEmail,
        });
      } catch (refErr: any) {
        if (refErr instanceof LoyaltyError) {
          return res.status(refErr.statusCode).json({
            success: false,
            code: refErr.code,
            message: refErr.message,
          });
        }
        return res.status(400).json({
          success: false,
          message: refErr?.message || 'Invalid referral code.',
        });
      }
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const legalConsent =
      acceptedPolicies === true
        ? {
            termsAccepted: true,
            termsVersion:
              typeof acceptedTermsVersion === 'string' && acceptedTermsVersion.trim()
                ? acceptedTermsVersion.trim().slice(0, 64)
                : CURRENT_TERMS_VERSION,
            privacyAccepted: true,
            privacyVersion:
              typeof acceptedPrivacyVersion === 'string' && acceptedPrivacyVersion.trim()
                ? acceptedPrivacyVersion.trim().slice(0, 64)
                : CURRENT_PRIVACY_VERSION,
            acceptedAt: new Date(),
          }
        : undefined;

    const user = await User.create({
      name: name.trim(),
      email: cleanEmail,
      phone: cleanPhone,
      password: hashedPassword,
      role: assignedRole,
      status: 'active',
      lastLoginAt: new Date(),
      profileImage: sanitizedRegisterProfileImage,
      favorites: [],
      ...(legalConsent ? { legalConsent } : {}),
    });

    const now = new Date();
    await User.updateOne({ _id: String(user._id) }, { $set: { lastLoginAt: now } }).catch(() => { });

    if (assignedRole === 'customer') {
      try {
        if (rawRefCode) {
          await attachReferralOnRegistration({
            newUserId: String(user._id),
            newUserEmail: cleanEmail,
            newUserPhone: cleanPhone,
            newUserRole: assignedRole,
            rawReferralCode: rawRefCode,
            signupIp: req.ip || '',
          });
        } else {
          await ensureCustomerLoyaltyAccount(String(user._id));
        }
      } catch (refAttachErr) {
        console.warn('[Referral Attach Warning]:', refAttachErr);
      }
    }

    try {
      await dispatchTransactionalEmail({
        eventKey: `email:registration:${String(user._id)}`,
        eventType: 'registration',
        recipientRole: assignedRole === 'business_owner' ? 'merchant' : 'customer',
        recipientUserId: String(user._id),
        recipientNameFallback: user.name,
        buildContent: ({ recipientName, brand }) =>
          buildRegistrationWelcomeEmailContent({
            brand,
            recipientName,
            role: assignedRole,
          }),
      });
    } catch {
      // Non-blocking welcome email failure must never roll back registration
    }

    const { accessToken, refreshToken } = await issueTokenPair(
      String(user._id),
      Number(user.tokenVersion || 0)
    );

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      data: {
        token: accessToken,
        refreshToken,
        user: await buildAuthUserPayload(user),
      },
    });
  } catch (error: any) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email address already exists. Please sign in instead.',
      });
    }
    console.error('Registration error:', error?.name || 'Error');
    return res.status(500).json({
      success: false,
      message: 'Unable to complete registration. Please try again later.',
    });
  }
});

// Login
router.post('/login', authLoginLimiter, validateRequest({ body: loginBodySchema }), async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body || {};

    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() ||
      !password ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      return res.status(400).json({ success: false, message: 'Valid email and password are required.' });
    }

    const cleanEmail = email.toLowerCase().trim();
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    const user = await User.findOne({ email: cleanEmail }).select('+password');
    if (!user || !user.password) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const accountStatus = user.status || 'active';
    if (accountStatus !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Your account has been suspended or disabled. Please contact support.',
      });
    }

    const now = new Date();
    await User.updateOne({ _id: String(user._id) }, { $set: { lastLoginAt: now } }).catch(() => { });

    const { accessToken, refreshToken } = await issueTokenPair(
      String(user._id),
      Number(user.tokenVersion || 0)
    );

    return res.json({
      success: true,
      message: 'Signed in successfully.',
      data: {
        token: accessToken,
        refreshToken,
        user: await buildAuthUserPayload(user),
      },
    });
  } catch (error: any) {
    console.error('Login error:', error?.name || 'Error');
    return res.status(500).json({ success: false, message: 'Server error during sign in.' });
  }
});

// Refresh Access Token (with rotation & reuse detection)
router.post('/refresh', authRefreshLimiter, validateRequest({ body: refreshBodySchema }), async (req: Request, res: Response) => {
  try {
    const rawRefresh = req.body?.refreshToken;
    if (typeof rawRefresh !== 'string' || !rawRefresh.trim()) {
      return res.status(400).json({ success: false, message: 'Refresh token is required.' });
    }

    const refreshToken = rawRefresh.trim();

    let decoded: { id?: string; familyId?: string; type?: string; exp?: number };
    try {
      decoded = jwt.verify(refreshToken, getRefreshTokenSecret(), {
        algorithms: ['HS256'],
      }) as { id?: string; familyId?: string; type?: string; exp?: number };
    } catch (err: any) {
      if (err?.name === 'TokenExpiredError') {
        const expHash = hashToken(refreshToken);
        await RefreshToken.updateOne(
          { tokenHash: expHash, revokedAt: null },
          { $set: { revokedAt: new Date(), revokedReason: 'Expired' } }
        );
        return res.status(401).json({ success: false, message: 'Refresh token expired. Please sign in again.' });
      }
      return res.status(401).json({ success: false, message: 'Invalid refresh token.' });
    }

    if (
      !decoded ||
      decoded.type !== 'refresh' ||
      typeof decoded.id !== 'string' ||
      typeof decoded.familyId !== 'string' ||
      typeof decoded.exp !== 'number'
    ) {
      return res.status(401).json({ success: false, message: 'Invalid refresh token claims.' });
    }

    const tokenHash = hashToken(refreshToken);
    const record = await RefreshToken.findOne({ tokenHash });
    if (!record) {
      return res.status(401).json({ success: false, message: 'Refresh session not found or revoked.' });
    }

    // Reuse detection: if a previously rotated or revoked token is presented again, revoke the whole family
    if (record.revokedAt !== null && record.revokedAt !== undefined) {
      await revokeTokenFamily(record.familyId, 'Refresh token reuse detected');
      return res.status(401).json({
        success: false,
        message: 'Refresh token reuse detected. Session revoked. Please sign in again.',
      });
    }

    if (record.expiresAt <= new Date()) {
      await revokeTokenFamily(record.familyId, 'Refresh token expired');
      return res.status(401).json({ success: false, message: 'Refresh token expired. Please sign in again.' });
    }

    const user = await User.findById(record.user);
    if (!user) {
      await revokeTokenFamily(record.familyId, 'User account not found');
      return res.status(401).json({ success: false, message: 'User session invalid. Please sign in again.' });
    }

    if ((user.status || 'active') !== 'active') {
      await revokeTokenFamily(record.familyId, 'User account suspended or disabled');
      return res.status(403).json({
        success: false,
        message: 'Your account has been suspended or disabled. Please contact support.',
      });
    }

    // Issue replacement token pair and atomically rotate current record
    const newAccessToken = signAccessToken(String(user._id), Number(user.tokenVersion || 0));
    const newRefreshToken = jwt.sign(
      { id: String(user._id), jti: crypto.randomUUID(), familyId: record.familyId, type: 'refresh' },
      getRefreshTokenSecret(),
      { algorithm: 'HS256', expiresIn: getRefreshTokenExpiry() as jwt.SignOptions['expiresIn'] }
    );
    const newHash = hashToken(newRefreshToken);
    const newDecoded = jwt.decode(newRefreshToken) as { exp?: number } | null;
    const newExpiresAt = newDecoded?.exp
      ? new Date(newDecoded.exp * 1000)
      : new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

    const rotated = await RefreshToken.findOneAndUpdate(
      { _id: record._id, revokedAt: null },
      { $set: { revokedAt: new Date(), replacedByHash: newHash, revokedReason: 'Rotated' } },
      { returnDocument: 'after' }
    );

    if (!rotated) {
      // Concurrent refresh attempt raced on the same token -> revoke entire family
      await revokeTokenFamily(record.familyId, 'Concurrent refresh token reuse detected');
      return res.status(401).json({
        success: false,
        message: 'Refresh token reuse detected. Session revoked. Please sign in again.',
      });
    }

    await RefreshToken.create({
      user: String(user._id),
      familyId: record.familyId,
      tokenHash: newHash,
      expiresAt: newExpiresAt,
    });

    return res.json({
      success: true,
      data: {
        token: newAccessToken,
        refreshToken: newRefreshToken,
        user: await buildAuthUserPayload(user),
      },
    });
  } catch (error: any) {
    console.error('Refresh token error:', error?.name || 'Error');
    return res.status(500).json({ success: false, message: 'Unable to refresh authentication session.' });
  }
});

// Logout (revokes current refresh session family)
router.post('/logout', async (req: Request, res: Response) => {
  try {
    const rawRefresh = req.body?.refreshToken;
    if (typeof rawRefresh === 'string' && rawRefresh.trim()) {
      const tokenHash = hashToken(rawRefresh.trim());
      const record = await RefreshToken.findOne({ tokenHash });
      if (record) {
        await revokeTokenFamily(record.familyId, 'User logout');
      }
    }

    return res.json({
      success: true,
      message: 'Signed out successfully.',
    });
  } catch {
    return res.status(500).json({ success: false, message: 'Unable to complete sign out.' });
  }
});

// Logout from all sessions for the authenticated user
router.post('/logout-all', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    await Promise.all([
      RefreshToken.updateMany(
        { user: String(req.user!._id), revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: 'User logged out all sessions' } }
      ),
      User.findByIdAndUpdate(String(req.user!._id), { $inc: { tokenVersion: 1 } }),
    ]);
    return res.json({
      success: true,
      message: 'Signed out of all active sessions.',
    });
  } catch {
    return res.status(500).json({ success: false, message: 'Unable to revoke sessions.' });
  }
});

// Forgot Password (constant generic response prevents account enumeration)
router.post('/forgot-password', authForgotPasswordLimiter, validateRequest({ body: forgotPasswordBodySchema }), async (req: Request, res: Response) => {
  try {
    const rawEmail = req.body?.email;
    if (typeof rawEmail !== 'string' || !rawEmail.trim() || rawEmail.trim().length > 254 || !EMAIL_REGEX.test(rawEmail.trim())) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.',
      });
    }

    const cleanEmail = rawEmail.toLowerCase().trim();

    const genericSuccess = {
      success: true,
      message: 'If an account with that email address exists, password reset instructions have been sent.',
    };

    const user = await User.findOne({ email: cleanEmail });
    if (!user || (user.status || 'active') !== 'active') {
      return res.json(genericSuccess);
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const effectiveSettings = await getEffectivePlatformSettings();
    const expiresMinutes = getResetExpiryMinutes(
      effectiveSettings.securityConfig.passwordResetExpiryMinutes
    );
    const expiresAt = new Date(Date.now() + expiresMinutes * 60 * 1000);

    await User.findByIdAndUpdate(String(user._id), {
      $set: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: expiresAt,
      },
    });

    const resetUrl = `${getConfiguredFrontendUrl()}/reset-password?token=${encodeURIComponent(rawToken)}`;
    const resetBrand = await getVerifiedEmailBrandContext();
    const emailContent = buildPasswordResetEmailContent({
      recipientName: user.name,
      resetUrl,
      expiresMinutes,
      brand: resetBrand,
    });

    try {
      const delivery = await sendEmail({
        to: user.email,
        ...emailContent,
      });
      await EmailLog.create({
        eventType: 'password_reset',
        recipientRole:
          user.role === 'superadmin'
            ? 'superadmin'
            : user.role === 'owner' || user.role === 'business_owner'
              ? 'merchant'
              : 'customer',
        recipientEmailMasked: maskEmailForLog(user.email),
        recipientHash: hashEmailForLog(user.email),
        subject: emailContent.subject,
        provider: delivery.provider || 'none',
        status: delivery.sent
          ? 'sent'
          : delivery.configured
            ? 'failed'
            : 'unconfigured_preview',
        attempts: 1,
        error: delivery.sent ? '' : delivery.error || '',
        sentAt: delivery.sent ? new Date() : null,
      }).catch(() => { });
      if (!delivery.sent && delivery.configured) {
        console.warn('[Auth] Password reset email delivery failed:', delivery.error || 'Unknown error');
      }
    } catch (deliveryErr: any) {
      console.warn('[Auth] Password reset email delivery error:', deliveryErr?.message || 'Unknown error');
    }

    return res.json(genericSuccess);
  } catch {
    return res.status(500).json({
      success: false,
      message: 'Unable to process password reset request. Please try again later.',
    });
  }
});

// Reset Password (atomic single-use verification + full session invalidation)
router.post('/reset-password', authPasswordResetLimiter, validateRequest({ body: resetPasswordBodySchema }), async (req: Request, res: Response) => {
  try {
    const { token, password, confirmPassword } = req.body || {};

    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/i.test(token.trim())) {
      return res.status(400).json({
        success: false,
        message: 'Invalid, expired, or already used password reset token.',
      });
    }

    if (confirmPassword !== undefined && confirmPassword !== password) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match.',
      });
    }

    const effectiveResetSettings = await getEffectivePlatformSettings();
    const passwordError = validatePasswordStrength(password, effectiveResetSettings.securityConfig);
    if (passwordError) {
      return res.status(400).json({
        success: false,
        message: passwordError,
      });
    }

    const tokenHash = hashToken(token.trim());
    const hashedPassword = await bcrypt.hash(password, 10);

    const updatedUser = await User.findOneAndUpdate(
      {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { $gt: new Date() },
        status: 'active',
      },
      {
        $set: {
          password: hashedPassword,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
          passwordChangedAt: new Date(),
        },
        $inc: { tokenVersion: 1 },
      },
      { returnDocument: 'after' }
    );

    if (!updatedUser) {
      return res.status(400).json({
        success: false,
        message: 'Invalid, expired, or already used password reset token.',
      });
    }

    await RefreshToken.updateMany(
      { user: String(updatedUser._id), revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'Password reset' } }
    );

    return res.json({
      success: true,
      message: 'Your password has been reset successfully. Please sign in with your new password.',
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: 'Unable to reset password. Please try again later.',
    });
  }
});

// Get Current User Profile
router.get('/me', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const user = await User.findById(req.user!._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    return res.json({
      success: true,
      data: await buildAuthUserPayload(user),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Explicit Policy Consent Confirmation for Logged-In Users
router.post(
  '/accept-policies',
  authenticateToken,
  validateRequest({ body: acceptPoliciesBodySchema }),
  async (req: AuthRequest, res: Response) => {
    try {
      const { acceptedTerms, acceptedPrivacy, termsVersion, privacyVersion } = req.body || {};
      if (acceptedTerms !== true || acceptedPrivacy !== true) {
        return res.status(400).json({
          success: false,
          code: 'POLICIES_NOT_ACCEPTED',
          message: 'Both Terms & Conditions and Privacy Policy must be explicitly accepted.',
        });
      }

      const updatedUser = await User.findByIdAndUpdate(
        req.user!._id,
        {
          $set: {
            legalConsent: {
              termsAccepted: true,
              termsVersion:
                typeof termsVersion === 'string' && termsVersion.trim()
                  ? termsVersion.trim().slice(0, 64)
                  : CURRENT_TERMS_VERSION,
              privacyAccepted: true,
              privacyVersion:
                typeof privacyVersion === 'string' && privacyVersion.trim()
                  ? privacyVersion.trim().slice(0, 64)
                  : CURRENT_PRIVACY_VERSION,
              acceptedAt: new Date(),
            },
          },
        },
        { returnDocument: 'after' }
      );

      if (!updatedUser) {
        return res.status(404).json({ success: false, message: 'User not found.' });
      }

      return res.json({
        success: true,
        message: 'Policy consent preferences recorded.',
        data: await buildAuthUserPayload(updatedUser),
      });
    } catch (error: any) {
      return res.status(500).json({
        success: false,
        message: error?.message || 'Unable to record policy consent.',
      });
    }
  }
);

// Alias: Get Profile
router.get('/profile', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const user = await User.findById(req.user!._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    return res.json({
      success: true,
      data: await buildAuthUserPayload(user),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update Profile
router.put('/profile', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    const protectedFields = [
      '_id',
      'id',
      'user',
      'userId',
      'owner',
      'role',
      'status',
      'email',
      'password',
      'favorites',
      'wishlist',
      'tokenVersion',
      'passwordResetTokenHash',
      'passwordResetExpiresAt',
      'passwordChangedAt',
    ];
    for (const field of protectedFields) {
      if (body[field] !== undefined) {
        return res.status(403).json({
          success: false,
          message: `Protected field "${field}" cannot be modified through profile update.`,
        });
      }
    }

    const updates: Record<string, any> = {};

    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 100) {
        return res.status(400).json({
          success: false,
          message: 'Name must be between 2 and 100 characters.',
        });
      }
      updates.name = body.name.trim();
    }

    if (body.phone !== undefined) {
      if (typeof body.phone !== 'string') {
        return res.status(400).json({ success: false, message: 'Invalid phone number.' });
      }
      const cleanPhone = body.phone.trim();
      const digits = normalizePhoneDigitsCount(cleanPhone);
      if (cleanPhone && (!PHONE_REGEX.test(cleanPhone) || digits < 10 || digits > 15)) {
        return res.status(400).json({
          success: false,
          message: 'Please enter a valid phone number (10-15 digits).',
        });
      }
      updates.phone = cleanPhone;
    }

    let previousProfileImage = '';
    if (body.profileImage !== undefined) {
      if (typeof body.profileImage !== 'string') {
        return res.status(400).json({ success: false, message: 'Invalid profile image.' });
      }
      const trimmedProfile = body.profileImage.trim();
      if (!trimmedProfile) {
        updates.profileImage = '';
      } else {
        const imgCheck = validateImageAssetInput(trimmedProfile, { category: 'profile' });
        if (!imgCheck.valid) {
          return res.status(400).json({ success: false, message: imgCheck.message });
        }
        updates.profileImage = imgCheck.url;
      }
      const existingProfileUser = await User.findById(req.user!._id).select('profileImage').lean();
      previousProfileImage = String(existingProfileUser?.profileImage || '');
    }

    if (body.addresses !== undefined) {
      if (!Array.isArray(body.addresses) || body.addresses.length > 10) {
        return res.status(400).json({ success: false, message: 'Addresses must be an array of at most 10 saved entries.' });
      }
      const sanitizedAddresses = [];
      for (const entry of body.addresses) {
        const result = validateAndNormalizeAddress(entry);
        if (!result.valid) {
          return res.status(400).json({
            success: false,
            message: result.message,
          });
        }
        sanitizedAddresses.push({
          ...result.address,
          _id: result.address._id || crypto.randomUUID(),
        });
      }
      updates.addresses = enforceSingleDefaultAddress(sanitizedAddresses);
    }

    const updated = await User.findByIdAndUpdate(
      req.user!._id,
      {
        $set: updates,
        ...(updates.addresses !== undefined ? { $inc: { __v: 1 } } : {}),
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    if (updates.profileImage !== undefined) {
      await reconcileOwnedImageReplacements({
        previousUrls: [previousProfileImage],
        nextUrls: [updated.profileImage],
        ownerId: String(req.user!._id),
        isAdmin: false,
        entityType: 'user_profile',
        entityId: String(req.user!._id),
      });
    }

    return res.json({
      success: true,
      message: 'Profile updated successfully.',
      data: await buildAuthUserPayload(updated),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// -------------------------------------------------------------
// Saved Delivery Address Endpoints (strictly scoped to req.user!._id)
// -------------------------------------------------------------
class AddressRouteError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function hasSpoofedAddressOwnership(body: any): boolean {
  if (!body || typeof body !== 'object') return false;
  return (
    body.user !== undefined ||
    body.userId !== undefined ||
    body.customer !== undefined ||
    body.customerId !== undefined ||
    body.owner !== undefined ||
    body.ownerId !== undefined
  );
}

function parseValidAddressIdParam(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (!trimmed || trimmed.length > 100) return null;
  return trimmed;
}

async function mutateUserAddressesAtomically(
  userId: string,
  mutator: (currentAddresses: any[]) => any[]
) {
  const maxAttempts = 8;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const user = await User.findById(userId);
    if (!user) {
      throw new AddressRouteError(404, 'User not found.');
    }

    const existingList = Array.isArray(user.addresses)
      ? user.addresses.map((a: any) => (typeof a.toObject === 'function' ? a.toObject() : { ...a }))
      : [];

    const nextList = enforceSingleDefaultAddress(mutator(existingList));
    const versionFilter =
      typeof (user as any).__v === 'number'
        ? { _id: userId, __v: (user as any).__v }
        : { _id: userId, $or: [{ __v: { $exists: false } }, { __v: null }] };

    const updatedUser = await User.findOneAndUpdate(
      versionFilter,
      { $set: { addresses: nextList }, $inc: { __v: 1 } },
      { returnDocument: 'after' }
    );

    if (updatedUser) {
      return updatedUser;
    }
  }
  throw new AddressRouteError(409, 'Delivery addresses were updated concurrently. Please retry.');
}

function handleAddressRouteError(res: Response, error: any) {
  if (error instanceof AddressRouteError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }
  return res.status(500).json({ success: false, message: error?.message || 'Address update failed.' });
}

router.get('/addresses', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const user = await User.findById(req.user!._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    return res.json({
      success: true,
      data: user.addresses || [],
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

router.post('/addresses', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const body = req.body || {};
    if (hasSpoofedAddressOwnership(body)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Address ownership cannot be specified or overridden by client.',
      });
    }

    const addressId = crypto.randomUUID();
    const validation = validateAndNormalizeAddress(body, { preserveId: addressId });
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        message: validation.message,
      });
    }

    const newAddress = validation.address;
    const newSignature = buildAddressDuplicateKey(newAddress);

    const updatedUser = await mutateUserAddressesAtomically(String(req.user!._id), currentAddresses => {
      if (currentAddresses.length >= 10) {
        throw new AddressRouteError(400, 'You can save at most 10 delivery addresses.');
      }
      if (currentAddresses.some(a => buildAddressDuplicateKey(a) === newSignature)) {
        throw new AddressRouteError(409, 'This delivery address is already saved in your account.');
      }

      if (currentAddresses.length === 0) {
        return [{ ...newAddress, isDefault: true }];
      }
      if (newAddress.isDefault) {
        return [
          ...currentAddresses.map(a => ({ ...a, isDefault: false })),
          { ...newAddress, isDefault: true },
        ];
      }
      return [...currentAddresses, newAddress];
    });

    const savedAddress =
      (updatedUser.addresses || []).find((a: any) => String(a._id) === addressId) || newAddress;

    return res.status(201).json({
      success: true,
      message: 'Address added successfully.',
      data: savedAddress,
      addresses: updatedUser.addresses || [],
    });
  } catch (error: any) {
    return handleAddressRouteError(res, error);
  }
});

router.put('/addresses/:addressId', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const targetId = parseValidAddressIdParam(req.params.addressId);
    if (!targetId) {
      return res.status(400).json({ success: false, message: 'Valid addressId is required.' });
    }

    const body = req.body || {};
    if (hasSpoofedAddressOwnership(body)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Address ownership cannot be specified or overridden by client.',
      });
    }

    const updatedUser = await mutateUserAddressesAtomically(String(req.user!._id), existingList => {
      const idx = existingList.findIndex((a: any) => String(a._id) === targetId);
      if (idx === -1) {
        throw new AddressRouteError(404, 'Address not found.');
      }

      const validation = validateAndNormalizeAddress(body, {
        preserveId: String(existingList[idx]._id),
        defaultIsDefault: Boolean(existingList[idx].isDefault),
      });
      if (!validation.valid) {
        throw new AddressRouteError(400, validation.message);
      }

      const updatedAddr = validation.address;
      const updatedSignature = buildAddressDuplicateKey(updatedAddr);
      if (
        existingList.some(
          (a: any, i: number) => i !== idx && buildAddressDuplicateKey(a) === updatedSignature
        )
      ) {
        throw new AddressRouteError(
          409,
          'Another saved address with identical details already exists in your account.'
        );
      }

      return existingList.map((addr: any, i: number) => {
        if (i === idx) return updatedAddr;
        return updatedAddr.isDefault ? { ...addr, isDefault: false } : addr;
      });
    });

    const finalAddr = (updatedUser.addresses || []).find((a: any) => String(a._id) === targetId);

    return res.json({
      success: true,
      message: 'Address updated successfully.',
      data: finalAddr,
      addresses: updatedUser.addresses || [],
    });
  } catch (error: any) {
    return handleAddressRouteError(res, error);
  }
});

router.patch('/addresses/:addressId/default', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const targetId = parseValidAddressIdParam(req.params.addressId);
    if (!targetId) {
      return res.status(400).json({ success: false, message: 'Valid addressId is required.' });
    }

    if (hasSpoofedAddressOwnership(req.body)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Address ownership cannot be specified or overridden by client.',
      });
    }

    const updatedUser = await mutateUserAddressesAtomically(String(req.user!._id), existingList => {
      const targetExists = existingList.some((a: any) => String(a._id) === targetId);
      if (!targetExists) {
        throw new AddressRouteError(404, 'Address not found.');
      }
      return existingList.map((a: any) => ({
        ...a,
        isDefault: String(a._id) === targetId,
      }));
    });

    return res.json({
      success: true,
      message: 'Default delivery address updated.',
      addresses: updatedUser.addresses || [],
    });
  } catch (error: any) {
    return handleAddressRouteError(res, error);
  }
});

router.delete('/addresses/:addressId', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const targetId = parseValidAddressIdParam(req.params.addressId);
    if (!targetId) {
      return res.status(400).json({ success: false, message: 'Valid addressId is required.' });
    }

    const updatedUser = await mutateUserAddressesAtomically(String(req.user!._id), existingList => {
      const targetExists = existingList.some((a: any) => String(a._id) === targetId);
      if (!targetExists) {
        throw new AddressRouteError(404, 'Address not found.');
      }
      return existingList.filter((a: any) => String(a._id) !== targetId);
    });

    return res.json({
      success: true,
      message: 'Address removed successfully.',
      addresses: updatedUser.addresses || [],
    });
  } catch (error: any) {
    return handleAddressRouteError(res, error);
  }
});

export default router;
