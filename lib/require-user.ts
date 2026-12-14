import { redirect } from "next/navigation";
import { auth } from "./auth";

/** For server pages: returns the user id, or sends the visitor to /login. */
export async function requireUser(): Promise<string> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return session.user.id;
}
