import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { createServerClient } from "@supabase/ssr";
import { NextRequest } from "next/server.js";

// Load the real route handlers with a request-local Supabase client and no network.
let client;
export const createClient = async () => client;

test("a rejected Google login clears only the tool session and allows a superadmin retry", async t => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@/lib/supabase-server") return { url: import.meta.url, shortCircuit: true };
      if (specifier === "@/lib/access") return { url: new URL("./lib/access.ts", import.meta.url).href, shortCircuit: true };
      return next(specifier === "next/server" ? "next/server.js" : specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const { POST } = await import("./app/auth/signin/route.ts");
  const { GET } = await import("./app/auth/callback/route.ts");

  for (const [origin, logoutStatus] of [["https://tool.example.test", 204], ["http://localhost:3003", 500]]) {
    const jar = new Map([["other-app-auth", "unrelated"]]);
    const logouts = [];
    const profiles = [];
    let account;
    let challenge;
    function requestClient() {
      return createServerClient("https://project.example.test", "test-only", {
        cookieOptions: { name: "sidequest-chain-auth" },
        cookies: {
          getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
          setAll: changes => {
            for (const { name, value, options } of changes) {
              if (options.maxAge === 0) jar.delete(name);
              else jar.set(name, value);
            }
          },
        },
        global: { fetch: async (input, init) => {
          const url = new URL(input);
          switch (url.pathname) {
            case "/auth/v1/token":
              account = JSON.parse(init.body).auth_code;
              // Exercise split cookies as well as ordinary single-cookie sessions.
              return Response.json({ user: { id: account, user_metadata: { bio: "x".repeat(logoutStatus === 500 ? 4000 : 0) } }, access_token: "test-" + account,
                refresh_token: "test-refresh", expires_in: 3600, token_type: "bearer" });
            case "/auth/v1/user":
              return Response.json({ id: account });
            case "/rest/v1/profiles":
              profiles.push(url.searchParams.get("id"));
              return Response.json({ is_superadmin: account === "admin" });
            case "/auth/v1/logout":
              logouts.push(url.searchParams.get("scope"));
              return new Response(null, { status: logoutStatus });
            default:
              throw new Error("Unexpected request");
          }
        } },
      });
    }

    for (const identity of ["ordinary", "admin"]) {
      client = requestClient();
      const redirect = await POST(new NextRequest(origin + "/auth/signin", { method: "POST" }));
      const params = new URL(redirect.headers.get("location")).searchParams;
      assert.equal(params.get("provider"), "google");
      assert.equal(params.get("redirect_to"), origin + "/auth/callback");
      assert.equal(params.get("prompt"), "select_account");
      assert.ok(params.get("code_challenge"));
      assert.notEqual(params.get("code_challenge"), challenge);
      challenge = params.get("code_challenge");
      client = requestClient();
      const result = await GET(new NextRequest(origin + "/auth/callback?code=" + identity));
      assert.equal(result.headers.get("location"), origin + (identity === "admin" ? "/" : "/login?error=unauthorized"));
      assert.equal(jar.get("other-app-auth"), "unrelated");
      const sessionCookies = [...jar.keys()].filter(name => /^sidequest-chain-auth(?:\.\d+)?$/.test(name));
      if (identity === "ordinary") assert.deepEqual(sessionCookies, []);
      else assert.ok(sessionCookies.length >= (logoutStatus === 500 ? 2 : 1));
      assert.deepEqual(logouts, ["local"]);
    }
    assert.deepEqual(profiles, ["eq.ordinary", "eq.admin"]);
  }
});
