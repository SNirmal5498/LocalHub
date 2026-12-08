import { Router, Response } from 'express';
import { Service, Business } from '../db/db.js';
import { authenticateToken, AuthRequest, optionalAuth, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import {
  reconcileOwnedImageReplacements,
  validateImageAssetInput,
} from '../services/secureUpload.service.js';

const router = Router();

// Get services by business (enforces approved storefront status and active services for public callers)
router.get('/business/:businessId', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }
    const isPrivilegedViewer =
      req.user && (isAdminRole(req.user.role) || String(business.owner) === String(req.user._id));
    if (business.status !== 'active' && !isPrivilegedViewer) {
      return res.status(404).json({ success: false, message: 'Business services unavailable.' });
    }
    const queryFilter: Record<string, any> = { business: req.params.businessId };
    if (!isPrivilegedViewer) {
      queryFilter.isAvailable = true;
    }
    const services = await Service.find(queryFilter);
    return res.json({
      success: true,
      data: services,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Create service
router.post('/', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { businessId, name, description, price, duration, category, isAvailable = true, image } = req.body;

    if (!businessId || !name || price === undefined) {
      return res.status(400).json({ success: false, message: 'businessId, name, and price are required.' });
    }

    const business = await Business.findById(businessId);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to add services to this business.' });
    }
    if (!isAdminRole(req.user!.role) && business.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Storefront must be approved and active before managing services.' });
    }

    let sanitizedServiceImage = '';
    if (typeof image === 'string' && image.trim()) {
      const imgCheck = validateImageAssetInput(image, { category: 'business' });
      if (!imgCheck.valid) {
        return res.status(400).json({ success: false, message: imgCheck.message });
      }
      sanitizedServiceImage = imgCheck.url;
    }

    const newService = await Service.create({
      business: businessId,
      name: name.trim(),
      description: description || '',
      price: Number(price),
      duration: duration || '30 mins',
      category: category || 'Standard',
      isAvailable: Boolean(isAvailable),
      image: sanitizedServiceImage || 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?auto=format&fit=crop&w=600&q=80',
    });

    if (sanitizedServiceImage) {
      await reconcileOwnedImageReplacements({
        previousUrls: [],
        nextUrls: [sanitizedServiceImage],
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'service',
        entityId: String(newService._id),
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Service added successfully.',
      data: newService,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update service
router.put('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) {
      return res.status(404).json({ success: false, message: 'Service not found.' });
    }

    const business = await Business.findById(service.business);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to edit this service.' });
    }
    if (!isAdminRole(req.user!.role) && business.status !== 'active') {
      return res.status(403).json({ success: false, message: 'Storefront must be approved and active before managing services.' });
    }

    if (req.body?.business !== undefined && String(req.body.business) !== String(service.business)) {
      return res.status(403).json({ success: false, message: 'Forbidden. Cannot reassign service to another business.' });
    }

    const { business: _b, _id: _id, createdAt: _c, updatedAt: _u, ...safeBody } = req.body || {};
    const prevServiceImage = String(service.image || '');
    if (safeBody.image !== undefined) {
      if (typeof safeBody.image !== 'string') {
        return res.status(400).json({ success: false, message: 'Service image must be a string URL.' });
      }
      if (!safeBody.image.trim()) {
        safeBody.image = '';
      } else {
        const imgCheck = validateImageAssetInput(safeBody.image, { category: 'business' });
        if (!imgCheck.valid) {
          return res.status(400).json({ success: false, message: imgCheck.message });
        }
        safeBody.image = imgCheck.url;
      }
    }

    const updated = await Service.findByIdAndUpdate(
      req.params.id,
      {
        ...safeBody,
        ...(safeBody.price !== undefined ? { price: Number(safeBody.price) } : {}),
      },
      { returnDocument: 'after' }
    );

    if (safeBody.image !== undefined && updated) {
      await reconcileOwnedImageReplacements({
        previousUrls: [prevServiceImage],
        nextUrls: [updated.image],
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'service',
        entityId: String(service._id),
      });
    }

    return res.json({
      success: true,
      message: 'Service updated successfully.',
      data: updated,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Delete service
router.delete('/:id', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const service = await Service.findById(req.params.id);
    if (!service) {
      return res.status(404).json({ success: false, message: 'Service not found.' });
    }

    const business = await Business.findById(service.business);
    if (!business) {
      return res.status(404).json({ success: false, message: 'Associated business not found.' });
    }
    if (!isAdminRole(req.user!.role) && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Unauthorized to delete this service.' });
    }

    const deletedServiceImage = String(service.image || '');
    await Service.findByIdAndDelete(req.params.id);
    if (deletedServiceImage) {
      await reconcileOwnedImageReplacements({
        previousUrls: [deletedServiceImage],
        nextUrls: [],
        ownerId: String(req.user!._id),
        isAdmin: isAdminRole(req.user!.role),
        entityType: 'service',
        entityId: String(service._id),
      });
    }
    return res.json({
      success: true,
      message: 'Service deleted successfully.',
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
