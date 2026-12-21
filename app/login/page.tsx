
import Theme from "../theme";
import { Inter } from "next/font/google";
import { AlertCircle, ArrowUpRight } from "lucide-react";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
});

function DecorativeStar() {
  return (
    <svg
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden="true"
      className="h-[62px] w-[62px] text-[#C58469] sm:h-[72px] sm:w-[72px]"
    >
      <path
        d="M50 9V91M9 50H91M21 21L79 79M79 21L21 79"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

type LoginPageProps = {
  searchParams: Promise<{
    error?: string;
  }>;
};

export default async function LoginPage({
  searchParams,
}: LoginPageProps) {
  const { error } = await searchParams;

  // Display a clear message for authentication errors.
  const errorMessage =
    error === "unauthorized"
      ? {
          title: "Access denied",
          description:
            "This Google account doesn't have superadmin access. Please sign in with an authorized account.",
        }
      : error === "callback" || error === "oauth"
        ? {
            title: "Sign-in failed",
            description:
              "We couldn't complete Google sign-in. Please try again.",
          }
        : error === "session"
          ? {
              title: "Session error",
              description:
                "We couldn't verify your session. Please sign in again.",
            }
          : null;

  return (
    <main
      className={`${inter.className} flex min-h-dvh items-center justify-center bg-background px-5 py-8 text-foreground`}
    >
      <Theme />
      {/* LOGIN CARD */}
      <section className="relative w-full max-w-[510px] overflow-hidden rounded-[24px] border-2 border-[#111111] bg-card px-8 py-9 shadow-[6px_6px_0px_#111111] sm:px-10 sm:py-10">

        {/* DECORATIVE STAR */}
        <div className="pointer-events-none absolute right-8 top-8 opacity-45 sm:right-10 sm:top-10">
          <DecorativeStar />
        </div>

        {/* BRAND */}
        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#D08A68] text-[26px] text-foreground">
            ✳
          </div>

          <div>
            <p className="text-[20px] font-bold leading-tight tracking-[-0.045em]">
              NYC SideQuest
            </p>

            <p className="mt-1 text-[13px] font-medium text-muted">
              Superadmin workspace
            </p>
          </div>
        </div>

        {/* HEADING */}
        <div className="relative z-10 mt-9">
          <p className="mb-3 text-[12px] font-bold uppercase tracking-[0.18em] text-muted">
            Sign in
          </p>

          <h1 className="text-[39px] font-bold leading-tight tracking-[-0.055em] sm:text-[43px]">
            Prompt Chain Tool
          </h1>

          <div className="mt-4 h-[3px] w-12 rounded-full bg-[#C58469]" />
        </div>

        {/* AUTHENTICATION ERROR */}
        {errorMessage && (
          <div
            role="alert"
            className="relative z-10 mt-7 flex items-start gap-3 rounded-xl border border-[#C58469] bg-[#FFF5EA] px-4 py-3.5"
          >
            <AlertCircle
              size={19}
              strokeWidth={1.9}
              className="mt-0.5 shrink-0 text-[#A65B43]"
              aria-hidden="true"
            />

            <div>
              <p className="text-[13px] font-bold text-[#8D4836]">
                {errorMessage.title}
              </p>

              <p className="mt-1 text-[12px] leading-5 text-[#61483D]">
                {errorMessage.description}
              </p>
            </div>
          </div>
        )}

        {/* GOOGLE SIGN IN */}
        <form
          action="/auth/signin"
          method="POST"
          className={`relative z-10 ${
            errorMessage ? "mt-5" : "mt-7"
          }`}
        >
          <button
            type="submit"
            className="group flex w-full cursor-pointer items-center justify-between gap-4 rounded-xl bg-[#111111] px-5 py-4 text-[15px] font-semibold text-[#FFF8F0] transition-colors duration-200 hover:bg-[#352A25] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C58469]"
          >
            <span>Continue with Google</span>

            <ArrowUpRight
              size={20}
              strokeWidth={2}
              className="shrink-0 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
            />
          </button>
        </form>
      </section>
    </main>
  );
}
