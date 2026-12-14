import Link from "next/link";
import { auth, signOut } from "@/lib/auth";

const links = [
  { href: "/chat", label: "Chat" },
  { href: "/upload", label: "Documents" },
  { href: "/dashboard", label: "Metrics" },
];

export function Logo() {
  return (
    <span className="flex items-center gap-2 font-semibold tracking-tight text-slate-100">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-sky-400 to-indigo-500 text-xs font-bold text-slate-950">
        R
      </span>
      RAG Assistant
    </span>
  );
}

export async function Nav({ active }: { active?: string }) {
  const session = await auth();
  return (
    <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/70 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4">
        <Link href="/chat">
          <Logo />
        </Link>
        <nav className="flex gap-1 text-sm">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={`rounded-md px-3 py-1.5 transition ${
                active === l.href ? "bg-slate-800 text-white" : "text-slate-400 hover:text-slate-100"
              }`}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          {session?.user ? (
            <>
              <span className="hidden text-slate-400 sm:inline">{session.user.name ?? session.user.email}</span>
              <form
                action={async () => {
                  "use server";
                  await signOut({ redirectTo: "/login" });
                }}
              >
                <button className="rounded-md border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800">
                  Sign out
                </button>
              </form>
            </>
          ) : (
            <Link href="/login" className="rounded-md bg-sky-500 px-3 py-1.5 font-medium text-slate-950">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
