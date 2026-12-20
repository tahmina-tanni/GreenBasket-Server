import { createApp } from "../app";
import { configureDNS, env } from "../config";
import { connectStripeTestDB } from "../config/stripeTestDb";

/**
 * Runs the API against the isolated `greenbasket_stripe_test` database for real Stripe Test Mode
 * checks. The server only starts listening after the database name has been verified.
 */
const start = async () => {
  configureDNS();
  await connectStripeTestDB(env.MONGODB_URI);
  createApp().listen(env.PORT, () => {
    console.log(`GreenBasket Stripe test server listening on port ${env.PORT}`);
  });
};

void start().catch((error) => {
  console.error("Stripe test server did not start.", error);
  process.exit(1);
});
