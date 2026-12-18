/**
 * Loads a small demo catalogue (categories, three stores with Store Managers, and products)
 * for local development and demos. It never runs in production and is safe to re-run:
 * existing records are matched by slug/email and updated, not duplicated.
 *
 *   DEMO_MANAGER_PASSWORD="..." npm run seed:demo
 *
 * The managers sign in with DEMO_MANAGER_PASSWORD (never printed). Product photos point at a
 * public demo image CDN (cdn.dummyjson.com); real products use Cloudinary uploads.
 */
import { Types } from "mongoose";
import { z } from "zod";
import { configureDNS, connectDB, disconnectDB, env } from "../config";
import { Category, Product, Store, User } from "../app/models";
import { passwordSchema } from "../app/modules/user/user.validation";
import { slugify } from "../app/utils/slugify";

const img = (name: string) => `https://cdn.dummyjson.com/product-images/groceries/${name}/1.webp`;

const CATEGORIES = [
  { name: "Fresh Fruits", description: "Seasonal and imported fruit, ripe and ready." },
  { name: "Vegetables", description: "Everyday vegetables and fresh greens." },
  { name: "Dairy & Eggs", description: "Milk, ice cream and farm eggs." },
  { name: "Meat & Fish", description: "Fresh cuts of meat, poultry and fish." },
  { name: "Pantry Staples", description: "Rice, oil, honey and cupboard essentials." },
  { name: "Beverages", description: "Juice, coffee, soft drinks and water." },
];

const STORES = [
  {
    key: "green-valley",
    name: "Green Valley Grocers",
    address: "House 12, Road 45, Gulshan 2",
    city: "Dhaka",
    phone: "+880 1711-000101",
    deliveryCharge: 60,
    description: "Neighbourhood grocer focused on fresh produce from nearby farms.",
    managerName: "Nadia Rahman",
  },
  {
    key: "daily-fresh",
    name: "Daily Fresh Mart",
    address: "Road 27, Dhanmondi",
    city: "Dhaka",
    phone: "+880 1811-000202",
    deliveryCharge: 50,
    description: "Everyday groceries, dairy and pantry staples at fair prices.",
    managerName: "Arif Hossain",
  },
  {
    key: "harbor-market",
    name: "Harbor Market",
    address: "Agrabad Commercial Area",
    city: "Chattogram",
    phone: "+880 1911-000303",
    deliveryCharge: 70,
    description: "Fresh fish, meat and imported goods from the port city.",
    managerName: "Farhana Chowdhury",
  },
] as const;

type StoreKey = (typeof STORES)[number]["key"];

interface DemoProduct {
  store: StoreKey;
  category: string;
  name: string;
  description: string;
  image: string;
  unit: "kg" | "g" | "litre" | "ml" | "piece" | "pack" | "dozen" | "bunch";
  unitQuantity: number;
  price: number;
  discountPrice?: number;
  stock: number;
  isFeatured?: boolean;
}

