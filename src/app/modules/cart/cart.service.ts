import { Types } from "mongoose";
import { AppError } from "../../errors/AppError";
import { Cart, CartDocument, ICartItem, MAX_CART_ITEM_QUANTITY } from "./cart.model";
import { Product } from "../product/product.model";
import { Store } from "../store/store.model";

type StoreRef = {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  city?: string;
  status: string;
  deliveryCharge: number;
};

type CategoryRef = {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  isActive: boolean;
};

type LeanProduct = {
  _id: Types.ObjectId;
  store: Types.ObjectId | StoreRef;
  category: Types.ObjectId | CategoryRef;
  name: string;
  slug: string;
  images: string[];
  unit: string;
  unitQuantity: number;
  price: number;
  discountPrice?: number;
  finalPrice: number;
  discountPercent: number;
  stock: number;
  isActive: boolean;
};

const roundMoney = (value: number) => Math.round(value * 100) / 100;

const toId = (value: unknown) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (value instanceof Types.ObjectId) return String(value);
  if (typeof value === "object" && "_id" in (value as Record<string, unknown>)) {
    return String((value as { _id: unknown })._id);
  }
  return String(value);
};

const isPopulatedStore = (value: Types.ObjectId | StoreRef | null | undefined): value is StoreRef =>
  !!value && typeof value === "object" && "status" in value;

const isPopulatedCategory = (
  value: Types.ObjectId | CategoryRef | null | undefined,
): value is CategoryRef => !!value && typeof value === "object" && "isActive" in value;

const getOrCreateCart = async (userId: string) => {
  const existing = await Cart.findOne({ user: userId });
  if (existing) return existing;
  try {
    return await Cart.create({ user: userId, items: [] });
  } catch (error) {
    // Race-safe: unique index on user means a parallel create may win.
    const cart = await Cart.findOne({ user: userId });
    if (cart) return cart;
    throw error;
  }
};

const getCartStoreId = (cart: CartDocument) => {
  const first = cart.items[0];
  return first ? String(first.store) : null;
};

const loadProductForCart = async (productId: string) => {
  const product = await Product.findById(productId)
    .select(
      "store category name slug images unit unitQuantity price discountPrice finalPrice discountPercent stock isActive",
    )
    .populate("store", "name slug city status deliveryCharge")
    .populate("category", "name slug isActive")
    .lean<LeanProduct>();

  if (!product) {
    throw AppError.notFound("Product not found");
  }

  const store = isPopulatedStore(product.store) ? product.store : null;
  const category = isPopulatedCategory(product.category) ? product.category : null;
  if (!product.isActive) {
    throw AppError.badRequest("This product is not available", [
      { path: "productId", message: "Product is inactive" },
    ]);
  }
  if (!store || store.status !== "active") {
    throw AppError.badRequest("This product's store is not available", [
      { path: "productId", message: "Store is inactive or unavailable" },
    ]);
  }
  if (!category || category.isActive !== true) {
    throw AppError.badRequest("This product's category is not available", [
      { path: "productId", message: "Category is inactive or unavailable" },
    ]);
  }
  if (product.stock <= 0) {
    throw AppError.badRequest("This product is out of stock", [
      { path: "productId", message: "Product is out of stock" },
    ]);
  }

  return { product, store, category };
};

const assertQuantityAvailable = (stock: number, quantity: number, productName: string) => {
  if (quantity > MAX_CART_ITEM_QUANTITY) {
    throw AppError.badRequest(`Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}`, [
      { path: "quantity", message: `Maximum quantity is ${MAX_CART_ITEM_QUANTITY}` },
    ]);
  }
  if (quantity > stock) {
    throw AppError.badRequest(`Only ${stock} unit(s) of "${productName}" are available`, [
      { path: "quantity", message: `Only ${stock} in stock` },
    ]);
  }
};

