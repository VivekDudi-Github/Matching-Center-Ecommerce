import { authOptions } from "../lib/authOptions";
import { getServerSession } from "next-auth";


export async function requireUser() {
  const session = await getServerSession(authOptions);
  console.log("session in auth1", session);
  if (!session?.user?.id) throw new Error("UNAUTHORIZED");
  return session.user;
}

export async function requireAdmin() {
  const user = await requireUser();
  console.log("user", user);
  if (user.role !== "ADMIN") throw new Error("FORBIDDEN");
  return user;
}