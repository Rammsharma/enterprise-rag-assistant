import { redirect } from "next/navigation";
import { auth, enabledProviders, signIn } from "@/lib/auth";
import { Logo } from "@/components/Nav";

const features = [
  { title: "Hybrid search", text: "Meaning-based vector search plus BM25 keyword search, fused with RRF." },
  { title: "Cross-encoder reranking", text: "A second model re-reads every candidate and keeps the best five." },
  { title: "Cited, streamed answers", text: "Every claim links to the exact page, highlighted in the PDF." },
  { title: "Measured, not guessed", text: "A public dashboard shows retrieval quality and latency." },
];

const providerLabels: Record<string, string> = {
  google: "Continue with Google",
  github: "Continue with GitHub",
  guest: "Continue as guest",
};

export default async function LoginPage() {
  const session = await auth();
  if (session?.user) redirect("/chat");

  return (
    <main className="mx-auto grid min-h-screen max-w-6xl items-center gap-12 px-6 py-12 lg:grid-cols-2">
      <section>
        <Logo />
        <h1 className="mt-8 text-4xl font-semibold leading-tight tracking-tight text-white sm:text-5xl">
          Ask your documents.
          <br />
          <span className="bg-gradient-to-r from-sky-400 to-indigo-400 bg-clip-text text-transparent">
            Get answers with proof.
          </span>
        </h1>
        <p className="mt-4 max-w-md text-slate-400">
          Upload PDFs or search the shared library. Answers stream in live, show each step the agent takes, and
          cite the page they came from.
        </p>
        <ul className="mt-8 grid gap-3 sm:grid-cols-2">
          {features.map((f) => (
            <li key={f.title} className="panel p-4">
              <p className="text-sm font-medium text-slate-100">{f.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">{f.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="panel mx-auto w-full max-w-sm p-8">
        <h2 className="text-xl font-semibold text-white">Sign in</h2>
        <p className="mt-1 text-sm text-slate-400">No password needed.</p>
        <div className="mt-6 space-y-3">
          {enabledProviders.map((id) => (
            <form
              key={id}
              action={async () => {
                "use server";
                await signIn(id, { redirectTo: "/chat" });
              }}
            >
              <button
                className={`w-full rounded-lg px-4 py-2.5 text-sm font-medium transition ${
                  id === "guest"
                    ? "border border-slate-700 text-slate-200 hover:bg-slate-800"
                    : "bg-white text-slate-900 hover:bg-slate-200"
                }`}
              >
                {providerLabels[id] ?? `Continue with ${id}`}
              </button>
            </form>
          ))}
          {enabledProviders.length === 0 && (
            <p className="text-sm text-amber-300">
              No sign-in method is configured. Set ALLOW_GUEST=true or add Google/GitHub keys in .env.local.
            </p>
          )}
        </div>
        <p className="mt-6 text-xs leading-relaxed text-slate-500">
          Guest sessions are private: other users never see your uploads or chats.
        </p>
      </section>
    </main>
  );
}
