import { randomBytes } from "node:crypto";
import { HydratedDocument, Schema, Types, model } from "mongoose";
import { ProductUnit, PRODUCT_UNITS } from "../product/product.model";
import {
  ORDER_STATUSES,
  OrderStatus,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PaymentMethod,
  PaymentStatus,
} from "./order.constant";

/** Snapshot of a product at the moment of ordering; later product edits do not change orders. */
export interface IOrderItem {
  product: Types.ObjectId;
  name: string;
  image: string;
  unit: ProductUnit;
  unitQuantity: number;
  price: number;
  discountPrice?: number;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
}

export interface IDeliveryInfo {
  customerName: string;
  contactNumber: string;
  address: string;
}

export interface IStatusHistoryEntry {
  status: OrderStatus;
  changedBy?: Types.ObjectId;
  note?: string;
  changedAt: Date;
}

export interface IOrder {
  orderNumber: string;
  customer: Types.ObjectId;
  store: Types.ObjectId;
  items: IOrderItem[];
  deliveryInfo: IDeliveryInfo;
  subtotal: number;
  discount: number;
  deliveryCharge: number;
  total: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  statusHistory: IStatusHistoryEntry[];
  paidAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;
  /** Set once when reserved stock is returned; see releaseOrderStock(). */
  stockReleasedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type OrderDocument = HydratedDocument<IOrder>;

/** Human-readable, non-sequential order number, e.g. GB-20261218-7F3A9C. */
export const generateOrderNumber = (date = new Date()): string => {
  const stamp = date.toISOString().slice(0, 10).replace(/-/g, "");
  return `GB-${stamp}-${randomBytes(3).toString("hex").toUpperCase()}`;
};

const money = { type: Number, required: true, min: 0 } as const;

const orderItemSchema = new Schema<IOrderItem>(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    name: { type: String, required: true, trim: true },
    image: { type: String, required: true, trim: true },
    unit: { type: String, enum: PRODUCT_UNITS, required: true },
    unitQuantity: { type: Number, required: true, min: 0 },
    price: money,
    discountPrice: { type: Number, min: 0 },
    unitPrice: money,
    quantity: { type: Number, required: true, min: 1 },
    lineTotal: money,
  },
  { _id: false },
);

const deliveryInfoSchema = new Schema<IDeliveryInfo>(
  {
    customerName: { type: String, required: true, trim: true, maxlength: 60 },
    contactNumber: { type: String, required: true, trim: true, maxlength: 20 },
    address: { type: String, required: true, trim: true, maxlength: 300 },
  },
  { _id: false },
);

const statusHistorySchema = new Schema<IStatusHistoryEntry>(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    changedBy: { type: Schema.Types.ObjectId, ref: "User" },
    note: { type: String, trim: true, maxlength: 300 },
    changedAt: { type: Date, required: true, default: () => new Date() },
  },
  { _id: false },
);

const orderSchema = new Schema<IOrder>(
  {
    orderNumber: { type: String, required: true, default: () => generateOrderNumber() },
    customer: { type: Schema.Types.ObjectId, ref: "User", required: true },
    store: { type: Schema.Types.ObjectId, ref: "Store", required: true },
    items: {
      type: [orderItemSchema],
      validate: {
        validator: (items: IOrderItem[]) => items.length > 0,
        message: "An order needs at least one item",
      },
    },
    deliveryInfo: { type: deliveryInfoSchema, required: true },
    subtotal: money,
    discount: { ...money, default: 0 },
    deliveryCharge: { ...money, default: 0 },
    total: money,
    paymentMethod: { type: String, enum: PAYMENT_METHODS, required: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, required: true, default: "unpaid" },
    orderStatus: { type: String, enum: ORDER_STATUSES, required: true, default: "pending" },
    statusHistory: { type: [statusHistorySchema], default: [] },
    paidAt: { type: Date },
    deliveredAt: { type: Date },
    cancelledAt: { type: Date },
    stockReleasedAt: { type: Date },
  },
  { timestamps: true },
);

orderSchema.index({ orderNumber: 1 }, { unique: true });
orderSchema.index({ customer: 1, createdAt: -1 });
orderSchema.index({ customer: 1, orderStatus: 1 });
orderSchema.index({ store: 1, orderStatus: 1, createdAt: -1 });
orderSchema.index({ store: 1, paymentStatus: 1 });
orderSchema.index({ orderStatus: 1, createdAt: -1 });

orderSchema.pre("validate", function () {
  const expectedTotal =
    Math.round((this.subtotal - this.discount + this.deliveryCharge) * 100) / 100;
  if (Math.abs(expectedTotal - this.total) > 0.009) {
    this.invalidate("total", "Total must equal subtotal - discount + delivery charge");
  }
});

orderSchema.pre("save", function () {
  if (this.isNew && this.statusHistory.length === 0) {
    this.statusHistory.push({ status: this.orderStatus, changedAt: new Date() });
  }
});

export const Order = model<IOrder>("Order", orderSchema);
