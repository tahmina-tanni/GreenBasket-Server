import { HydratedDocument, Schema, Types, model } from "mongoose";
import {
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PaymentMethod,
  PaymentStatus,
} from "../order/order.constant";

export interface IPayment {
  order: Types.ObjectId;
  /** Denormalised for the admin transaction list. */
  orderNumber: string;
  customer: Types.ObjectId;
  store: Types.ObjectId;
  /** Our transaction id (sent to the gateway as tran_id). */
  transactionId: string;
  amount: number;
  currency: "BDT";
  method: PaymentMethod;
  status: PaymentStatus;
  /** Gateway validation reference (SSLCommerz val_id). */
  gatewayValidationId?: string;
  bankTransactionId?: string;
  cardType?: string;
  failureReason?: string;
  paidAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type PaymentDocument = HydratedDocument<IPayment>;

const paymentSchema = new Schema<IPayment>(
  {
    order: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    orderNumber: { type: String, required: true, trim: true },
    customer: { type: Schema.Types.ObjectId, ref: "User", required: true },
    store: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    transactionId: { type: String, required: true, trim: true, maxlength: 64 },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ["BDT"], required: true, default: "BDT" },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    status: { type: String, enum: PAYMENT_STATUSES, required: true, default: "unpaid" },
    gatewayValidationId: { type: String, trim: true, maxlength: 100 },
    bankTransactionId: { type: String, trim: true, maxlength: 100 },
    cardType: { type: String, trim: true, maxlength: 60 },
    failureReason: { type: String, trim: true, maxlength: 300 },
    paidAt: { type: Date },
  },
  { timestamps: true },
);

paymentSchema.index({ transactionId: 1 }, { unique: true });
paymentSchema.index({ order: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ customer: 1, createdAt: -1 });
paymentSchema.index({ store: 1, status: 1 });

paymentSchema.pre("validate", function () {
  if (this.status === "paid" && !this.paidAt) {
    this.paidAt = new Date();
  }
});

export const Payment = model<IPayment>("Payment", paymentSchema);
