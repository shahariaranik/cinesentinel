import React, { useCallback, useEffect, useState } from "react";
import { Bell, Mail, MessageSquare, Save, Search, Send, Shield } from "lucide-react";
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

  // Email (Gmail SMTP) Config
  const [emailEnabled, setEmailEnabled] = useState(true);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [smtpUser, setSmtpUser] = useState("");
  const [smtpAppPassword, setSmtpAppPassword] = useState("");
  const [emailRepeatCount, setEmailRepeatCount] = useState(5);
  const [emailStatus, setEmailStatus] = useState<string | null>(null);

  // Telegram Bot Config
  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgChatId, setTgChatId] = useState("");
  const [tgBotToken, setTgBotToken] = useState("");
  const [tgRepeatCount, setTgRepeatCount] = useState(1);
  const [tgStatus, setTgStatus] = useState<string | null>(null);
  const [detectingTg, setDetectingTg] = useState(false);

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
          setSmtpUser(p.config?.smtp_user || "");
          setEmailRepeatCount(Number(p.config?.repeat_count || 5));
          setEmailStatus(
            p.last_test_status === "failed"
              ? `Last test failed: ${p.last_error}`
              : p.last_test_status === "success"
              ? "Last test succeeded"
              : null
          );
        } else if (p.channel === "telegram") {
          setTgEnabled(p.is_enabled);
          setTgChatId(p.config?.chat_id || "");
          setTgRepeatCount(Number(p.config?.repeat_count || 1));
          setTgStatus(
            p.last_test_status === "failed"
              ? `Last test failed: ${p.last_error}`
              : p.last_test_status === "success"
              ? "Connected & verified"
              : null
          );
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

  const saveEmailChannel = async () => {
    const cleanPass = smtpAppPassword.replace(/\s+/g, "").trim();
    const repeat = Math.min(Math.max(1, Number(emailRepeatCount) || 1), 10);
    const { error } = await supabase.rpc("save_provider_secret", {
      p_channel: "email",
      p_config: {
        recipient_email: recipientEmail.trim(),
        smtp_user: smtpUser.trim(),
        smtp_host: "smtp.gmail.com",
        smtp_port: "465",
        repeat_count: String(repeat),
      },
      p_secret_payload: cleanPass ? { smtp_app_password: cleanPass } : {},
      p_is_enabled: emailEnabled,
    });
    if (error) toast.error(error.message);
    else {
      setSmtpAppPassword("");
      toast.success(`Gmail SMTP settings saved (${repeat} email(s) per alert)`);
      loadSettings();
    }
  };

  const saveTelegramChannel = async () => {
    const cleanToken = tgBotToken.trim();
    const repeat = Math.min(Math.max(1, Number(tgRepeatCount) || 1), 10);
    const { error } = await supabase.rpc("save_provider_secret", {
      p_channel: "telegram",
      p_config: {
        chat_id: tgChatId.trim(),
        repeat_count: String(repeat),
      },
      p_secret_payload: cleanToken ? { bot_token: cleanToken } : {},
      p_is_enabled: tgEnabled,
    });
    if (error) toast.error(error.message);
    else {
      setTgBotToken("");
      toast.success("Telegram settings saved securely");
      loadSettings();
    }
  };

  const detectTelegramChat = async () => {
    setDetectingTg(true);
    try {
      const { data, error } = await supabase.functions.invoke("test-notification", {
        body: { action: "telegram-detect", botToken: tgBotToken.trim() || undefined },
      });
      if (error) throw error;
      if (!data?.ok) {
        toast.error(data?.error || "Could not verify Telegram bot");
        return;
      }
      if (data.chats && data.chats.length > 0) {
        const latest = data.chats[data.chats.length - 1];
        setTgChatId(latest.id);
        setTgEnabled(true);
        toast.success(`Bot @${data.botUsername} verified! Detected chat: ${latest.label} (${latest.id}). Click Save Telegram.`);
      } else {
        toast.info(`Bot @${data.botUsername} verified! Now open t.me/${data.botUsername} in Telegram, send /start, and click Detect Chat ID again.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to detect Telegram chat");
    } finally {
      setDetectingTg(false);
    }
  };

  const testChannel = async (channel: "web_push" | "email" | "telegram", testRepeat = false) => {
    const { data, error } = await supabase.functions.invoke("test-notification", {
      body: { channel, testRepeat },
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    if (data?.status === "failed") {
      toast.error(data.errorMessage || "Test failed");
    } else {
      const countText = data?.sentCount > 1 ? ` (${data.sentCount}x sent)` : "";
      toast.success(`Test ${channel} succeeded (${data?.status})${countText}`);
    }
    loadSettings();
  };

  if (loading) return <div className="p-8 text-center text-zinc-400">Loading settings...</div>;

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-bold text-zinc-100">Settings</h1>
        <p className="text-sm text-zinc-400">
          Configure monitoring behavior, Gmail SMTP, Telegram Bot alerts, Browser Push, and security.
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

      {/* Gmail / Google SMTP */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-sky-400" /> Email Alerts (Google / Gmail SMTP)
            </CardTitle>
            <CardDescription>
              Send instant alerts via your Gmail account using a 16-character Google App Password.
            </CardDescription>
          </div>
          <Switch checked={emailEnabled} onCheckedChange={setEmailEnabled} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-zinc-400">Gmail Sender Address</label>
              <Input
                type="email"
                placeholder="yourname@gmail.com"
                value={smtpUser}
                onChange={(e) => setSmtpUser(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-zinc-400">Google App Password (leave blank to keep saved)</label>
              <Input
                type="password"
                placeholder="xxxx xxxx xxxx xxxx"
                value={smtpAppPassword}
                onChange={(e) => setSmtpAppPassword(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-zinc-400">Recipient Email</label>
              <Input
                type="email"
                placeholder="alerts@example.com"
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-zinc-400">Emails per Major Alert (1–10, e.g. 5)</label>
              <Input
                type="number"
                min={1}
                max={10}
                value={emailRepeatCount}
                onChange={(e) => setEmailRepeatCount(Number(e.target.value))}
              />
            </div>
          </div>

          {emailStatus && (
            <p className={`text-xs ${emailStatus.includes("failed") ? "text-red-400" : "text-emerald-400"}`}>
              {emailStatus}
            </p>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" onClick={saveEmailChannel}>
              <Save className="h-3.5 w-3.5" /> Save Gmail SMTP
            </Button>
            <Button size="sm" variant="outline" onClick={() => testChannel("email", false)}>
              <Send className="h-3.5 w-3.5" /> Test 1 Email
            </Button>
            <Button size="sm" variant="outline" onClick={() => testChannel("email", true)}>
              <Send className="h-3.5 w-3.5" /> Test {emailRepeatCount}x Burst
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
            <CardDescription>
              Create a bot via @BotFather, send <code>/start</code> to your bot, then click Detect Chat ID.
            </CardDescription>
          </div>
          <Switch checked={tgEnabled} onCheckedChange={setTgEnabled} />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-zinc-400">Bot Token (leave blank to keep saved)</label>
              <Input
                type="password"
                placeholder="123456:ABC-DEF..."
                value={tgBotToken}
                onChange={(e) => setTgBotToken(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-zinc-400">Telegram Chat ID</label>
              <Input
                placeholder="e.g. 123456789"
                value={tgChatId}
                onChange={(e) => setTgChatId(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-zinc-400">Messages per Alert (1–10)</label>
              <Input
                type="number"
                min={1}
                max={10}
                value={tgRepeatCount}
                onChange={(e) => setTgRepeatCount(Number(e.target.value))}
              />
            </div>
          </div>

          {tgStatus && (
            <p className={`text-xs ${tgStatus.includes("failed") ? "text-red-400" : "text-emerald-400"}`}>
              {tgStatus}
            </p>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="sm" variant="secondary" onClick={detectTelegramChat} disabled={detectingTg}>
              <Search className="h-3.5 w-3.5" /> {detectingTg ? "Checking..." : "Detect Chat ID"}
            </Button>
            <Button size="sm" onClick={saveTelegramChannel}>
              <Save className="h-3.5 w-3.5" /> Save Telegram
            </Button>
            <Button size="sm" variant="outline" onClick={() => testChannel("telegram", false)}>
              <Send className="h-3.5 w-3.5" /> Test Telegram
            </Button>
          </div>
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
