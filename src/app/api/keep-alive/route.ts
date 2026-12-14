/**
 * Keep-alive for the Supabase database (free projects pause after 7 days
 * without activity). Called once a day by the Vercel cron in vercel.json.
 * It runs public.keep_alive(), which only updates one timestamp row.
 * If a CRON_SECRET environment variable is set on Vercel, only Vercel's cron
 * (which sends it as a Bearer token) may call this route.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return Response.json({ ok: false, error: "Supabase is not configured" }, { status: 500 });

  const res = await fetch(`${url}/rest/v1/rpc/keep_alive`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ p_source: "vercel-cron" }),
    cache: "no-store",
  });
  const body = await res.text();
  return Response.json({ ok: res.ok, status: res.status, lastPing: res.ok ? JSON.parse(body) : undefined }, { status: res.ok ? 200 : 502 });
}
