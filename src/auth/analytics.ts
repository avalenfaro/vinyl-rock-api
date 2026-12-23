import { createHmac } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";

type Event =
  | { event: "login_success"; id: number; headers: IncomingHttpHeaders }
  | { event: "session_active"; id: number }
  | { event: "login_failed" | "login_denied" };

const unknown = "Sin datos";
const active = new Set<string>();
let activeDay = -1;

function locationAndDevice(headers: IncomingHttpHeaders) {
  const code = headers["cloudfront-viewer-country"];
  const region = headers["cloudfront-viewer-country-region"];
  const city = headers["cloudfront-viewer-city"];
  const country =
    typeof code === "string" && /^[A-Z]{2}$/.test(code) ? code : unknown;
  let cityName = unknown;
  if (country !== unknown && typeof city === "string" && city.length <= 192) {
    try {
      const name = decodeURIComponent(city).normalize("NFC").trim();
      if (/^[\p{L}][\p{L}\p{M} .’'-]{0,63}$/u.test(name)) cityName = name;
    } catch {
      // An incomplete percent escape must not interrupt sign-in.
    }
  }
  // CloudFront can flag the same tablet as both tablet and mobile.
  const device =
    headers["cloudfront-is-tablet-viewer"] === "true"
      ? "Tableta"
      : headers["cloudfront-is-smarttv-viewer"] === "true"
        ? "TV"
        : headers["cloudfront-is-mobile-viewer"] === "true"
          ? "Móvil"
          : headers["cloudfront-is-desktop-viewer"] === "true"
            ? "Escritorio"
            : unknown;
  return {
    country,
    subdivision:
      country !== unknown &&
      typeof region === "string" &&
      /^[A-Z0-9]{1,3}$/.test(region)
        ? region
        : unknown,
    city: cityName,
    device,
  };
}

export function recordAnalytics(input: Event): void {
  try {
    const secret = process.env.ANALYTICS_KEY;
    const until = Date.parse(process.env.ANALYTICS_UNTIL ?? "");
    const now = Date.now();
    if (
      !secret ||
      !/^[\w-]{43}$/.test(secret) ||
      secret === process.env.SESSION_SECRET ||
      !Number.isFinite(until) ||
      now >= until
    )
      return;

    const { event } = input;
    const base = { analytics: "vinyl_v1", event };
    if (!("id" in input)) {
      console.info(JSON.stringify(base));
      return;
    }
    if (!Number.isSafeInteger(input.id) || input.id < 1) return;
    const userKey = createHmac("sha256", Buffer.from(secret, "base64url"))
      .update("discogs:" + input.id)
      .digest("hex")
      .slice(0, 32);

    // Bound the warm-instance cache. The dashboard deduplicates across instances.
    const day = Math.floor(now / 86_400_000);
    if (day !== activeDay || active.size >= 4096) {
      active.clear();
      activeDay = day;
    }
    if (event === "session_active" && active.has(userKey)) return;
    const details =
      input.event === "login_success" ? locationAndDevice(input.headers) : {};
    console.info(JSON.stringify({ ...base, userKey, ...details }));
    active.add(userKey);
  } catch {
    // Analytics must never affect authorization or leak request details.
  }
}
