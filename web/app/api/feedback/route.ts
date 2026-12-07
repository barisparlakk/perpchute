import { NextResponse, type NextRequest } from "next/server";

// Feedback → the team's Telegram chat, through the same bot the rescuer uses (issue #35, P1).
// The token lives only in server env (TELEGRAM_BOT_TOKEN); it is never sent to the browser, logged or echoed in errors.
// Abuse protection without a database: a honeypot field, length checks, a 4 KB body cap and 3 messages per IP per 10 min.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4096;
const WINDOW_MS = 10 * 60 * 1000;
const PER_WINDOW = 3;
const SOURCES = new Set(["X", "Hackathon", "Friend", "Other"]);
const TRADER = new Set(["yes", "no"]);

// Per-instance memory: good enough for a hackathon form; a cold start resets it.
const hits = new Map<string, number[]>();

function rateLimited(ip: string, now: number): boolean {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= PER_WINDOW) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
  }
  return false;
}

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max + 1) : "");

export async function POST(req: NextRequest) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_FEEDBACK_CHAT_ID;
  if (!token || !chatId) {
    return NextResponse.json({ ok: false, error: "Feedback isn't switched on yet. Please reach us on X at @perpchute." }, { status: 503 });
  }

  const raw = await req.text().catch(() => "");
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) {
    return NextResponse.json({ ok: false, error: "That message is too long." }, { status: 413 });
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Something went wrong with the form. Please try again." }, { status: 400 });
  }

  // Honeypot: real people never see this field. Pretend it worked so bots don't learn anything.
  if (clean(body.website, 200)) return NextResponse.json({ ok: true });

  const message = clean(body.message, 1000);
  const source = clean(body.source, 20);
  const contact = clean(body.contact, 100);
  const trader = clean(body.trader, 5);
  if (message.length < 10 || message.length > 1000) {
    return NextResponse.json({ ok: false, error: "Please write between 10 and 1,000 characters." }, { status: 400 });
  }
  if (contact.length > 100) {
    return NextResponse.json({ ok: false, error: "Please keep the contact under 100 characters." }, { status: 400 });
  }
  if ((source && !SOURCES.has(source)) || (trader && !TRADER.has(trader))) {
    return NextResponse.json({ ok: false, error: "Something went wrong with the form. Please try again." }, { status: 400 });
  }

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
  if (rateLimited(ip, Date.now())) {
    return NextResponse.json({ ok: false, error: "Thanks! That's a lot of feedback at once. Please try again in a few minutes." }, { status: 429 });
  }

  // Plain text (no parse_mode), so nothing a visitor types can be read as markup.
  const text = [
    "📬 PerpChute feedback",
    "",
    message,
    "",
    `Found us via: ${source || "—"}`,
    `Phoenix trader: ${trader || "—"}`,
    `Contact: ${contact || "—"}`,
  ].join("\n");

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error(`feedback: Telegram answered HTTP ${res.status}`);
      return NextResponse.json({ ok: false, error: "We couldn't deliver that just now. Please try again in a minute." }, { status: 502 });
    }
  } catch {
    console.error("feedback: Telegram request failed");
    return NextResponse.json({ ok: false, error: "We couldn't deliver that just now. Please try again in a minute." }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
