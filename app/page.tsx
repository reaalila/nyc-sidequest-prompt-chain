import { redirect } from "next/navigation";
import { LogOut, Route } from "lucide-react";
import { createClient } from "@/lib/supabase-server";
import { getAccess } from "@/lib/access";

export default async function Home() {
  const access = await getAccess(await createClient());
  if (access.status === 401) redirect("/login");
  if (access.status === 403) redirect("/login?error=unauthorized");

  return (
    <main className="mx-auto grid min-h-dvh max-w-3xl place-content-center px-5">
      <section className="rounded-3xl border-2 border-black bg-card p-7 shadow-[6px_6px_0_#111] sm:p-12">
        <div className="flex items-center gap-3 text-xl font-bold tracking-tight">
          <span className="rounded-xl bg-[#d08a68] px-3 py-1 text-3xl text-black">✳</span>
          NYC SideQuest
        </div>
        <Route className="mt-12 text-[#b56b4d]" size={36} aria-hidden />
        <h1 className="mt-4 text-4xl font-bold tracking-tighter sm:text-6xl">Prompt Chain Tool</h1>
        <p className="mt-4 text-muted">A workspace for designing and testing prompts that turn New York City stops into SideQuest itineraries.</p>
        <footer className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-foreground/25 pt-6 text-sm">
          <span className="break-all">{access.user.email}</span>
          <form method="post" action="/auth/signout">
            <button className="flex items-center gap-2 rounded-xl bg-[#111] px-4 py-3 font-semibold text-white hover:bg-[#352a25]">
              Sign out <LogOut size={16} />
            </button>
          </form>
        </footer>
      </section>
    </main>
  );
}