export const shapeCart = async (cart: CartDocument) => {
  const productIds = cart.items.map((item) => item.product);
  const products = productIds.length
    ? await Product.find({ _id: { $in: productIds } })
        .select(
          "store category name slug images unit unitQuantity price discountPrice finalPrice discountPercent stock isActive",
        )
        .populate("store", "name slug city status deliveryCharge")
        .populate("category", "name slug isActive")
        .lean<LeanProduct[]>()
    : [];

  const byId = new Map(products.map((p) => [String(p._id), p]));

  let subtotal = 0;
  let discount = 0;
  let itemCount = 0;
  let totalQuantity = 0;
  let storeRef: StoreRef | null = null;
  let hasIssues = false;

  const items = cart.items.map((item) => {
    const product = byId.get(String(item.product));
    const store = product && isPopulatedStore(product.store) ? product.store : null;
    const category = product && isPopulatedCategory(product.category) ? product.category : null;

    const isAvailable =
      !!product &&
      product.isActive &&
      !!store &&
      store.status === "active" &&
      !!category &&
      category.isActive === true;
    const inStock = !!product && product.stock > 0;
    const quantityExceedsStock = !!product && item.quantity > product.stock;
    const maxQuantity = product ? Math.min(product.stock, MAX_CART_ITEM_QUANTITY) : 0;
    const available = isAvailable && inStock && !quantityExceedsStock;

    if (!storeRef && store) storeRef = store;

    const unitPrice = product ? product.finalPrice : 0;
    const regularPrice = product ? product.price : 0;
    const lineTotal = roundMoney(unitPrice * item.quantity);
    const lineDiscount = roundMoney(Math.max(0, regularPrice - unitPrice) * item.quantity);

    if (available) {
      subtotal = roundMoney(subtotal + roundMoney(regularPrice * item.quantity));
      discount = roundMoney(discount + lineDiscount);
      itemCount += 1;
      totalQuantity += item.quantity;
    } else {
      hasIssues = true;
    }

    return {
      productId: String(item.product),
      storeId: toId(item.store),
      quantity: item.quantity,
      addedAt: item.addedAt,
      available,
      issues: [
        !product ? "PRODUCT_NOT_FOUND" : null,
        product && !product.isActive ? "PRODUCT_INACTIVE" : null,
        store && store.status !== "active" ? "STORE_INACTIVE" : null,
        category && category.isActive !== true ? "CATEGORY_INACTIVE" : null,
        product && product.stock <= 0 ? "OUT_OF_STOCK" : null,
        quantityExceedsStock ? "QUANTITY_EXCEEDS_STOCK" : null,
      ].filter(Boolean),
      maxQuantity,
      product: product
        ? {
            id: String(product._id),
            name: product.name,
            slug: product.slug,
            image: product.images[0] ?? null,
            images: product.images,
            unit: product.unit,
            unitQuantity: product.unitQuantity,
            price: product.price,
            discountPrice: product.discountPrice ?? null,
            finalPrice: product.finalPrice,
            discountPercent: product.discountPercent,
            stock: product.stock,
            isActive: product.isActive,
          }
        : null,
      store: store
        ? {
            id: String(store._id),
            name: store.name,
            slug: store.slug,
            city: store.city ?? null,
            deliveryCharge: store.deliveryCharge,
            status: store.status,
          }
        : null,
      lineTotal,
      lineDiscount,
    };
  });

  // If cart has a store but no populated storeRef (e.g. all items missing), load it.
  const cartStoreId = getCartStoreId(cart);
  if (!storeRef && cartStoreId) {
    const store = await Store.findById(cartStoreId)
      .select("name slug city status deliveryCharge")
      .lean<StoreRef>();
    if (store) storeRef = store;
  }

  const deliveryCharge =
    storeRef && itemCount > 0 ? roundMoney(Number(storeRef.deliveryCharge || 0)) : 0;
  const total = roundMoney(subtotal - discount + deliveryCharge);

  return {
    id: String(cart._id),
    user: String(cart.user),
    store: storeRef
      ? {
          id: String(storeRef._id),
          name: storeRef.name,
          slug: storeRef.slug,
          city: storeRef.city ?? null,
          deliveryCharge: roundMoney(Number(storeRef.deliveryCharge || 0)),
          status: storeRef.status,
        }
      : null,
    items,
    summary: {
      itemCount,
      totalQuantity,
      subtotal: roundMoney(subtotal),
      discount: roundMoney(discount),
      deliveryCharge,
      total,
      hasIssues,
      isEmpty: cart.items.length === 0,
    },
    updatedAt: cart.updatedAt,
  };
};

export const getMyCart = async (userId: string) => {
  const cart = await getOrCreateCart(userId);
  return shapeCart(cart);
};

export const addToCart = async (userId: string, productId: string, quantity: number) => {
  const cart = await getOrCreateCart(userId);
  const { product, store } = await loadProductForCart(productId);

  const cartStoreId = getCartStoreId(cart);
  const productStoreId = String(store._id);
  if (cartStoreId && cartStoreId !== productStoreId) {
    throw AppError.conflict(
      "Your cart contains items from another store. Clear the cart before adding items from a different store.",
    );
  }

  const existing = cart.items.find((item) => String(item.product) === String(product._id));
  const nextQuantity = (existing?.quantity ?? 0) + quantity;
  assertQuantityAvailable(product.stock, nextQuantity, product.name);

  if (existing) {
    existing.quantity = nextQuantity;
    existing.addedAt = new Date();
  } else {
    cart.items.push({
      product: product._id,
      store: store._id,
      quantity: nextQuantity,
      addedAt: new Date(),
    } as unknown as ICartItem);
  }

  await cart.save();
  return shapeCart(cart);
};

export const updateCartItemQuantity = async (
  userId: string,
  productId: string,
  quantity: number,
) => {
  const cart = await getOrCreateCart(userId);
  const item = cart.items.find((i) => String(i.product) === productId);
  if (!item) throw AppError.notFound("Cart item not found");

  const { product } = await loadProductForCart(productId);
  // also ensure same store still valid (should be)
  assertQuantityAvailable(product.stock, quantity, product.name);

  item.quantity = quantity;
  await cart.save();
  return shapeCart(cart);
};

export const removeCartItem = async (userId: string, productId: string) => {
  const cart = await getOrCreateCart(userId);
  const before = cart.items.length;
  const remaining = cart.items.filter((i) => String(i.product) !== productId);
  if (remaining.length === before) throw AppError.notFound("Cart item not found");
  cart.items.splice(0, cart.items.length, ...remaining);
  await cart.save();
  return shapeCart(cart);
};

export const clearCart = async (userId: string) => {
  const cart = await getOrCreateCart(userId);
  cart.items.splice(0, cart.items.length);
  await cart.save();
  return shapeCart(cart);
};
