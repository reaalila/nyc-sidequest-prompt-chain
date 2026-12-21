import { getAccess } from "@/lib/access";

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase-server";

export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const code = request.nextUrl.searchParams.get("code");

  // Step 1: Check that Google returned an authorization code.
  if (!code) {
    return NextResponse.redirect(
      new URL("/login?error=callback", origin)
    );
  }

  const supabase = await createClient();

  // Step 2: Exchange the code for a Supabase session.
  const { error: sessionError } =
    await supabase.auth.exchangeCodeForSession(code);

  if (sessionError) {

    return NextResponse.redirect(
      new URL("/login?error=callback", origin)
    );
  }

  const access = await getAccess(supabase);
  if (access.status !== 200) {
    await supabase.auth.signOut({ scope: "local" });
    const reason = access.status === 401 ? "session" : "unauthorized";
    return NextResponse.redirect(new URL("/login?error=" + reason, origin));
  }
  return NextResponse.redirect(new URL("/", origin));
}
