import type { Types } from "mongoose";
import { Product } from "../product/product.model";
import { Order } from "./order.model";

/**
 * Returns an order's reserved stock at most once. Setting `stockReleasedAt` is a single atomic
 * update, so only one of any number of concurrent or repeated callers gets to add stock back.
 */
export const releaseOrderStock = async (orderId: Types.ObjectId): Promise<boolean> => {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, stockReleasedAt: { $exists: false } },
    { $set: { stockReleasedAt: new Date() } },
    { returnDocument: "after" },
  );
  if (!order) return false;

  await Promise.all(
    order.items.map((item) =>
      Product.updateOne({ _id: item.product }, { $inc: { stock: item.quantity } }),
    ),
  );
  return true;
};
