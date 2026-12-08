import { Router, Response } from 'express';
import { BusinessMessage, Business, Notification } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  businessInquiryBodySchema,
  contactSupportBodySchema,
} from '../validation/schemas.js';

const router = Router();
const inquiryRateLimiter = createRateLimiter(RATE_LIMIT_POLICIES.supportAndReturnsCreate);

// 1. Submit general platform support inquiry (Contact Page)
router.post('/support', inquiryRateLimiter, validateRequest({ body: contactSupportBodySchema }), async (req, res) => {
  try {
    const { name, email, subject, message, phone } = req.body;

    // Validate name
    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      return res.status(400).json({ success: false, message: 'Please provide your full name (at least 2 characters).' });
    }

    // Validate email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || typeof email !== 'string' || !emailRegex.test(email.trim())) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    // Validate subject
    if (!subject || typeof subject !== 'string' || subject.trim().length < 3) {
      return res.status(400).json({ success: false, message: 'Please provide an inquiry subject (at least 3 characters).' });
    }

    // Validate message
    if (!message || typeof message !== 'string' || message.trim().length < 10) {
      return res.status(400).json({ success: false, message: 'Please enter a message of at least 10 characters.' });
    }

    if (message.length > 3000) {
      return res.status(400).json({ success: false, message: 'Message exceeds maximum length of 3000 characters.' });
    }

    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();
    const cleanPhone = typeof phone === 'string' ? phone.trim() : '';

    const newMsg = await BusinessMessage.create({
      business: 'platform',
      name: cleanName,
      email: cleanEmail,
      phone: cleanPhone,
      subject: cleanSubject,
      message: cleanMessage,
      type: 'platform_support',
      isRead: false,
    });

    // Notify platform admins
    try {
      const { User } = await import('../db/db.js');
      const admins = await User.find({ role: 'admin' });
      for (const admin of admins) {
        await Notification.create({
          user: admin._id,
          title: `Platform Inquiry: ${cleanSubject.substring(0, 35)}`,
          message: `${cleanName} (${cleanEmail}): ${cleanMessage.substring(0, 95)}`,
          type: 'message',
          relatedId: newMsg._id,
          isRead: false,
        });
      }
    } catch (notifErr) {
      console.warn('[Notification Error] Could not create admin notification for inquiry:', notifErr);
    }

    return res.status(201).json({
      success: true,
      message: 'Thank you! Your message has been received. Our support team will follow up with you shortly.',
      data: newMsg,
    });
  } catch (error: any) {
    console.error('Support message error:', error?.name || 'Error');
    return res.status(500).json({ success: false, message: 'Unable to process your inquiry. Please try again later.' });
  }
});

// 2. Submit contact form to business (Storefront inquiry or platform fallback)
router.post('/', inquiryRateLimiter, async (req, res) => {
  try {
    const { businessId, name, email, phone, message, subject } = req.body;

    // If no businessId provided but subject is present, route to platform support handler
    if (!businessId && subject) {
      const parsedContact = contactSupportBodySchema.parse(
        { name, email, subject, message, ...(phone !== undefined ? { phone } : {}) },
        'body'
      );
      if (!parsedContact.ok) {
        return res.status(400).json({
          success: false,
          code: parsedContact.issues[0]?.code || 'VALIDATION_ERROR',
          message: parsedContact.issues[0]?.message || 'Invalid inquiry input.',
          errors: parsedContact.issues,
        });
      }

      const newMsg = await BusinessMessage.create({
        business: 'platform',
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone?.trim() || '',
        subject: subject.trim(),
        message: message.trim(),
        type: 'platform_support',
        isRead: false,
      });

      return res.status(201).json({
        success: true,
        message: 'Thank you! Your message has been received. Our team will follow up shortly.',
        data: newMsg,
      });
    }

    const parsedBiz = businessInquiryBodySchema.parse(
      { businessId, name, email, phone, message, subject },
      'body'
    );
    if (!parsedBiz.ok) {
      return res.status(400).json({
        success: false,
        code: parsedBiz.issues[0]?.code || 'VALIDATION_ERROR',
        message: parsedBiz.issues[0]?.message || 'businessId, name, email, and message are required.',
        errors: parsedBiz.issues,
      });
    }
    if (!name || !email || !message) {
      return res.status(400).json({ success: false, message: 'businessId, name, email, and message are required.' });
    }

    const business = await Business.findById(businessId);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const newMsg = await BusinessMessage.create({
      business: businessId,
      name: name.trim(),
      email: email.trim(),
      phone: phone?.trim() || '',
      subject: subject?.trim() || 'Storefront Inquiry',
      message: message.trim(),
      type: 'business_inquiry',
      isRead: false,
    });

    // Notify business owner
    await Notification.create({
      user: business.owner,
      title: `New Inquiry from ${name.trim()}`,
      message: message.trim().substring(0, 100),
      type: 'message',
      relatedId: newMsg._id,
      isRead: false,
    });

    return res.status(201).json({
      success: true,
      message: 'Your message has been sent to the business owner.',
      data: newMsg,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: 'Server error while sending message.' });
  }
});

// Get messages for a business (Owner or Admin)
router.get('/business/:businessId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    if (req.user!.role !== 'admin' && req.user!.role !== 'superadmin' && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
    }

    const messages = await BusinessMessage.find(
      { business: req.params.businessId },
      { sort: { createdAt: -1 } }
    );

    return res.json({
      success: true,
      data: messages,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Mark message as read
router.put('/:id/read', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const msg = await BusinessMessage.findById(req.params.id);
    if (!msg) {
      return res.status(404).json({ success: false, message: 'Message not found.' });
    }

    const isAdmin = req.user!.role === 'admin' || req.user!.role === 'superadmin';
    if (!isAdmin) {
      if (!msg.business || msg.business === 'platform') {
        return res.status(403).json({ success: false, message: 'Forbidden. You do not own this message.' });
      }
      const business = await Business.findById(String(msg.business));
      if (!business || business.isDeleted) {
        return res.status(404).json({ success: false, message: 'Business not found.' });
      }
      if (String(business.owner) !== String(req.user!._id)) {
        return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
      }
    }

    const updated = await BusinessMessage.findByIdAndUpdate(req.params.id, { isRead: true });
    return res.json({ success: true, data: updated });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
