import NextAuth from "next-auth";
import type { Provider } from "next-auth/providers";
import Google from "next-auth/providers/google";
import GitHub from "next-auth/providers/github";
import Credentials from "next-auth/providers/credentials";
import { MongoDBAdapter } from "@auth/mongodb-adapter";
import { getClient } from "./mongo";

/**
 * Auth.js (NextAuth v5).
 * - Google / GitHub OAuth: we never see or store passwords.
 * - Optional "guest" login so recruiters can try the demo without an account.
 * - Users and linked accounts are stored in MongoDB by the adapter; the session
 *   itself is a signed, encrypted JWT cookie (required for the guest login).
 */

export const guestEnabled = process.env.ALLOW_GUEST !== "false";

const providers: Provider[] = [];
if (process.env.AUTH_GOOGLE_ID) providers.push(Google);
if (process.env.AUTH_GITHUB_ID) providers.push(GitHub);
if (guestEnabled) {
  providers.push(
    Credentials({
      id: "guest",
      name: "Guest",
      credentials: {},
      // Every guest sign-in gets a fresh, private id, so guests never see each other's uploads.
      authorize: async () => ({ id: `guest-${crypto.randomUUID()}`, name: "Guest" }),
    }),
  );
}

/**
 * Provider ids for the login buttons, listed explicitly. (Reading `p.id` off the
 * provider objects is wrong: Credentials({ id: "guest" }) keeps "credentials" as
 * its top-level id and stores "guest" in `options`, so the button signed in with
 * a provider that doesn't exist.)
 */
export const enabledProviders: string[] = [
  ...(process.env.AUTH_GOOGLE_ID ? ["google"] : []),
  ...(process.env.AUTH_GITHUB_ID ? ["github"] : []),
  ...(guestEnabled ? ["guest"] : []),
];

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: MongoDBAdapter(() => getClient(), { databaseName: process.env.MONGODB_DB || "rag_assistant" }),
  providers,
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  trustHost: true,
  callbacks: {
    session({ session, token }) {
      if (session.user && token.sub) session.user.id = token.sub;
      return session;
    },
  },
});

/** Returns the signed-in user's id, or null. Every API route calls this first. */
export async function currentUserId(): Promise<string | null> {
  const session = await auth();
  return session?.user?.id ?? null;
}
