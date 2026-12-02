// =============================================================================
// CineSentinel: Deno Notification Provider Dispatchers
// Supports: Web Push (VAPID), Gmail SMTP (Nodemailer) / Resend, Telegram Bot
// =============================================================================
import webpush from "npm:web-push@3.6.7";
import nodemailer from "npm:nodemailer@6.9.16";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.47.10";
import {
  formatEmailHtml,
  formatTelegramMessage,
  type NotificationChannel,
  type NotificationPayload,
} from "./notifications.ts";

export interface DispatchResult {
  status: "sent" | "delivered" | "failed";
  providerMessageId?: string;
  httpStatus?: number;
  providerResponse?: Record<string, unknown>;
  errorMessage?: string;
}

export async function dispatchNotificationJob(
  supabase: SupabaseClient,
  job: {
    id: string;
    user_id: string;
    channel: NotificationChannel;
    payload: NotificationPayload;
  },
  sequenceIndex?: { current: number; total: number }
): Promise<DispatchResult> {
  const { channel, payload, user_id } = job;

  const { data: provider } = await supabase
    .from("notification_providers")
    .select("id, is_enabled, is_configured, config")
    .eq("user_id", user_id)
    .eq("channel", channel)
    .maybeSingle();

  const { data: secretRow } = provider
    ? await supabase
        .from("notification_provider_secrets")
        .select("secret_payload")
        .eq("provider_id", provider.id)
        .maybeSingle()
    : { data: null };

  const secrets = (secretRow?.secret_payload ?? {}) as Record<string, string>;
  const config = (provider?.config ?? {}) as Record<string, string>;

  if (channel === "web_push") {
    return await sendWebPush(supabase, user_id, payload);
  }
  if (channel === "email") {
    return await sendEmail(supabase, user_id, config, secrets, payload, sequenceIndex);
  }
  if (channel === "telegram") {
    return await sendTelegram(config, secrets, payload, sequenceIndex);
  }

  return { status: "failed", errorMessage: `Channel "${channel}" is out of scope or unsupported.` };
}

async function sendWebPush(
  supabase: SupabaseClient,
  userId: string,
  payload: NotificationPayload
): Promise<DispatchResult> {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT") || "mailto:alerts@cinesentinel.app";

  if (!publicKey || !privateKey) {
    return { status: "failed", errorMessage: "VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY not configured on server." };
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);

  const { data: subs, error } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId)
    .eq("is_active", true);

  if (error) return { status: "failed", errorMessage: error.message };
  if (!subs || subs.length === 0) {
    return { status: "failed", errorMessage: "No active browser push subscriptions found." };
  }

  const pushBody = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.bookingUrl || payload.movieUrl || (payload.monitorId ? `/monitors/${payload.monitorId}` : "/"),
    bookingUrl: payload.bookingUrl,
    movieUrl: payload.movieUrl,
    severity: payload.severity,
    tag: `${payload.alertType}:${payload.monitorId ?? "global"}`,
  });

  let successCount = 0;
  let lastHttp = 0;
  const errors: string[] = [];

  for (const sub of subs) {
    try {
      const res = await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        pushBody
      );
      lastHttp = res.statusCode;
      successCount++;
      await supabase
        .from("push_subscriptions")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", sub.id);
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await supabase.from("push_subscriptions").update({ is_active: false }).eq("id", sub.id);
      }
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (successCount > 0) {
    return {
      status: "sent",
      httpStatus: lastHttp || 201,
      providerResponse: { sentToSubscriptions: successCount, totalSubscriptions: subs.length },
    };
  }
  return { status: "failed", errorMessage: errors.join("; ") || "All push subscriptions failed" };
}

