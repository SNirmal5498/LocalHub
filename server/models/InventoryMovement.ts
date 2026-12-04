import mongoose, { Schema } from 'mongoose';

export type InventoryMovementType =
  | 'initial_stock'
  | 'manual_addition'
  | 'manual_reduction'
  | 'inventory_correction'
  | 'order_reservation'
  | 'order_cancellation'
  | 'payment_failure_restock';

export interface IInventoryMovement {
  _id: string;
  business: string;
  product: string;
  productName: string;
  variantId?: string | null;
  variantName?: string;
  sku?: string;
  movementType: InventoryMovementType;
  quantityDelta: number;
  previousStock: number;
  newStock: number;
  reason?: string;
  orderId?: string | null;
  orderNumber?: string;
  actor: string;
  actorName?: string;
  actorRole: string;
  createdAt: Date;
}

const InventoryMovementSchema = new Schema<IInventoryMovement>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    business: { type: String, required: true, index: true },
    product: { type: String, required: true, index: true },
    productName: { type: String, required: true, trim: true },
    variantId: { type: String, default: null, index: true },
    variantName: { type: String, default: '' },
    sku: { type: String, default: '' },
    movementType: {
      type: String,
      enum: [
        'initial_stock',
        'manual_addition',
        'manual_reduction',
        'inventory_correction',
        'order_reservation',
        'order_cancellation',
        'payment_failure_restock',
      ],
      required: true,
      index: true,
    },
    quantityDelta: { type: Number, required: true },
    previousStock: { type: Number, required: true, min: 0 },
    newStock: { type: Number, required: true, min: 0 },
    reason: { type: String, default: '', trim: true },
    orderId: { type: String, default: null, index: true },
    orderNumber: { type: String, default: '' },
    actor: { type: String, required: true },
    actorName: { type: String, default: '' },
    actorRole: { type: String, required: true },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

InventoryMovementSchema.index({ business: 1, createdAt: -1 });
InventoryMovementSchema.index({ product: 1, variantId: 1, createdAt: -1 });

export const InventoryMovement =
  mongoose.models.InventoryMovement ||
  mongoose.model<IInventoryMovement>('InventoryMovement', InventoryMovementSchema);
