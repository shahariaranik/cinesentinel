// =============================================================================
// CineSentinel: Multi-Channel Notification Formatting & Dispatch Logic
// =============================================================================

import type { DetectedChangeEvent } from "./monitor-engine.ts";

export type NotificationChannel = "web_push" | "email" | "telegram" | "whatsapp" | "sms";
export type NotificationStatus = "pending" | "retrying" | "sent" | "delivered" | "failed";

export interface NotificationPayload {
  movieTitle: string;
  alertType: string;
  severity: "info" | "high" | "critical";
  availabilityStatus: string;
  title: string;
  body: string;
  cinemaLocation?: string;
  showDate?: string;
  showTime?: string;
  detectedAt: string;
  bookingUrl?: string | null;
  movieUrl?: string | null;
  monitorId?: string;
}

export interface QuietHoursConfig {
  enabled: boolean;
  start: string; // HH:mm:ss or HH:mm
  end: string;   // HH:mm:ss or HH:mm
  timezone: string;
  bypassForBooking: boolean;
}

export function isWithinQuietHours(
  config: QuietHoursConfig,
  severity: "info" | "high" | "critical",
  alertType: string,
  now: Date = new Date()
): boolean {
  if (!config.enabled) return false;
  if (
    config.bypassForBooking &&
    (severity === "critical" ||
      alertType === "booking_availability_detected" ||
      alertType === "booking_link_detected")
  ) {
    return false;
  }

  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: config.timezone || "Asia/Dhaka",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
    const currentMins = hour * 60 + minute;

    const [sh, sm] = config.start.split(":").map(Number);
    const [eh, em] = config.end.split(":").map(Number);
    const startMins = sh * 60 + (sm || 0);
    const endMins = eh * 60 + (em || 0);

    if (startMins <= endMins) {
      return currentMins >= startMins && currentMins < endMins;
    }
    // Overnight quiet hours (e.g. 23:00 to 07:00)
    return currentMins >= startMins || currentMins < endMins;
  } catch {
    return false;
  }
}

export function buildNotificationPayload(
  event: DetectedChangeEvent,
  monitorId: string,
  availabilityStatus: string,
  detectedAt: string = new Date().toISOString()
): NotificationPayload {
  const p = event.payload;
  const venues = Array.isArray(p.venues) ? (p.venues as string[]).join(", ") : undefined;
  const dates = Array.isArray(p.dates) ? (p.dates as string[]).join(", ") : undefined;

  return {
    movieTitle: String(p.movieTitle ?? "Movie Monitor"),
    alertType: event.eventType,
    severity: event.severity,
    availabilityStatus,
    title: event.title,
    body: event.description,
    cinemaLocation: (p.firstVenue as string | undefined) ?? venues,
    showDate: (p.firstShowDate as string | undefined) ?? dates ?? (p.releaseDate as string | undefined),
    showTime: p.firstShowTime as string | undefined,
    detectedAt,
    bookingUrl: (p.bookingUrl as string | null | undefined) ?? null,
    movieUrl: (p.movieUrl as string | null | undefined) ?? null,
    monitorId,
  };
}

export function formatEmailHtml(payload: NotificationPayload): string {
  const isCritical = payload.severity === "critical";
  const accent = isCritical ? "#10b981" : "#6366f1";
  const badge = isCritical ? "TICKETS BOOKABLE NOW" : payload.alertType.replace(/_/g, " ").toUpperCase();

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#09090b;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#18181b;border:1px solid #27272a;border-radius:12px;overflow:hidden;">
        <tr>
          <td style="padding:24px 28px;border-bottom:1px solid #27272a;background:linear-gradient(135deg,#18181b,#1f1f26);">
            <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${accent}22;color:${accent};font-size:11px;font-weight:700;letter-spacing:0.06em;">${badge}</span>
            <h1 style="margin:12px 0 4px;font-size:20px;line-height:1.3;color:#ffffff;">${escapeHtml(payload.title)}</h1>
            <p style="margin:0;font-size:14px;color:#a1a1aa;">${escapeHtml(payload.movieTitle)} · Star Cineplex Bangladesh</p>
          </td>
        </tr>
        <tr>
          <td style="padding:24px 28px;">
            <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#e4e4e7;">${escapeHtml(payload.body)}</p>
            <table width="100%" cellpadding="8" cellspacing="0" style="background:#09090b;border:1px solid #27272a;border-radius:8px;font-size:13px;">
              <tr><td style="color:#a1a1aa;width:40%;">Availability</td><td style="color:#ffffff;font-weight:600;">${escapeHtml(payload.availabilityStatus)}</td></tr>
              ${payload.cinemaLocation ? `<tr><td style="color:#a1a1aa;">Cinema</td><td style="color:#ffffff;">${escapeHtml(payload.cinemaLocation)}</td></tr>` : ""}
              ${payload.showDate ? `<tr><td style="color:#a1a1aa;">Date</td><td style="color:#ffffff;">${escapeHtml(payload.showDate)}</td></tr>` : ""}
              ${payload.showTime ? `<tr><td style="color:#a1a1aa;">Showtime</td><td style="color:#ffffff;">${escapeHtml(payload.showTime)}</td></tr>` : ""}
              <tr><td style="color:#a1a1aa;">Detected At</td><td style="color:#ffffff;">${escapeHtml(payload.detectedAt)}</td></tr>
            </table>
            <div style="margin-top:24px;text-align:center;">
              ${
                payload.bookingUrl
                  ? `<a href="${escapeHtml(payload.bookingUrl)}" style="display:inline-block;padding:12px 24px;background:${accent};color:#09090b;font-weight:700;text-decoration:none;border-radius:8px;font-size:14px;margin-right:8px;">Book Tickets Now</a>`
                  : ""
              }
              ${
                payload.movieUrl
                  ? `<a href="${escapeHtml(payload.movieUrl)}" style="display:inline-block;padding:12px 20px;background:#27272a;color:#ffffff;font-weight:600;text-decoration:none;border-radius:8px;font-size:14px;">View Movie Page</a>`
                  : ""
              }
            </div>
          </td>
        </tr>
        <tr>
          <td style="padding:16px 28px;border-top:1px solid #27272a;font-size:12px;color:#71717a;text-align:center;">
            Sent by CineSentinel · Automated Star Cineplex Monitor
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function formatTelegramMessage(payload: NotificationPayload): string {
  const icon = payload.severity === "critical" ? "🚨" : payload.severity === "high" ? "🎬" : "ℹ️";
  const lines = [
    `${icon} <b>${escapeHtml(payload.title)}</b>`,
    "",
    escapeHtml(payload.body),
    "",
    `<b>Movie:</b> ${escapeHtml(payload.movieTitle)}`,
    `<b>Status:</b> ${escapeHtml(payload.availabilityStatus)}`,
  ];
  if (payload.cinemaLocation) lines.push(`<b>Cinema:</b> ${escapeHtml(payload.cinemaLocation)}`);
  if (payload.showDate) lines.push(`<b>Date:</b> ${escapeHtml(payload.showDate)}`);
  if (payload.showTime) lines.push(`<b>Showtime:</b> ${escapeHtml(payload.showTime)}`);
  if (payload.bookingUrl) lines.push(`\n🎟 <a href="${escapeHtml(payload.bookingUrl)}">Book Tickets Now</a>`);
  if (payload.movieUrl) lines.push(`🔗 <a href="${escapeHtml(payload.movieUrl)}">Official Movie Page</a>`);
  return lines.join("\n");
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
