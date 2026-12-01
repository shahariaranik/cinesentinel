import React, { useCallback, useEffect, useState } from "react";
import { Bell, Mail, MessageSquare, Phone, Save, Send, Shield } from "lucide-react";
import { toast } from "sonner";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import { subscribeToWebPush } from "@/lib/web-push";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/primitives";
import { Switch } from "@/components/ui/switch";

export function SettingsPage() {
  const { user, signOut } = useAuth();
  const [loading, setLoading] = useState(true);

  // General & Monitoring Settings
  const [appName, setAppName] = useState("CineSentinel");
  const [timezone, setTimezone] = useState("Asia/Dhaka");
  const [globalPaused, setGlobalPaused] = useState(false);
  const [defaultInterval, setDefaultInterval] = useState(1);
  const [defaultTimeout, setDefaultTimeout] = useState(15000);
  const [defaultRetries, setDefaultRetries] = useState(3);

  // Notification Preferences
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [quietStart, setQuietStart] = useState("01:00");
  const [quietEnd, setQuietEnd] = useState("07:00");
  const [bypassQuietBooking, setBypassQuietBooking] = useState(true);
  const [dupMinutes, setDupMinutes] = useState(30);
  const [repeatAlerts, setRepeatAlerts] = useState(false);

  // Channel Configs
  const [emailEnabled, setEmailEnabled] = useState(true);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgChatId, setTgChatId] = useState("");
  const [tgBotToken, setTgBotToken] = useState("");
  const [waEnabled, setWaEnabled] = useState(false);
  const [waPhoneId, setWaPhoneId] = useState("");
  const [waRecipient, setWaRecipient] = useState("");
  const [waToken, setWaToken] = useState("");
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [smsTo, setSmsTo] = useState("");
  const [smsFrom, setSmsFrom] = useState("");
  const [smsSid, setSmsSid] = useState("");
  const [smsToken, setSmsToken] = useState("");

  const loadSettings = useCallback(async () => {
    if (!user || !isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    const [profRes, appRes, prefRes, provRes] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      supabase.from("app_settings").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("notification_preferences").select("*").eq("user_id", user.id).maybeSingle(),
      supabase.from("notification_providers").select("*").eq("user_id", user.id),
    ]);

    if (profRes.data) setTimezone(profRes.data.timezone || "Asia/Dhaka");
    if (appRes.data) {
      setAppName(appRes.data.app_name || "CineSentinel");
      setGlobalPaused(appRes.data.global_monitoring_paused);
      setDefaultInterval(appRes.data.default_interval_minutes);
      setDefaultTimeout(appRes.data.default_timeout_ms);
      setDefaultRetries(appRes.data.default_max_retries);
    }
    if (prefRes.data) {
      setQuietEnabled(prefRes.data.quiet_hours_enabled);
      setQuietStart(prefRes.data.quiet_hours_start?.slice(0, 5) || "01:00");
      setQuietEnd(prefRes.data.quiet_hours_end?.slice(0, 5) || "07:00");
      setBypassQuietBooking(prefRes.data.bypass_quiet_hours_for_booking);
      setDupMinutes(prefRes.data.duplicate_suppression_minutes);
      setRepeatAlerts(prefRes.data.repeat_alerts_enabled);
    }
    if (provRes.data) {
      for (const p of provRes.data) {
        if (p.channel === "email") {
          setEmailEnabled(p.is_enabled);
          setRecipientEmail(p.config?.recipient_email || user.email || "");
        } else if (p.channel === "telegram") {
          setTgEnabled(p.is_enabled);
          setTgChatId(p.config?.chat_id || "");
        } else if (p.channel === "whatsapp") {
          setWaEnabled(p.is_enabled);
          setWaPhoneId(p.config?.phone_number_id || "");
          setWaRecipient(p.config?.recipient_phone || "");
        } else if (p.channel === "sms") {
          setSmsEnabled(p.is_enabled);
          setSmsTo(p.config?.to_number || "");
          setSmsFrom(p.config?.from_number || "");
        }
      }
    }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const saveGeneralAndMonitoring = async () => {
    if (!user) return;
    await Promise.all([
      supabase.from("profiles").update({ timezone }).eq("id", user.id),
      supabase
        .from("app_settings")
        .update({
          app_name: appName,
          global_monitoring_paused: globalPaused,
          default_interval_minutes: defaultInterval,
          default_timeout_ms: defaultTimeout,
          default_max_retries: defaultRetries,
        })
        .eq("user_id", user.id),
      supabase
        .from("notification_preferences")
        .update({
          quiet_hours_enabled: quietEnabled,
          quiet_hours_start: `${quietStart}:00`,
          quiet_hours_end: `${quietEnd}:00`,
          bypass_quiet_hours_for_booking: bypassQuietBooking,
          timezone,
          duplicate_suppression_minutes: dupMinutes,
          repeat_alerts_enabled: repeatAlerts,
        })
        .eq("user_id", user.id),
    ]);
    toast.success("General & monitoring settings saved");
  };

  const handleEnablePush = async () => {
    if (!user) return;
    const res = await subscribeToWebPush(user.id);
    if (res.ok) toast.success("Browser push notifications enabled!");
    else toast.error(res.error || "Failed to enable push");
  };

  const saveChannel = async (
    channel: "email" | "telegram" | "whatsapp" | "sms",
    config: Record<string, string>,
    secrets: Record<string, string>,
    enabled: boolean
  ) => {
    const cleanSecrets = Object.fromEntries(
      Object.entries(secrets).filter(([, v]) => v && v.trim().length > 0)
    );
    const { error } = await supabase.rpc("save_provider_secret", {
      p_channel: channel,
      p_config: config,
      p_secret_payload: cleanSecrets,
      p_is_enabled: enabled,
    });
    if (error) toast.error(error.message);
    else toast.success(`${channel.toUpperCase()} settings saved securely`);
  };

  const testChannel = async (channel: string) => {
    const { data, error } = await supabase.functions.invoke("test-notification", {
      body: { channel },
    });
    if (error) toast.error(error.message);
    else if (data?.status === "failed") toast.error(data.errorMessage || "Test failed");
    else toast.success(`Test ${channel} sent (${data?.status})`);
  };

  if (loading) return <div className="p-8 text-center text-zinc-400">Loading settings...</div>;

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-zinc-100">Settings</h1>
        <p className="text-sm text-zinc-400">
          Configure monitoring behavior, notification channels, quiet hours, and security.
        </p>
      </div>

      {/* General & Monitoring */}
      <Card>
        <CardHeader>
          <CardTitle>General & Monitoring Engine</CardTitle>
          <CardDescription>Global defaults for Star Cineplex polling and retries.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs text-zinc-400">Application Name</label>
              <Input value={appName} onChange={(e) => setAppName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-zinc-400">Timezone</label>
              <Input value={timezone} onChange={(e) => setTimezone(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-zinc-400">Default Interval (minutes)</label>
              <Input
                type="number"
                min={1}
                value={defaultInterval}
                onChange={(e) => setDefaultInterval(Number(e.target.value))}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-zinc-400">Request Timeout (ms)</label>
              <Input
                type="number"
                min={3000}
                value={defaultTimeout}
                onChange={(e) => setDefaultTimeout(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <div>
              <p className="text-sm font-medium text-zinc-200">Global Pause Monitoring</p>
              <p className="text-xs text-zinc-400">Temporarily pause all backend scheduled checks.</p>
            </div>
            <Switch checked={globalPaused} onCheckedChange={setGlobalPaused} />
          </div>

          <div className="border-t border-zinc-800 pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-zinc-200">Quiet Hours</p>
                <p className="text-xs text-zinc-400">Suppress non-critical alerts during sleep hours.</p>
              </div>
              <Switch checked={quietEnabled} onCheckedChange={setQuietEnabled} />
            </div>
            {quietEnabled && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <Input type="time" value={quietStart} onChange={(e) => setQuietStart(e.target.value)} />
                <Input type="time" value={quietEnd} onChange={(e) => setQuietEnd(e.target.value)} />
                <div className="flex items-center gap-2 col-span-2 sm:col-span-1">
                  <Switch checked={bypassQuietBooking} onCheckedChange={setBypassQuietBooking} />
                  <span className="text-xs text-zinc-300">Bypass for Tickets</span>
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs text-zinc-400">Duplicate Suppression (minutes)</label>
                <Input
                  type="number"
                  min={0}
                  value={dupMinutes}
                  onChange={(e) => setDupMinutes(Number(e.target.value))}
                />
              </div>
              <div className="flex items-center justify-between pt-5">
                <span className="text-sm text-zinc-300">Allow Repeat Alerts</span>
                <Switch checked={repeatAlerts} onCheckedChange={setRepeatAlerts} />
              </div>
            </div>
          </div>

          <Button onClick={saveGeneralAndMonitoring}>
            <Save className="h-4 w-4" /> Save Preferences
          </Button>
        </CardContent>
      </Card>

      {/* Web Push */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-emerald-400" /> Browser Push Notifications (PWA)
          </CardTitle>
          <CardDescription>Receive instant OS-level push alerts even when the tab is closed.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button onClick={handleEnablePush}>Enable Browser Push</Button>
          <Button variant="outline" onClick={() => testChannel("web_push")}>
            <Send className="h-3.5 w-3.5" /> Test Push
          </Button>
        </CardContent>
      </Card>

      {/* Email */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-sky-400" /> Email Alerts (Resend)
            </CardTitle>
            <CardDescription>Formatted HTML alerts with direct Star Cineplex booking links.</CardDescription>
          </div>
          <Switch checked={emailEnabled} onCheckedChange={setEmailEnabled} />
        </CardHeader>
        <CardContent className="space-y-3">
          <Input
            type="email"
            placeholder="Recipient email"
            value={recipientEmail}
            onChange={(e) => setRecipientEmail(e.target.value)}
          />
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => saveChannel("email", { recipient_email: recipientEmail }, {}, emailEnabled)}
            >
              Save Email
            </Button>
            <Button size="sm" variant="outline" onClick={() => testChannel("email")}>
              Test Email
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Telegram */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <MessageSquare className="h-4 w-4 text-indigo-400" /> Telegram Bot Alerts
            </CardTitle>
            <CardDescription>Bot token is stored securely on the backend and never exposed.</CardDescription>
          </div>
          <Switch checked={tgEnabled} onCheckedChange={setTgEnabled} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              type="password"
              placeholder="Bot Token (leave blank to keep existing)"
              value={tgBotToken}
              onChange={(e) => setTgBotToken(e.target.value)}
            />
            <Input
              placeholder="Telegram Chat ID (e.g. 123456789)"
              value={tgChatId}
              onChange={(e) => setTgChatId(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() =>
                saveChannel("telegram", { chat_id: tgChatId }, { bot_token: tgBotToken }, tgEnabled)
              }
            >
              Save Telegram
            </Button>
            <Button size="sm" variant="outline" onClick={() => testChannel("telegram")}>
              Test Telegram
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* WhatsApp & SMS */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>WhatsApp Business Cloud</CardTitle>
              <CardDescription>Official Meta Graph API (requires business verification).</CardDescription>
            </div>
            <Switch checked={waEnabled} onCheckedChange={setWaEnabled} />
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Input
              placeholder="Phone Number ID"
              value={waPhoneId}
              onChange={(e) => setWaPhoneId(e.target.value)}
            />
            <Input
              placeholder="Recipient Phone (+8801...)"
              value={waRecipient}
              onChange={(e) => setWaRecipient(e.target.value)}
            />
            <Input
              type="password"
              placeholder="Access Token (optional if set in Secrets)"
              value={waToken}
              onChange={(e) => setWaToken(e.target.value)}
            />
            <Button
              size="sm"
              onClick={() =>
                saveChannel(
                  "whatsapp",
                  { phone_number_id: waPhoneId, recipient_phone: waRecipient },
                  { access_token: waToken },
                  waEnabled
                )
              }
            >
              Save WhatsApp
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Phone className="h-4 w-4" /> SMS (Twilio)
              </CardTitle>
              <CardDescription>Optional carrier SMS alerts (carrier fees apply).</CardDescription>
            </div>
            <Switch checked={smsEnabled} onCheckedChange={setSmsEnabled} />
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Input placeholder="To Number (+8801...)" value={smsTo} onChange={(e) => setSmsTo(e.target.value)} />
            <Input placeholder="From Number (+1...)" value={smsFrom} onChange={(e) => setSmsFrom(e.target.value)} />
            <Input
              type="password"
              placeholder="Twilio Account SID"
              value={smsSid}
              onChange={(e) => setSmsSid(e.target.value)}
            />
            <Input
              type="password"
              placeholder="Twilio Auth Token"
              value={smsToken}
              onChange={(e) => setSmsToken(e.target.value)}
            />
            <Button
              size="sm"
              onClick={() =>
                saveChannel(
                  "sms",
                  { to_number: smsTo, from_number: smsFrom },
                  { account_sid: smsSid, auth_token: smsToken },
                  smsEnabled
                )
              }
            >
              Save SMS
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Security */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-zinc-400" /> Account & Security
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div className="text-sm text-zinc-400">
            Signed in as <span className="text-zinc-100 font-medium">{user?.email}</span>
          </div>
          <Button variant="outline" onClick={signOut}>
            Sign Out
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
