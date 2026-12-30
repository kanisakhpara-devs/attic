import { AuthorizationError, CimdFetchError, type ConsentDescription, type OAuthHelpers, OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { Repo } from "../../core/github";
import { createServer } from "./tools";

interface Vars {
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  LOGINS: RateLimit;
  GITHUB_TOKEN: string; // secret
  ATTIC_PASSWORD: string; // secret
  GITHUB_REPO: string;
  MCP_RESOURCE: string;
  TIMEZONE: string;
}
const vars = env as unknown as Vars;
const LOCAL = ["localhost", "127.0.0.1"];
const home = new URL(vars.MCP_RESOURCE).hostname;

const day = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: vars.TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const mcp = createMcpHandler(() => createServer(new Repo(vars.GITHUB_REPO, vars.GITHUB_TOKEN), day), {
  allowedHostnames: [home], allowedOriginHostnames: ["claude.ai", "claude.com", home],
});

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const digest = (s: string) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
async function isPassword(given: string) {
  const [a, b] = await Promise.all([digest(given), digest(vars.ATTIC_PASSWORD)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/** Access may only be sent to Claude, even with the right password. Local addresses count only while testing locally. */
function allowed(d: ConsentDescription) {
  const host = d.redirectHost.replace(/:\d+$/, "");
  return ["claude.ai", "claude.com"].includes(host) || (LOCAL.includes(home) && LOCAL.includes(host));
}

function page(body: string, status = 200, headers = new Headers()) {
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Attic</title>
<style>:root{color-scheme:light dark;font:16px/1.5 system-ui}body{max-width:360px;margin:12vh auto;padding:0 20px}input,button{font:inherit;padding:8px 12px;border-radius:6px;border:1px solid #8886}input{width:100%;box-sizing:border-box;margin:4px 0 16px}.go{background:#2563b8;color:#fff}</style>
<h1>Attic</h1>${body}</html>`, { status, headers });
}
const form = (d: ConsentDescription, handle: string) => `<p>Let <strong>${escape(d.clientName)}</strong> read and change your notes? Access goes to <strong>${escape(d.redirectHost)}</strong>.</p>
<form method="post"><input type="hidden" name="handle" value="${escape(handle)}">
<label>Connector password<input name="password" type="password" autocomplete="current-password" autofocus></label>
<button class="go" name="decision" value="approve">Allow</button> <button name="decision" value="deny">Cancel</button></form>`;
const onlyClaude = () => page("<p>Only Claude can connect to Attic.</p>", 403);

async function authorize(request: Request): Promise<Response> {
  const oauth = vars.OAUTH_PROVIDER;
  if ((vars.ATTIC_PASSWORD ?? "").length < 16) return page("<p>Set ATTIC_PASSWORD to at least 16 characters first.</p>", 503);
  if (request.method === "GET") {
    const auth = await oauth.parseAuthRequest(request), details = await oauth.describeConsent(auth);
    if (!allowed(details)) return onlyClaude();
    const consent = await oauth.beginConsent(auth);
    return page(form(details, consent.handle), 200, consent.headers);
  }
  if (request.method !== "POST") return new Response(null, { status: 405 });

  const data = await request.formData(), handle = String(data.get("handle"));
  if (data.get("decision") !== "approve") return new Response(null, { status: 302, headers: (await oauth.denyConsent(request, handle)).headers });
  // Counted for everyone together, because an attacker can change address.
  if (!(await vars.LOGINS.limit({ key: "login" })).success) return page("<p role=\"alert\">Too many tries. Wait a minute, then go back and try again.</p>", 429);
  if (!(await isPassword(String(data.get("password"))))) return page("<p role=\"alert\">That's not the password. Go back and try again.</p>", 401);
  const approved = await oauth.approveConsent(request, handle);
  if (!allowed(await oauth.describeConsent(approved.request))) return onlyClaude();
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request, userId: "owner", metadata: {}, scope: approved.request.scope, props: {},
  });
  approved.headers.set("location", redirectTo);
  return new Response(null, { status: 302, headers: approved.headers });
}

export default new OAuthProvider<Vars>({
  apiRoute: "/mcp",
  apiHandler: { fetch: (request: Request, e: Vars, ctx: ExecutionContext) => mcp(request, e, ctx) },
  defaultHandler: {
    async fetch(request: Request) {
      if (new URL(request.url).pathname !== "/authorize") return new Response("Attic connector", { status: 404 });
      try { return await authorize(request); }
      catch (e) {
        if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
        if (e instanceof AuthorizationError) return page(`<p>${escape(e.description)}</p>`, 400);
        if (e instanceof CimdFetchError) return page("<p>This app could not be verified.</p>", 400);
        throw e;
      }
    },
  },
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/oauth/token",
  clientRegistrationEndpoint: "/oauth/register",
  clientIdMetadataDocumentEnabled: true,
  scopesSupported: ["attic", "offline_access"],
  requiredScopes: ["attic"],
  resourceMetadata: { resource: vars.MCP_RESOURCE },
});