const PRODUCTS: DemoProduct[] = [
  {
    store: "green-valley",
    category: "Fresh Fruits",
    name: "Red Apples",
    description: "Crisp, sweet red apples, perfect for snacking and lunch boxes.",
    image: img("apple"),
    unit: "kg",
    unitQuantity: 1,
    price: 320,
    discountPrice: 280,
    stock: 60,
    isFeatured: true,
  },
  {
    store: "green-valley",
    category: "Fresh Fruits",
    name: "Golden Kiwi",
    description: "Juicy kiwi fruit packed with vitamin C and a tangy-sweet flavour.",
    image: img("kiwi"),
    unit: "pack",
    unitQuantity: 4,
    price: 260,
    stock: 25,
  },
  {
    store: "green-valley",
    category: "Fresh Fruits",
    name: "Fresh Strawberries",
    description: "Hand-picked strawberries, bright red and fragrant. Best within two days.",
    image: img("strawberry"),
    unit: "g",
    unitQuantity: 250,
    price: 450,
    discountPrice: 360,
    stock: 8,
    isFeatured: true,
  },
  {
    store: "green-valley",
    category: "Fresh Fruits",
    name: "Mulberries",
    description: "Seasonal mulberries with a deep, sweet flavour for desserts and smoothies.",
    image: img("mulberry"),
    unit: "g",
    unitQuantity: 200,
    price: 380,
    stock: 0,
  },
  {
    store: "green-valley",
    category: "Vegetables",
    name: "Cucumbers",
    description: "Cool and crunchy cucumbers for salads and raita.",
    image: img("cucumber"),
    unit: "kg",
    unitQuantity: 1,
    price: 80,
    stock: 90,
  },
  {
    store: "green-valley",
    category: "Vegetables",
    name: "Green Bell Pepper",
    description: "Firm green capsicum for stir-fries, pizzas and salads.",
    image: img("green-bell-pepper"),
    unit: "g",
    unitQuantity: 500,
    price: 140,
    discountPrice: 110,
    stock: 40,
  },
  {
    store: "green-valley",
    category: "Vegetables",
    name: "Green Chillies",
    description: "Fresh, fiery green chillies, an everyday kitchen essential.",
    image: img("green-chili-pepper"),
    unit: "g",
    unitQuantity: 250,
    price: 60,
    stock: 120,
    isFeatured: true,
  },
  {
    store: "daily-fresh",
    category: "Vegetables",
    name: "Potatoes",
    description: "All-purpose potatoes for curries, mash and fries.",
    image: img("potatoes"),
    unit: "kg",
    unitQuantity: 2,
    price: 110,
    stock: 200,
  },
  {
    store: "daily-fresh",
    category: "Vegetables",
    name: "Red Onions",
    description: "Pungent red onions that add depth to every dish.",
    image: img("red-onions"),
    unit: "kg",
    unitQuantity: 1,
    price: 95,
    discountPrice: 85,
    stock: 150,
  },
  {
    store: "daily-fresh",
    category: "Fresh Fruits",
    name: "Fresh Lemons",
    description: "Zesty lemons for juice, dressings and marinades.",
    image: img("lemon"),
    unit: "dozen",
    unitQuantity: 1,
    price: 120,
    stock: 6,
  },
  {
    store: "daily-fresh",
    category: "Dairy & Eggs",
    name: "Full Cream Milk",
    description: "Pasteurised full cream milk, rich and creamy for tea and cereal.",
    image: img("milk"),
    unit: "litre",
    unitQuantity: 1,
    price: 110,
    stock: 80,
    isFeatured: true,
  },
  {
    store: "daily-fresh",
    category: "Dairy & Eggs",
    name: "Farm Fresh Eggs",
    description: "Brown farm eggs from free-range hens, packed by the dozen.",
    image: img("eggs"),
    unit: "dozen",
    unitQuantity: 1,
    price: 165,
    discountPrice: 150,
    stock: 45,
  },
  {
    store: "daily-fresh",
    category: "Dairy & Eggs",
    name: "Vanilla Ice Cream",
    description: "Smooth vanilla ice cream made with real milk.",
    image: img("ice-cream"),
    unit: "ml",
    unitQuantity: 1000,
    price: 420,
    discountPrice: 340,
    stock: 18,
    isFeatured: true,
  },
  {
    store: "daily-fresh",
    category: "Pantry Staples",
    name: "Miniket Rice",
    description: "Premium miniket rice with long, fluffy grains.",
    image: img("rice"),
    unit: "kg",
    unitQuantity: 5,
    price: 420,
    stock: 70,
  },
  {
    store: "daily-fresh",
    category: "Pantry Staples",
    name: "Soybean Cooking Oil",
    description: "Fortified soybean oil for everyday cooking and frying.",
    image: img("cooking-oil"),
    unit: "litre",
    unitQuantity: 2,
    price: 360,
    discountPrice: 335,
    stock: 55,
  },
  {
    store: "daily-fresh",
    category: "Pantry Staples",
    name: "Natural Honey",
    description: "Pure natural honey from the Sundarbans, raw and unprocessed.",
    image: img("honey-jar"),
    unit: "g",
    unitQuantity: 500,
    price: 650,
    stock: 4,
    isFeatured: true,
  },
  {
    store: "harbor-market",
    category: "Meat & Fish",
    name: "Fish Steak",
    description: "Fresh fish steaks, cleaned and cut, ready for the pan.",
    image: img("fish-steak"),
    unit: "kg",
    unitQuantity: 1,
    price: 780,
    discountPrice: 690,
    stock: 20,
    isFeatured: true,
  },
  {
    store: "harbor-market",
    category: "Meat & Fish",
    name: "Chicken Breast",
    description: "Boneless chicken breast, trimmed and vacuum packed.",
    image: img("chicken-meat"),
    unit: "kg",
    unitQuantity: 1,
    price: 520,
    stock: 35,
  },
  {
    store: "harbor-market",
    category: "Meat & Fish",
    name: "Beef Steak",
    description: "Tender beef steak cuts, ideal for grilling or slow cooking.",
    image: img("beef-steak"),
    unit: "kg",
    unitQuantity: 1,
    price: 950,
    stock: 0,
  },
  {
    store: "harbor-market",
    category: "Beverages",
    name: "Orange Juice",
    description: "Chilled orange juice with no added sugar.",
    image: img("juice"),
    unit: "litre",
    unitQuantity: 1,
    price: 240,
    discountPrice: 199,
    stock: 40,
  },
  {
    store: "harbor-market",
    category: "Beverages",
    name: "Instant Coffee",
    description: "Rich instant coffee for a quick, smooth cup any time.",
    image: img("nescafe-coffee"),
    unit: "g",
    unitQuantity: 200,
    price: 690,
    stock: 9,
  },
  {
    store: "harbor-market",
    category: "Beverages",
    name: "Mineral Water",
    description: "Purified drinking water in a convenient bottle.",
    image: img("water"),
    unit: "litre",
    unitQuantity: 1.5,
    price: 35,
    stock: 300,
  },
  {
    store: "harbor-market",
    category: "Beverages",
    name: "Soft Drinks Pack",
    description: "Assorted fizzy soft drinks, perfect for parties.",
    image: img("soft-drinks"),
    unit: "pack",
    unitQuantity: 6,
    price: 480,
    discountPrice: 420,
    stock: 22,
  },
];

