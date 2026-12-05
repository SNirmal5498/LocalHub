import { connectMongo, calculateIsOpenNow, supportsMongoTransactions } from './mongo.js';
import { User, IUser } from '../models/User.js';
import { Business, IBusiness } from '../models/Business.js';
import { Category, ICategory } from '../models/Category.js';
import { Product, IProduct } from '../models/Product.js';
import { Service, IService } from '../models/Service.js';
import { Offer, IOffer } from '../models/Offer.js';
import { OfferRedemption, IOfferRedemption } from '../models/OfferRedemption.js';
import { DeliveryZone, IDeliveryZone } from '../models/DeliveryZone.js';
import { Order, IOrder } from '../models/Order.js';
import { Cart, ICart } from '../models/Cart.js';
import { Settlement, ISettlement } from '../models/Settlement.js';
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

export {
  connectMongo,
  calculateIsOpenNow,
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
  Cart,
  Settlement,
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
  ICart,
  ISettlement,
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
};