async function sendEmail(
  supabase: SupabaseClient,
  userId: string,
  config: Record<string, string>,
  secrets: Record<string, string>,
  payload: NotificationPayload,
  sequenceIndex?: { current: number; total: number }
): Promise<DispatchResult> {
  let toEmail = (config.recipient_email ?? "").trim();
  if (!toEmail) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("email")
      .eq("id", userId)
      .maybeSingle();
    toEmail = (profile?.email ?? "").trim();
  }
  if (!toEmail) {
    return { status: "failed", errorMessage: "No recipient email configured." };
  }

  const seqPrefix =
    sequenceIndex && sequenceIndex.total > 1
      ? `[${sequenceIndex.current}/${sequenceIndex.total}] `
      : "";
  const subjectLine =
    payload.severity === "critical"
      ? `🚨 ${seqPrefix}${payload.title}`
      : `${seqPrefix}${payload.title}`;

  // 1. Prefer Gmail / Google SMTP if configured
  const smtpUser = (config.smtp_user || Deno.env.get("GMAIL_SMTP_USER") || "").trim();
  const smtpPass = (secrets.smtp_app_password || Deno.env.get("GMAIL_SMTP_APP_PASSWORD") || "").replace(/\s+/g, "");
  const smtpHost = (config.smtp_host || "smtp.gmail.com").trim();
  const smtpPort = Number(config.smtp_port || 465);

  if (smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      const info = await transporter.sendMail({
        from: `CineSentinel Alerts <${smtpUser}>`,
        to: toEmail,
        subject: subjectLine,
        html: formatEmailHtml(payload),
      });

      return {
        status: "sent",
        httpStatus: 250,
        providerMessageId: info.messageId,
        providerResponse: {
          provider: "gmail_smtp",
          accepted: info.accepted,
          messageId: info.messageId,
        },
      };
    } catch (err) {
      return {
        status: "failed",
        errorMessage: `Gmail SMTP error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  // 2. Fallback to Resend API if configured
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "CineSentinel <onboarding@resend.dev>";

  if (!apiKey) {
    return {
      status: "failed",
      errorMessage: "Email not configured: enter your Gmail address & 16-char Google App Password in Settings → Email (Gmail SMTP).",
    };
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [toEmail],
      subject: subjectLine,
      html: formatEmailHtml(payload),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      status: "failed",
      httpStatus: res.status,
      providerResponse: data,
      errorMessage: data?.message || `Resend HTTP ${res.status}`,
    };
  }

  return {
    status: "sent",
    httpStatus: res.status,
    providerMessageId: data?.id,
    providerResponse: data,
  };
}

function normalizeBotToken(raw: string): string {
  return raw.trim().replace(/^bot(?=\d+:)/i, "");
}

async function sendTelegram(
  config: Record<string, string>,
  secrets: Record<string, string>,
  payload: NotificationPayload,
  sequenceIndex?: { current: number; total: number }
): Promise<DispatchResult> {
  const botToken = normalizeBotToken(secrets.bot_token || Deno.env.get("TELEGRAM_BOT_TOKEN") || "");
  const chatId = (config.chat_id || "").trim();

  if (!botToken) {
    return { status: "failed", errorMessage: "Telegram Bot Token is missing. Save your Bot Token in Settings → Telegram." };
  }
  if (!chatId) {
    return {
      status: "failed",
      errorMessage: "Telegram Chat ID is missing. Send /start to your bot, then click 'Detect Chat ID' in Settings.",
    };
  }

  const buttons: Array<{ text: string; url: string }> = [];
  if (payload.bookingUrl) buttons.push({ text: "🎟 Book Tickets Now", url: payload.bookingUrl });
  if (payload.movieUrl) buttons.push({ text: "🎬 Movie Page", url: payload.movieUrl });
  const replyMarkup = buttons.length > 0 ? { inline_keyboard: [buttons] } : undefined;

  const prefix =
    sequenceIndex && sequenceIndex.total > 1
      ? `[${sequenceIndex.current}/${sequenceIndex.total}] `
      : "";
  const formattedText = prefix ? `<b>${prefix}</b>` + formatTelegramMessage(payload) : formatTelegramMessage(payload);

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: formattedText,
      parse_mode: "HTML",
      disable_web_page_preview: false,
      reply_markup: replyMarkup,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    let msg = data?.description || `Telegram HTTP ${res.status}`;
    if (res.status === 401 || res.status === 404) {
      msg = `Telegram Bot Token rejected (${res.status} ${msg}). Paste only the token from @BotFather (e.g. 123456:ABC...) without 'bot' prefix.`;
    } else if (String(msg).toLowerCase().includes("chat not found")) {
      msg = `Chat ID "${chatId}" not found. Open your bot in Telegram and send /start first.`;
    }
    return {
      status: "failed",
      httpStatus: res.status,
      providerResponse: data,
      errorMessage: msg,
    };
  }

  return {
    status: "delivered",
    httpStatus: res.status,
    providerMessageId: String(data?.result?.message_id ?? ""),
    providerResponse: { message_id: data?.result?.message_id },
  };
}

export async function detectTelegramBotAndChats(
  supabase: SupabaseClient,
  userId: string,
  botTokenOverride?: string
): Promise<{
  ok: boolean;
  botUsername?: string;
  chats?: Array<{ id: string; label: string }>;
  error?: string;
}> {
  let botToken = normalizeBotToken(botTokenOverride ?? "");
  if (!botToken) {
    const { data: provider } = await supabase
      .from("notification_providers")
      .select("id")
      .eq("user_id", userId)
      .eq("channel", "telegram")
      .maybeSingle();
    if (provider) {
      const { data: secretRow } = await supabase
        .from("notification_provider_secrets")
        .select("secret_payload")
        .eq("provider_id", provider.id)
        .maybeSingle();
      botToken = normalizeBotToken(
        String((secretRow?.secret_payload as Record<string, string> | undefined)?.bot_token ?? "")
      );
    }
  }
  if (!botToken) {
    return { ok: false, error: "Enter or save a Telegram Bot Token first." };
  }

  const meRes = await fetch(`https://api.telegram.org/bot${botToken}/getMe`);
  const meData = await meRes.json().catch(() => ({}));
  if (!meRes.ok || !meData?.ok) {
    return { ok: false, error: meData?.description || "Invalid Telegram Bot Token." };
  }

  const updRes = await fetch(`https://api.telegram.org/bot${botToken}/getUpdates?limit=20`);
  const updData = await updRes.json().catch(() => ({}));
  const seen = new Map<string, string>();
  if (Array.isArray(updData?.result)) {
    for (const u of updData.result) {
      const chat = u?.message?.chat ?? u?.channel_post?.chat ?? u?.my_chat_member?.chat;
      if (chat?.id) {
        const idStr = String(chat.id);
        const label = chat.username
          ? `@${chat.username}`
          : [chat.first_name, chat.last_name, chat.title].filter(Boolean).join(" ") || idStr;
        seen.set(idStr, label);
      }
    }
  }

  return {
    ok: true,
    botUsername: meData.result?.username,
    chats: Array.from(seen.entries()).map(([id, label]) => ({ id, label })),
  };
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return createClient(url, serviceKey, { auth: { persistSession: false } });
}
