import {
  connectMongo,
  calculateIsOpenNow,
  disconnectMongo,
  ensureDatabaseIndexes,
  supportsMongoTransactions,
} from './mongo.js';
import { User, IUser } from '../models/User.js';
import { Business, IBusiness } from '../models/Business.js';
import { Category, ICategory } from '../models/Category.js';
import { Product, IProduct } from '../models/Product.js';
import { Service, IService } from '../models/Service.js';
import { Offer, IOffer } from '../models/Offer.js';
import { OfferRedemption, IOfferRedemption } from '../models/OfferRedemption.js';
import { DeliveryZone, IDeliveryZone } from '../models/DeliveryZone.js';
import { Order, IOrder } from '../models/Order.js';
import { OrderIdempotency, IOrderIdempotency } from '../models/OrderIdempotency.js';
import {
  PaymentWebhookEvent,
  IPaymentWebhookEvent,
} from '../models/PaymentWebhookEvent.js';
import { Cart, ICart } from '../models/Cart.js';
import { Settlement, ISettlement } from '../models/Settlement.js';
import { CommissionRecord, ICommissionRecord } from '../models/CommissionRecord.js';
import { Review, IReview } from '../models/Review.js';
import { Message, IMessage } from '../models/Message.js';
import { Notification, INotification } from '../models/Notification.js';
import { InventoryMovement, IInventoryMovement } from '../models/InventoryMovement.js';
import { Favorite, IFavorite } from '../models/Favorite.js';
import { Wishlist, IWishlistItem } from '../models/Wishlist.js';
import { RecentlyViewed, IRecentlyViewed } from '../models/RecentlyViewed.js';
import { AnalyticsEvent, IAnalyticsEvent } from '../models/AnalyticsEvent.js';
import { RefreshToken, IRefreshToken } from '../models/RefreshToken.js';
import { AuditLog, IAuditLog } from '../models/AuditLog.js';
import { PlatformSetting, IPlatformSetting } from '../models/PlatformSetting.js';
import { DocumentSequence, IDocumentSequence } from '../models/DocumentSequence.js';
import { FinancialDocument, IFinancialDocument } from '../models/FinancialDocument.js';
import { Dispute, IDispute } from '../models/Dispute.js';
import { EmailLog, IEmailLog } from '../models/EmailLog.js';
import {
  MessagingDeliveryLog,
  IMessagingDeliveryLog,
} from '../models/MessagingDeliveryLog.js';
import {
  OrderConversation,
  IOrderConversation,
} from '../models/OrderConversation.js';
import {
  OrderConversationMessage,
  IOrderConversationMessage,
} from '../models/OrderConversationMessage.js';
import {
  SupportTicket,
  ISupportTicket,
} from '../models/SupportTicket.js';
import {
  SupportTicketMessage,
  ISupportTicketMessage,
} from '../models/SupportTicketMessage.js';
import {
  ReturnRequest,
  IReturnRequest,
} from '../models/ReturnRequest.js';
import { Campaign, ICampaign } from '../models/Campaign.js';
import { LoyaltyAccount, ILoyaltyAccount } from '../models/LoyaltyAccount.js';
import { LoyaltyTransaction, ILoyaltyTransaction } from '../models/LoyaltyTransaction.js';
import { LoyaltyReward, ILoyaltyReward } from '../models/LoyaltyReward.js';
import { LoyaltyRedemption, ILoyaltyRedemption } from '../models/LoyaltyRedemption.js';
import { ReferralRecord, IReferralRecord } from '../models/ReferralRecord.js';
import { MediaAsset, IMediaAsset } from '../models/MediaAsset.js';
import { RateLimitBucket, IRateLimitBucket } from '../models/RateLimitBucket.js';

export {
  connectMongo,
  calculateIsOpenNow,
  disconnectMongo,
  ensureDatabaseIndexes,
  supportsMongoTransactions,
  User,
  Business,
  Category,
  Product,
  Service,
  Offer,
  OfferRedemption,
  DeliveryZone,
  Order,
  OrderIdempotency,
  PaymentWebhookEvent,
  Cart,
  Settlement,
  CommissionRecord,
  Review,
  Favorite,
  Wishlist,
  RecentlyViewed,
  Message,
  Message as BusinessMessage,
  Notification,
  InventoryMovement,
  AnalyticsEvent,
  AnalyticsEvent as Event,
  RefreshToken,
  AuditLog,
  PlatformSetting,
  DocumentSequence,
  FinancialDocument,
  Dispute,
  EmailLog,
  MessagingDeliveryLog,
  OrderConversation,
  OrderConversationMessage,
  SupportTicket,
  SupportTicketMessage,
  ReturnRequest,
  Campaign,
  LoyaltyAccount,
  LoyaltyTransaction,
  LoyaltyReward,
  LoyaltyRedemption,
  ReferralRecord,
  MediaAsset,
  RateLimitBucket,
};

export type {
  IUser,
  IBusiness,
  ICategory,
  IProduct,
  IService,
  IOffer,
  IOfferRedemption,
  IDeliveryZone,
  IOrder,
  IOrderIdempotency,
  IPaymentWebhookEvent,
  ICart,
  ISettlement,
  ICommissionRecord,
  IReview,
  IFavorite,
  IWishlistItem,
  IRecentlyViewed,
  IMessage,
  INotification,
  IInventoryMovement,
  IAnalyticsEvent,
  IRefreshToken,
  IAuditLog,
  IPlatformSetting,
  IDocumentSequence,
  IFinancialDocument,
  IDispute,
  IEmailLog,
  IMessagingDeliveryLog,
  IOrderConversation,
  IOrderConversationMessage,
  ISupportTicket,
  ISupportTicketMessage,
  IReturnRequest,
  ICampaign,
  ILoyaltyAccount,
  ILoyaltyTransaction,
  ILoyaltyReward,
  ILoyaltyRedemption,
  IReferralRecord,
  IMediaAsset,
  IRateLimitBucket,
};
