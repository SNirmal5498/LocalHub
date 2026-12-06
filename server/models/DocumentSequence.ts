import mongoose, { Schema } from 'mongoose';

export interface IDocumentSequence {
  _id: string;
  prefix: string;
  year: number;
  seq: number;
  updatedAt: Date;
}

const DocumentSequenceSchema = new Schema<IDocumentSequence>(
  {
    _id: { type: String, required: true },
    prefix: { type: String, required: true },
    year: { type: Number, required: true },
    seq: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true }
);

export const DocumentSequence =
  mongoose.models.DocumentSequence ||
  mongoose.model<IDocumentSequence>('DocumentSequence', DocumentSequenceSchema);
