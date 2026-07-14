// Meta Conversions API sender (Graph v25.0). Hashes PII (SHA-256), leaves
// fbp/fbc/ip/ua raw, and reuses the browser event_id for deduplication.
import crypto from "node:crypto";

const API_VERSION = "v25.0";
const TEST_CODE = process.env.META_TEST_EVENT_CODE || null; // for Test Events tab

// One pixel/token pair per market — kept isolated so turning CAPI on for the
// USD offer can't accidentally start double-firing the BRL pixel (which may
// still be cutting over from Stape, see .env.example).
const PIXELS = {
  br: {
    id: process.env.META_PIXEL_ID,
    token: process.env.META_CAPI_TOKEN,
    enabled: process.env.CAPI_ENABLED === "true",
  },
  usd: {
    id: process.env.META_PIXEL_ID_USD,
    token: process.env.META_CAPI_TOKEN_USD,
    enabled: process.env.CAPI_ENABLED_USD === "true",
  },
};

const TZ = "America/Sao_Paulo";
const partsOf = (date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TZ, weekday: "long", month: "long", day: "numeric", hour: "2-digit", hour12: false,
    }).formatToParts(date).map((p) => [p.type, p.value])
  );

const sha256 = (v) =>
  v == null || v === ""
    ? undefined
    : crypto.createHash("sha256").update(String(v).trim().toLowerCase()).digest("hex");

export function buildEvent(e) {
  const user_data = {
    em: sha256(e.email),
    ph: e.phone ? sha256(String(e.phone).replace(/\D/g, "")) : undefined,
    ct: sha256(e.city),
    st: sha256(e.state),
    zp: sha256(e.zip),
    country: sha256(e.country || "br"),
    external_id: sha256(e.visitor_id),
    fbp: e.fbp || undefined,
    fbc: e.fbc || undefined,
    client_ip_address: e.ip || undefined,
    client_user_agent: e.user_agent || undefined,
  };
  Object.keys(user_data).forEach((k) => user_data[k] === undefined && delete user_data[k]);

  const eventDate = new Date(e.event_time || Date.now());
  const p = partsOf(eventDate);
  const hour = Number(p.hour);

  const custom_data = {};
  if (e.value != null) custom_data.value = Number(e.value);
  if (e.currency) custom_data.currency = e.currency;
  if (e.content_ids) custom_data.content_ids = e.content_ids;
  if (e.content_type) custom_data.content_type = e.content_type;
  if (e.order_id) custom_data.order_id = e.order_id;
  if (e.page_title) custom_data.page_title = e.page_title;
  // Dayparting breakdown (America/Sao_Paulo), mirrors what Events Manager shows
  // under "custom parameters" for events that carry these.
  custom_data.event_day = p.weekday;
  custom_data.event_month = p.month;
  custom_data.event_day_in_month = Number(p.day);
  custom_data.event_time_interval = `${hour}-${(hour + 1) % 24}`;

  return {
    event_name: e.event_name,
    event_time: Math.floor(eventDate.getTime() / 1000),
    event_id: e.event_id,
    action_source: "website",
    event_source_url: e.page_url || undefined,
    user_data,
    custom_data,
  };
}

// Send one or more events (all from the same market/pixel). Returns { ok, status, body }.
export async function sendEvents(events) {
  const market = events[0]?.market === "usd" ? "usd" : "br";
  const pixel = PIXELS[market];

  if (!pixel.enabled) return { ok: true, skipped: true, reason: `CAPI disabled for market=${market}` };
  if (!pixel.id || !pixel.token) return { ok: false, reason: `missing pixel id/token for market=${market}` };

  const body = { data: events.map(buildEvent) };
  if (TEST_CODE) body.test_event_code = TEST_CODE;

  const res = await fetch(
    `https://graph.facebook.com/${API_VERSION}/${pixel.id}/events?access_token=${pixel.token}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok && !json.error, status: res.status, body: json };
}

export const capiEnabled = (market = "br") => PIXELS[market]?.enabled || false;
