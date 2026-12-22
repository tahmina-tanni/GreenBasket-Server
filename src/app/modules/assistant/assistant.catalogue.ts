import { PipelineStage, Types } from "mongoose";
import { escapeRegex } from "../../utils/query";
import { Category } from "../category/category.model";
import { Product, getAvailability } from "../product/product.model";
import type { ProductUnit } from "../product/product.model";
import { Store } from "../store/store.model";

const MAX_MATCHES = 40;
const MAX_CANDIDATES = 80;
const PER_CATEGORY = 10;
const MAX_KEYWORDS = 12;

const STOP_WORDS = new Set(
  (
    "the and for with that this what which when where how can could would should you your are was " +
    "have has had need want some any give get make show find buy please from about into like " +
    "than then them they our out use not but all also more most best good fresh cheap week weekly " +
    "day days list shopping suggest recommend recommendation product products item items grocery " +
    "groceries people person family alternative alternatives instead available unavailable stock " +
    "under below taka price cost much many there help explain difference between"
  ).split(" "),
);

/** The distinctive words of the customer's text, lightly singularised ("tomatoes" → "tomato"). */
export const keywords = (text: string): string[] => {
  const words = text.toLowerCase().match(/[\p{L}\p{M}]{3,}/gu) ?? [];
  const stems = words
    .filter((word) => !STOP_WORDS.has(word))
    .map((word) =>
      word
        .replace(/ies$/, "")
        .replace(/(ch|sh|o|x|ss)es$/, "$1")
        .replace(/([^s])s$/, "$1"),
    )
    .filter((word) => word.length >= 3);
  return [...new Set(stems)].slice(0, MAX_KEYWORDS);
};

export interface CatalogueEntry {
  id: string;
  ref: string;
  name: string;
  finalPrice: number;
  price: number;
  line: string;
}

interface CandidateRow {
  _id: Types.ObjectId;
  name: string;
  category: Types.ObjectId;
  store: Types.ObjectId;
  unit: ProductUnit;
  unitQuantity: number;
  price: number;
  finalPrice: number;
  stock: number;
  lowStockThreshold: number;
}

const CANDIDATE_FIELDS =
  "name category store unit unitQuantity price finalPrice stock lowStockThreshold";
const AVAILABILITY_LABEL = {
  in_stock: "in stock",
  low_stock: "low stock",
  out_of_stock: "OUT OF STOCK",
} as const;

/** Keeps catalogue text on one line so a product name cannot break the list's structure. */
const oneLine = (value: string) => value.replace(/[\s|]+/g, " ").trim();

/**
 * The part of the real, currently visible catalogue given to the model: products matching
 * the conversation (even when sold out, so the assistant can say so and offer something
 * else), in-stock products of the same categories, then a spread across all categories.
 */
export const findCandidates = async (text: string): Promise<CatalogueEntry[]> => {
  const [stores, categories] = await Promise.all([
    Store.find({ status: "active" }).select("name").lean(),
    Category.find({ isActive: true }).select("name").lean(),
  ]);
  const visible = {
    isActive: true,
    store: { $in: stores.map((s) => s._id) },
    category: { $in: categories.map((c) => c._id) },
  };

  // Matched from the start of a word: "oil" finds "Olive Oil" but not "boiled".
  const patterns = keywords(text).map(
    (word) => new RegExp(`(^|[^\\p{L}])${escapeRegex(word)}`, "iu"),
  );
  const namedCategories = categories.filter((c) => patterns.some((p) => p.test(c.name)));

  const matches: CandidateRow[] = patterns.length
    ? await Product.find({
        ...visible,
        $or: [
          { name: { $in: patterns } },
          { category: { $in: namedCategories.map((c) => c._id) } },
          { description: { $in: patterns } },
        ],
      })
        .select(CANDIDATE_FIELDS)
        .limit(200)
        .lean<CandidateRow[]>()
    : [];
  const score = (row: CandidateRow) =>
    patterns.filter((p) => p.test(row.name)).length * 10 + (row.stock > 0 ? 1 : 0);
  matches.sort((a, b) => score(b) - score(a));

  const spread = await Product.aggregate<{ _id: Types.ObjectId; rows: CandidateRow[] }>([
    { $match: { ...visible, stock: { $gt: 0 } } },
    {
      $group: {
        _id: "$category",
        rows: {
          $topN: {
            n: PER_CATEGORY,
            sortBy: { isFeatured: -1, createdAt: -1, _id: -1 },
            output: Object.fromEntries(
              ["_id", ...CANDIDATE_FIELDS.split(" ")].map((field) => [field, `$${field}`]),
            ),
          },
        },
      },
    },
    { $sort: { _id: 1 } },
  ] satisfies PipelineStage[]);

  // Categories of the matched products come first: they hold the likely alternatives.
  const matched = matches.slice(0, MAX_MATCHES);
  const relevant = new Set(matched.map((row) => String(row.category)));
  spread.sort((a, b) => Number(relevant.has(String(b._id))) - Number(relevant.has(String(a._id))));
  const related = spread.filter((g) => relevant.has(String(g._id))).flatMap((g) => g.rows);
  const others = spread.filter((g) => !relevant.has(String(g._id)));
  // One product per category at a time, so no category is crowded out by the size limit.
  const interleaved = Array.from({ length: PER_CATEGORY }, (_, i) =>
    others.flatMap((g) => g.rows[i] ?? []),
  ).flat();

  const unique = new Map<string, CandidateRow>();
  for (const row of [...matched, ...related, ...interleaved]) {
    if (unique.size >= MAX_CANDIDATES) break;
    if (!unique.has(String(row._id))) unique.set(String(row._id), row);
  }

  const storeNames = new Map(stores.map((s) => [String(s._id), s.name]));
  const categoryNames = new Map(categories.map((c) => [String(c._id), c.name]));
  return [...unique.values()].map((row, index) => {
    const ref = `P${index + 1}`;
    const price =
      row.finalPrice < row.price ? `${row.finalPrice} (was ${row.price})` : `${row.finalPrice}`;
    return {
      id: String(row._id),
      ref,
      name: row.name,
      finalPrice: row.finalPrice,
      price: row.price,
      line: [
        ref,
        oneLine(row.name),
        `${row.unitQuantity} ${row.unit}`,
        `BDT ${price}`,
        AVAILABILITY_LABEL[getAvailability(row.stock, row.lowStockThreshold)],
        oneLine(categoryNames.get(String(row.category)) ?? ""),
        oneLine(storeNames.get(String(row.store)) ?? ""),
      ].join(" | "),
    };
  });
};
