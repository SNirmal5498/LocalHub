import mongoose, { Schema } from 'mongoose';

export type OrderIdempotencyStatus = 'in_progress' | 'completed';

export interface IOrderIdempotency {
  _id: string;
  customer: string;
  key: string;
  requestHash: string;
  status: OrderIdempotencyStatus;
  orderId: string | null;
  resultPayload?: Record<string, any> | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const OrderIdempotencySchema = new Schema<IOrderIdempotency>(
  {
    _id: { type: String, required: true },
    customer: { type: String, required: true, index: true },
    key: { type: String, required: true },
    requestHash: { type: String, required: true },
    status: {
      type: String,
      enum: ['in_progress', 'completed'],
      default: 'in_progress',
    },
    orderId: { type: String, default: null },
    resultPayload: { type: Schema.Types.Mixed, default: null },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  },
  {
    timestamps: true,
  }
);

OrderIdempotencySchema.index({ customer: 1, key: 1 }, { unique: true });
OrderIdempotencySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const OrderIdempotency =
  mongoose.models.OrderIdempotency ||
  mongoose.model<IOrderIdempotency>('OrderIdempotency', OrderIdempotencySchema);
