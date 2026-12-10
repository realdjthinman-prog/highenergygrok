/**
 * follow-alerts: sends the email / web-push copies of follow alerts (migration 20261231100000_follow_alerts.sql).
 * The database decides WHO gets WHAT (he_private.alerts_tick, every 5 minutes); this function only delivers what is waiting.
 *
 * Routes (deployed with verify_jwt = false; nothing here needs a caller identity):
 *   POST /follow-alerts                 drain: alerts_claim -> Resend / Web Push -> alerts_report. Called by the tick (pg_net)
 *                                       only when something waits; a stray call just delivers what was already due.
 *   POST /follow-alerts/unsubscribe?t=  RFC 8058 one-click unsubscribe (List-Unsubscribe-Post), switches alert email off.
 *   GET  /follow-alerts/unsubscribe?t=  redirects to the site's /unsubscribe page (which asks the database itself).
 *
 * Env (Supabase function secrets):
 *   RESEND_API_KEY      optional; unset = emails are marked skipped (no_provider), nothing is sent
 *   ALERTS_FROM         optional, default "High Energy Events <alerts@highenergy.app>" (domain must be verified in Resend)
 *   ALERTS_REPLY_TO     optional
 *   VAPID_PRIVATE_KEY   optional; unset = pushes are marked skipped (no_vapid)
 *   VAPID_PUBLIC_KEY    optional, defaults to the key the app ships with (src/lib/pushSupport.js)
 *   VAPID_SUBJECT       optional, default "mailto:alerts@highenergy.app"
 *   SITE_URL            optional, default https://highenergy.app
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   set by Supabase
 */
import { sendWebPush, type Vapid } from "../_shared/webPush.ts";

export const DEFAULT_VAPID_PUBLIC_KEY = "BF9BQGmxHkvn1DGJQjHS7fdLpSp2N5TnPiSmKfiOhP-Gye_jb9k6JzOC29vbE9nF-QffufLSAwukV2rgKObGwgU";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Item = {
  id: number; event_id: string; title: string; body: string | null; url: string;
  email: string | null; unsubscribe_token: string | null; push: { endpoint: string; p256dh: string; auth: string }[] | null;
  email_pending: boolean; push_pending: boolean;
};
export type Result = {
  id: number; email?: string; email_error?: string; push?: string; push_error?: string;
  gone?: string[]; ok?: string[]; failed_endpoints?: string[];
};
type Deps = { fetch: typeof fetch; env: (k: string) => string | undefined; sleep?: (ms: number) => Promise<void> };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function emailFor(item: Item, opts: { from: string; replyTo?: string; site: string; supabaseUrl: string }) {
  const unsubPage = `${opts.site}/unsubscribe?t=${encodeURIComponent(item.unsubscribe_token || "")}`;
  const oneClick = `${opts.supabaseUrl}/functions/v1/follow-alerts/unsubscribe?t=${encodeURIComponent(item.unsubscribe_token || "")}`;
  const body = item.body || "";
  const html = `<!doctype html><html><body style="margin:0;background:#080808;color:#f5f5f5;font-family:Inter,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#141414;border-radius:16px" cellpadding="0" cellspacing="0"><tr><td style="padding:24px">
<p style="margin:0 0 6px;color:#f5b400;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase">High Energy Events</p>
<h1 style="margin:0 0 10px;font-size:20px;line-height:1.35;color:#ffffff">${esc(item.title)}</h1>
<p style="margin:0 0 20px;color:#b3b3b3;font-size:14px">${esc(body)}</p>
<a href="${esc(item.url)}" style="display:inline-block;background:#f5b400;color:#080808;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:999px">See the event</a>
</td></tr></table>
<p style="margin:16px 0 0;color:#8a8a8a;font-size:12px;max-width:520px">You get these because you follow DJs, venues or promoters on highenergy.app.
<a href="${esc(unsubPage)}" style="color:#b3b3b3">Turn off alert emails</a> · <a href="${esc(opts.site)}/profile" style="color:#b3b3b3">Notification settings</a></p>
</td></tr></table></body></html>`;
  const text = `${item.title}\n\n${body}\n\nSee the event: ${item.url}\n\nTurn off alert emails: ${unsubPage}\n`;
  return {
    from: opts.from,
    to: [item.email!],
    subject: item.title.slice(0, 150),
    html,
    text,
    ...(opts.replyTo ? { reply_to: opts.replyTo } : {}),
    headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    tags: [{ name: "kind", value: "follow_alert" }],
  };
}

export function pushPayload(item: Item) {
  return { title: "High Energy Events", body: item.title, url: item.url, tag: `event-${item.event_id}` };
}

