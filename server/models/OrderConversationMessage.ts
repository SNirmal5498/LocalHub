import mongoose, { Schema } from 'mongoose';

export type OrderMessageSenderRole = 'customer' | 'merchant';
export type OrderMessageType = 'text';

export interface IOrderConversationMessage {
  _id: string;
  conversation: string;
  order: string;
  business: string;
  sender: string;
  senderRole: OrderMessageSenderRole;
  senderName: string;
  content: string;
  messageType: OrderMessageType;
  isRead: boolean;
  readAt: Date | null;
  readBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const OrderConversationMessageSchema = new Schema<IOrderConversationMessage>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    conversation: { type: String, required: true, trim: true, index: true },
    order: { type: String, required: true, trim: true, index: true },
    business: { type: String, required: true, trim: true, index: true },
    sender: { type: String, required: true, trim: true, index: true },
    senderRole: {
      type: String,
      enum: ['customer', 'merchant'],
      required: true,
    },
    senderName: { type: String, required: true, trim: true, maxlength: 120 },
    content: { type: String, required: true, trim: true, maxlength: 1500 },
    messageType: {
      type: String,
      enum: ['text'],
      default: 'text',
    },
    isRead: { type: Boolean, default: false, index: true },
    readAt: { type: Date, default: null },
    readBy: { type: String, default: null },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

OrderConversationMessageSchema.index({ conversation: 1, createdAt: -1, _id: -1 });
OrderConversationMessageSchema.index({ conversation: 1, senderRole: 1, isRead: 1 });

export const OrderConversationMessage =
  mongoose.models.OrderConversationMessage ||
  mongoose.model<IOrderConversationMessage>(
    'OrderConversationMessage',
    OrderConversationMessageSchema
  );
