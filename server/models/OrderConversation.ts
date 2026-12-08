import mongoose, { Schema } from 'mongoose';

export type OrderConversationParticipantRole = 'customer' | 'merchant';

export interface IOrderConversation {
  _id: string;
  order: string;
  orderNumber: string;
  business: string;
  businessName: string;
  customer: string;
  customerDisplayName: string;
  merchant: string;
  merchantDisplayName: string;
  orderStatusSnapshot: string;
  lastMessagePreview: string;
  lastMessageAt: Date | null;
  lastMessageSenderRole: OrderConversationParticipantRole | null;
  customerUnreadCount: number;
  merchantUnreadCount: number;
  messageCount: number;
  moderationAuditCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const OrderConversationSchema = new Schema<IOrderConversation>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    order: { type: String, required: true, trim: true },
    orderNumber: { type: String, required: true, trim: true, maxlength: 80 },
    business: { type: String, required: true, trim: true, index: true },
    businessName: { type: String, required: true, trim: true, maxlength: 160 },
    customer: { type: String, required: true, trim: true },
    customerDisplayName: { type: String, required: true, trim: true, maxlength: 120 },
    merchant: { type: String, required: true, trim: true },
    merchantDisplayName: { type: String, required: true, trim: true, maxlength: 120 },
    orderStatusSnapshot: { type: String, default: 'Pending', trim: true, maxlength: 60 },
    lastMessagePreview: { type: String, default: '', trim: true, maxlength: 200 },
    lastMessageAt: { type: Date, default: null, index: true },
    lastMessageSenderRole: {
      type: String,
      enum: ['customer', 'merchant', null],
      default: null,
    },
    customerUnreadCount: { type: Number, default: 0, min: 0 },
    merchantUnreadCount: { type: Number, default: 0, min: 0 },
    messageCount: { type: Number, default: 0, min: 0 },
    moderationAuditCount: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Prevent duplicate conversations for the same order & participants
OrderConversationSchema.index({ order: 1 }, { unique: true });
OrderConversationSchema.index({ order: 1, customer: 1, business: 1 }, { unique: true });
OrderConversationSchema.index({ customer: 1, lastMessageAt: -1, updatedAt: -1 });
OrderConversationSchema.index({ merchant: 1, lastMessageAt: -1, updatedAt: -1 });
OrderConversationSchema.index({ merchant: 1, business: 1, lastMessageAt: -1, updatedAt: -1 });

export const OrderConversation =
  mongoose.models.OrderConversation ||
  mongoose.model<IOrderConversation>('OrderConversation', OrderConversationSchema);