/** One delivery: email + push. Pure apart from the injected fetch. */
export async function deliver(item: Item, deps: Deps): Promise<Result> {
  const env = deps.env;
  const r: Result = { id: item.id };
  const site = (env("SITE_URL") || "https://highenergy.app").replace(/\/$/, "");
  if (item.email_pending) {
    const key = env("RESEND_API_KEY");
    if (!item.email || !item.unsubscribe_token) { r.email = "skipped"; r.email_error = "email_off"; }
    else if (!key) { r.email = "skipped"; r.email_error = "no_provider"; }
    else {
      try {
        const res = await deps.fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `follow-alert-${item.id}` },
          body: JSON.stringify(emailFor(item, {
            from: env("ALERTS_FROM") || "High Energy Events <alerts@highenergy.app>",
            replyTo: env("ALERTS_REPLY_TO") || undefined, site, supabaseUrl: (env("SUPABASE_URL") || "").replace(/\/$/, ""),
          })),
        });
        const txt = await res.text().catch(() => "");
        if (res.ok) r.email = "sent";
        else if (res.status === 429 || res.status >= 500) { r.email = "retry"; r.email_error = `resend ${res.status}`; }
        else { r.email = "failed"; r.email_error = `resend ${res.status}: ${txt.slice(0, 200)}`; }
      } catch (e) { r.email = "retry"; r.email_error = `resend: ${String((e as Error)?.message || e).slice(0, 200)}`; }
    }
  }
  if (item.push_pending) {
    const priv = env("VAPID_PRIVATE_KEY");
    const subs = item.push || [];
    if (!subs.length) { r.push = "skipped"; r.push_error = "no_devices"; }
    else if (!priv) { r.push = "skipped"; r.push_error = "no_vapid"; }
    else {
      const vapid: Vapid = { publicKey: env("VAPID_PUBLIC_KEY") || DEFAULT_VAPID_PUBLIC_KEY, privateKey: priv, subject: env("VAPID_SUBJECT") || "mailto:alerts@highenergy.app" };
      r.ok = []; r.gone = []; r.failed_endpoints = [];
      let retry = false; const errs: string[] = [];
      for (const s of subs) {
        try {
          const status = await sendWebPush(deps.fetch, s, pushPayload(item), vapid, { topic: `e${item.event_id.replace(/-/g, "").slice(0, 30)}` });
          if (status >= 200 && status < 300) r.ok.push(s.endpoint);
          else if (status === 404 || status === 410) r.gone.push(s.endpoint);
          else { r.failed_endpoints.push(s.endpoint); errs.push(String(status)); if (status === 429 || status >= 500) retry = true; }
        } catch (e) { r.failed_endpoints.push(s.endpoint); errs.push(String((e as Error)?.message || e).slice(0, 80)); }
      }
      r.push = r.ok.length ? "sent" : retry ? "retry" : "failed";
      if (errs.length) r.push_error = errs.join(", ").slice(0, 300);
    }
  }
  return r;
}

export function createHandler(deps: Deps) {
  const env = deps.env;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((res) => setTimeout(res, ms)));
  const rpc = async (fn: string, args: unknown) => {
    const url = (env("SUPABASE_URL") || "").replace(/\/$/, "");
    const key = env("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!url || !key) throw new Error("service role not configured");
    const res = await deps.fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const txt = await res.text();
    if (!res.ok) throw new Error(`${fn}: ${res.status} ${txt.slice(0, 200)}`);
    return txt ? JSON.parse(txt) : null;
  };
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const site = (env("SITE_URL") || "https://highenergy.app").replace(/\/$/, "");
    if (/\/unsubscribe\/?$/.test(url.pathname)) {
      const t = url.searchParams.get("t") || "";
      if (req.method === "GET") return new Response(null, { status: 302, headers: { Location: `${site}/unsubscribe?t=${encodeURIComponent(t)}` } });
      if (req.method !== "POST") return json(405, { error: "method" });
      if (!UUID.test(t)) return json(400, { error: "bad token" });
      try {
        const ok = await rpc("alerts_unsubscribe", { p_token: t });
        return json(200, { unsubscribed: ok === true });
      } catch { return json(503, { error: "unavailable" }); }
    }
    if (req.method !== "POST") return json(405, { error: "method" });
    let sent = 0, items = 0;
    try {
      for (let round = 0; round < 3; round++) {
        const batch: Item[] = await rpc("alerts_claim", { p_limit: 40 }) || [];
        if (!batch.length) break;
        const results: Result[] = [];
        for (const item of batch) {
          const r = await deliver(item, deps);
          results.push(r);
          items++;
          if (r.email === "sent") { sent++; await sleep(550); }      // Resend: stay under 2 requests / second
        }
        await rpc("alerts_report", { p_results: results });
      }
    } catch (e) {
      return json(500, { error: String((e as Error)?.message || e).slice(0, 200), items, emails_sent: sent });
    }
    return json(200, { items, emails_sent: sent });
  };
}
