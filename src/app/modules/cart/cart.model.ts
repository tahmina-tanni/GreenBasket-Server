import { HydratedDocument, Schema, Types, model } from "mongoose";

export const MAX_CART_ITEM_QUANTITY = 50;

export interface ICartItem {
  _id: Types.ObjectId;
  product: Types.ObjectId;
  store: Types.ObjectId;
  quantity: number;
  addedAt: Date;
}

/** One cart per customer. Prices are always read from the product at checkout, never stored here. */
export interface ICart {
  user: Types.ObjectId;
  items: Types.DocumentArray<ICartItem>;
  createdAt: Date;
  updatedAt: Date;
}

export type CartDocument = HydratedDocument<ICart>;

const cartItemSchema = new Schema<ICartItem>({
  product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
  store: { type: Schema.Types.ObjectId, ref: "Store", required: true },
  quantity: {
    type: Number,
    required: true,
    min: 1,
    max: MAX_CART_ITEM_QUANTITY,
    validate: { validator: Number.isInteger, message: "Quantity must be a whole number" },
  },
  addedAt: { type: Date, required: true, default: () => new Date() },
});

const cartSchema = new Schema<ICart>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    items: {
      type: [cartItemSchema],
      default: [],
      validate: [
        {
          validator: (items: ICartItem[]) =>
            new Set(items.map((item) => String(item.product))).size === items.length,
          message: "A product can only appear once in the cart",
        },
        {
          validator: (items: ICartItem[]) => items.length <= 100,
          message: "A cart can hold at most 100 different products",
        },
      ],
    },
  },
  { timestamps: true },
);

cartSchema.index({ user: 1 }, { unique: true });
cartSchema.index({ "items.product": 1 });

export const Cart = model<ICart>("Cart", cartSchema);
