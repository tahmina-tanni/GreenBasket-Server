import Stripe from "stripe";
import { env } from "../../../config";
import { AppError } from "../../errors/AppError";
import { PAYMENT_CURRENCIES, type PaymentCurrency } from "../order/order.constant";

let stripeClient: Stripe | null = null;

export const getStripeCurrency = (): PaymentCurrency => env.STRIPE_CURRENCY as PaymentCurrency;

/**
 * Names only: secret values are never included in the result, responses, or logs.
 * Live secret keys are rejected so a stray production key cannot be used by mistake.
 */
export const stripeConfigIssues = (): string[] => {
  const issues: string[] = [];

  if (!env.STRIPE_SECRET_KEY) {
    issues.push("STRIPE_SECRET_KEY");
  } else if (!env.STRIPE_SECRET_KEY.startsWith("sk_test_")) {
    issues.push("STRIPE_SECRET_KEY must be a Stripe Test Mode secret key");
  }

  if (!env.STRIPE_WEBHOOK_SECRET) {
    issues.push("STRIPE_WEBHOOK_SECRET");
  } else if (!env.STRIPE_WEBHOOK_SECRET.startsWith("whsec_")) {
    issues.push("STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret");
  }

  if (!PAYMENT_CURRENCIES.includes(getStripeCurrency())) {
    issues.push(`STRIPE_CURRENCY must be one of ${PAYMENT_CURRENCIES.join(", ")}`);
  }

  return issues;
};

export const isStripeConfigured = () => stripeConfigIssues().length === 0;

export const ensureStripeConfigured = () => {
  const issues = stripeConfigIssues();
  if (issues.length) {
    throw AppError.serviceUnavailable(
      `Stripe Test Mode is not configured. Missing or invalid: ${issues.join(", ")}. Use Cash on Delivery or configure Stripe Test Mode.`,
    );
  }
};

export const getStripeClient = (): Stripe => {
  ensureStripeConfigured();
  const secret = env.STRIPE_SECRET_KEY;
  if (!secret) {
    // ensureStripeConfigured() already threw; this keeps the type narrow without asserting.
    throw AppError.serviceUnavailable("Stripe Test Mode is not configured.");
  }
  if (!stripeClient) {
    stripeClient = new Stripe(secret, { typescript: true });
  }
  return stripeClient;
};

/** Only used by tests that need a fresh client after changing the environment. */
export const resetStripeClientForTests = () => {
  stripeClient = null;
};
