import { Types } from "mongoose";
import { AppError } from "../../errors/AppError";
import { env } from "../../../config";
import { Product } from "../product/product.model";

const sslczBase = () =>
  env.SSLCOMMERZ_IS_LIVE ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com";

export function ensureSSLCommerzConfigured() {
  const missing: string[] = [];
  if (!env.SSLCOMMERZ_STORE_ID) missing.push("SSLCOMMERZ_STORE_ID");
  if (!env.SSLCOMMERZ_STORE_PASSWORD) missing.push("SSLCOMMERZ_STORE_PASSWORD");
  if (missing.length) {
    throw AppError.serviceUnavailable(
      `SSLCommerz is not configured. Missing: ${missing.join(", ")}. Use Cash on Delivery or configure sandbox credentials.`,
    );
  }
}

type SSLCommerzInitResponse = {
  status?: string;
  GatewayPageURL?: string;
  sessionkey?: string;
  failedreason?: string;
};

export type SSLCommerzValidationResponse = Record<string, unknown> & {
  status?: string;
  tran_id?: string;
  amount?: string | number;
  currency?: string;
};

export async function initiateSSLCommerzSession(params: {
  transactionId: string;
  total: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerAddress: string;
  productName: string;
  storeName: string;
}) {
  ensureSSLCommerzConfigured();
  const body = new URLSearchParams();
  body.set("store_id", env.SSLCOMMERZ_STORE_ID || "");
  body.set("store_passwd", env.SSLCOMMERZ_STORE_PASSWORD || "");
  body.set("total_amount", params.total.toFixed(2));
  body.set("currency", "BDT");
  body.set("tran_id", params.transactionId);
  body.set("success_url", env.SSLCOMMERZ_SUCCESS_URL || "");
  body.set("fail_url", env.SSLCOMMERZ_FAIL_URL || "");
  body.set("cancel_url", env.SSLCOMMERZ_CANCEL_URL || "");
  body.set("ipn_url", env.SSLCOMMERZ_IPN_URL || "");
  body.set("product_name", params.productName.slice(0, 255));
  body.set("product_category", "Grocery");
  body.set("product_profile", "general");
  body.set("cus_name", params.customerName.slice(0, 50));
  body.set("cus_email", params.customerEmail);
  body.set("cus_add1", params.customerAddress.slice(0, 50));
  body.set("cus_city", "Dhaka");
  body.set("cus_country", "Bangladesh");
  body.set("cus_phone", params.customerPhone.slice(0, 20));
  body.set("shipping_method", "YES");
  body.set("ship_name", params.customerName.slice(0, 50));
  body.set("ship_add1", params.customerAddress.slice(0, 50));
  body.set("ship_city", "Dhaka");
  body.set("ship_country", "Bangladesh");

  const res = await fetch(`${sslczBase()}/gwprocess/v4/api.php`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = (await res.json().catch(() => null)) as SSLCommerzInitResponse | null;
  if (!res.ok || !data || data.status !== "SUCCESS" || !data.GatewayPageURL) {
    throw AppError.serviceUnavailable(
      `Failed to initiate SSLCommerz payment session${data?.failedreason ? `: ${data.failedreason}` : ""}`,
    );
  }
  return {
    gatewayUrl: String(data.GatewayPageURL),
    sessionKey: data.sessionkey ? String(data.sessionkey) : undefined,
  };
}

export async function validateSSLCommerzTransaction(valId: string, _transactionId: string) {
  ensureSSLCommerzConfigured();
  const url = `${sslczBase()}/validator/api/validationserverAPI.php?val_id=${encodeURIComponent(valId)}&store_id=${encodeURIComponent(env.SSLCOMMERZ_STORE_ID || "")}&store_passwd=${encodeURIComponent(env.SSLCOMMERZ_STORE_PASSWORD || "")}&format=json`;
  const res = await fetch(url);
  const data = (await res.json().catch(() => null)) as SSLCommerzValidationResponse | null;
  if (!res.ok || !data) {
    throw AppError.serviceUnavailable("Unable to verify payment with SSLCommerz");
  }
  return data;
}

export async function restoreStockForOrderItems(
  items: Array<{ product: Types.ObjectId | string; quantity: number }>,
) {
  await Promise.all(
    (items || []).map((item) =>
      Product.updateOne({ _id: item.product }, { $inc: { stock: item.quantity } }),
    ),
  );
}