const input = z.object({ DEMO_MANAGER_PASSWORD: passwordSchema });

const run = async (): Promise<void> => {
  if (env.NODE_ENV === "production") {
    throw new Error("The demo seed never runs in production.");
  }
  const parsed = input.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      "Set DEMO_MANAGER_PASSWORD (at least 6 characters, with upper and lower case letters).",
    );
  }

  configureDNS();
  await connectDB();

  const categoryIds = new Map<string, Types.ObjectId>();
  for (const data of CATEGORIES) {
    const slug = slugify(data.name);
    const category =
      (await Category.findOne({ slug })) ?? new Category({ ...data, slug, isActive: true });
    category.set({ description: data.description });
    await category.save();
    categoryIds.set(data.name, category._id);
  }

  const stores = new Map<StoreKey, { id: Types.ObjectId; manager: Types.ObjectId }>();
  for (const data of STORES) {
    const email = `manager.${data.key}@example.com`;
    let manager = await User.findOne({ email });
    if (!manager) {
      manager = await User.create({
        name: data.managerName,
        email,
        password: parsed.data.DEMO_MANAGER_PASSWORD,
        role: "manager",
        status: "active",
        authProviders: ["credentials"],
      });
    }

    const slug = slugify(data.name);
    const { key: _key, managerName: _managerName, ...fields } = data;
    const store = (await Store.findOne({ slug })) ?? new Store({ ...fields, slug });
    store.set({ ...fields, status: "active" });
    if (!store.manager) store.manager = manager._id;
    await store.save();
    stores.set(data.key, { id: store._id, manager: store.manager ?? manager._id });
  }

  let created = 0;
  for (const data of PRODUCTS) {
    const store = stores.get(data.store)!;
    const slug = slugify(data.name);
    const existing = await Product.findOne({ store: store.id, slug });
    const product =
      existing ?? new Product({ store: store.id, slug, createdBy: store.manager, isActive: true });
    product.set({
      category: categoryIds.get(data.category),
      name: data.name,
      description: data.description,
      images: [data.image],
      unit: data.unit,
      unitQuantity: data.unitQuantity,
      price: data.price,
      discountPrice: data.discountPrice,
      stock: data.stock,
      isFeatured: data.isFeatured ?? false,
    });
    await product.save();
    if (!existing) created += 1;
  }

  console.log(
    `Demo catalogue ready: ${CATEGORIES.length} categories, ${STORES.length} stores, ${PRODUCTS.length} products (${created} new).`,
  );
  console.log("Store Manager logins: manager.<store-key>@example.com with DEMO_MANAGER_PASSWORD.");
};

run()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Demo seed failed.");
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
