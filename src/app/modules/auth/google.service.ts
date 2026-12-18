import { OAuth2Client } from "google-auth-library";
import { env } from "../../../config";
import { AppError } from "../../errors/AppError";

export interface GoogleProfile {
  googleId: string;
  email: string;
  name: string;
  picture?: string;
}

let client: OAuth2Client | undefined;

export const isGoogleAuthConfigured = (): boolean => Boolean(env.GOOGLE_CLIENT_ID);

/**
 * Verifies a Google Identity Services ID token (signature, audience, expiry, issuer)
 * and returns the verified profile. Only verified Google emails are accepted.
 */
export const verifyGoogleIdToken = async (idToken: string): Promise<GoogleProfile> => {
  if (!env.GOOGLE_CLIENT_ID) {
    throw AppError.serviceUnavailable("Google sign-in is not configured on the server.");
  }
  client ??= new OAuth2Client(env.GOOGLE_CLIENT_ID);

  let payload;
  try {
    const ticket = await client.verifyIdToken({ idToken, audience: env.GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch {
    throw new AppError(401, "Google sign-in failed. Please try again.", "GOOGLE_TOKEN_INVALID");
  }

  if (!payload?.sub || !payload.email || payload.email_verified !== true) {
    throw new AppError(
      401,
      "Your Google account email is not verified.",
      "GOOGLE_EMAIL_UNVERIFIED",
    );
  }

  const name = (payload.name?.trim() || payload.email.split("@")[0]).slice(0, 60);

  return {
    googleId: payload.sub,
    email: payload.email.toLowerCase(),
    name: name.length >= 2 ? name : "GreenBasket User",
    picture: payload.picture,
  };
};
