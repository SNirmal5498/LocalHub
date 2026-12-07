import mongoose, { Schema } from 'mongoose';

export type DeliveryZoneType = 'pincode' | 'locality' | 'radius';
export type DeliveryPricingType = 'fixed' | 'distance_based';
export type DeliveryZoneScope = 'business' | 'platform';

export interface IDeliveryZone {
  _id: string;
  scope?: DeliveryZoneScope;
  business: string | null;
  name: string;
  description: string;
  zoneType: DeliveryZoneType;
  postalCodes: string[];
  localities: string[];
  minRadiusKm: number;
  radiusKm: number | null;
  centerLatitude: number | null;
  centerLongitude: number | null;
  maxDistanceKm: number | null;
  priority: number;
  pricingType: DeliveryPricingType;
  deliveryFee: number;
  baseFee: number;
  baseDistanceKm: number;
  perKmFee: number;
  additionalFee: number;
  minOrderAmount: number;
  freeDeliveryThreshold: number | null;
  estimatedTimeMin: number | null;
  estimatedTimeMax: number | null;
  color: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const DeliveryZoneSchema = new Schema<IDeliveryZone>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    scope: {
      type: String,
      enum: ['business', 'platform'],
      default: 'business',
      index: true,
    },
    business: { type: String, default: null, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: '', trim: true },
    zoneType: {
      type: String,
      enum: ['pincode', 'locality', 'radius'],
      required: true,
      index: true,
    },
    postalCodes: { type: [String], default: [] },
    localities: { type: [String], default: [] },
    minRadiusKm: { type: Number, default: 0, min: 0 },
    radiusKm: { type: Number, default: null, min: 0 },
    centerLatitude: { type: Number, default: null },
    centerLongitude: { type: Number, default: null },
    maxDistanceKm: { type: Number, default: null, min: 0 },
    priority: { type: Number, default: 100, min: 0, max: 1000 },
    pricingType: {
      type: String,
      enum: ['fixed', 'distance_based'],
      default: 'fixed',
    },
    deliveryFee: { type: Number, default: 0, min: 0 },
    baseFee: { type: Number, default: 0, min: 0 },
    baseDistanceKm: { type: Number, default: 0, min: 0 },
    perKmFee: { type: Number, default: 0, min: 0 },
    additionalFee: { type: Number, default: 0, min: 0 },
    minOrderAmount: { type: Number, default: 0, min: 0 },
    freeDeliveryThreshold: { type: Number, default: null, min: 0 },
    estimatedTimeMin: { type: Number, default: null, min: 5, max: 1440 },
    estimatedTimeMax: { type: Number, default: null, min: 5, max: 1440 },
    color: { type: String, default: '#f59e0b', trim: true },
    isActive: { type: Boolean, default: true, index: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

DeliveryZoneSchema.index({ business: 1, isActive: 1, priority: -1 });
DeliveryZoneSchema.index({ business: 1, name: 1 });
DeliveryZoneSchema.index({ scope: 1, isActive: 1, priority: -1 });
DeliveryZoneSchema.index({ scope: 1, name: 1 });

export const DeliveryZone =
  mongoose.models.DeliveryZone ||
  mongoose.model<IDeliveryZone>('DeliveryZone', DeliveryZoneSchema);
