import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ExternalLink, Film, RefreshCw, Save, Ticket } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import type {
  DetectedEventRow,
  ExecutionLogRow,
  MonitorRow,
  NotificationJobRow,
  SnapshotRow,
} from "@/types/database";
import { cn, formatDateTime, formatRelativeTime, STATUS_META } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input } from "@/components/ui/primitives";
import { Switch } from "@/components/ui/switch";

export function MonitorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [monitor, setMonitor] = useState<MonitorRow | null>(null);
  const [events, setEvents] = useState<DetectedEventRow[]>([]);
  const [logs, setLogs] = useState<ExecutionLogRow[]>([]);
  const [snapshots, setSnapshots] = useState<SnapshotRow[]>([]);
  const [notifs, setNotifs] = useState<NotificationJobRow[]>([]);
  const [tab, setTab] = useState<"history" | "notifications" | "errors" | "data" | "config">("history");
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);

  // Config state
  const [intervalMinutes, setIntervalMinutes] = useState(1);
  const [targetUrl, setTargetUrl] = useState("");
  const [isEnabled, setIsEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadDetail = useCallback(async () => {
    if (!id) return;
    const [mRes, eRes, lRes, sRes, nRes] = await Promise.all([
      supabase.from("monitors").select("*").eq("id", id).single(),
      supabase.from("detected_events").select("*").eq("monitor_id", id).order("created_at", { ascending: false }).limit(50),
      supabase.from("monitor_execution_logs").select("*").eq("monitor_id", id).order("started_at", { ascending: false }).limit(50),
      supabase.from("monitor_snapshots").select("*").eq("monitor_id", id).order("created_at", { ascending: false }).limit(10),
      supabase.from("notification_jobs").select("*").eq("monitor_id", id).order("created_at", { ascending: false }).limit(30),
    ]);

    if (mRes.data) {
      setMonitor(mRes.data);
      setIntervalMinutes(mRes.data.interval_minutes);
      setTargetUrl(mRes.data.target_url);
      setIsEnabled(mRes.data.is_enabled);
    }
    if (eRes.data) setEvents(eRes.data);
    if (lRes.data) setLogs(lRes.data);
    if (sRes.data) setSnapshots(sRes.data);
    if (nRes.data) setNotifs(nRes.data);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  const handleCheckNow = async () => {
    if (!monitor) return;
    setChecking(true);
    try {
      const { data, error } = await supabase.functions.invoke("monitor-run", {
        body: { monitorId: monitor.id, force: true },
      });
      if (error) throw error;
      toast.success(`Check complete: ${data?.results?.[0]?.status ?? "done"}`);
      loadDetail();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Check failed");
    } finally {
      setChecking(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!monitor) return;
    setSaving(true);
    const { error } = await supabase
      .from("monitors")
      .update({
        interval_minutes: Math.max(1, Number(intervalMinutes) || 1),
        target_url: targetUrl,
        is_enabled: isEnabled,
        status: isEnabled ? (monitor.status === "paused" ? "monitoring" : monitor.status) : "paused",
      })
      .eq("id", monitor.id);
    setSaving(false);
    if (error) toast.error(error.message);
    else {
      toast.success("Monitor configuration updated");
      loadDetail();
    }
  };

  if (loading) return <div className="p-8 text-center text-zinc-400">Loading monitor...</div>;
  if (!monitor) return <div className="p-8 text-center text-zinc-400">Monitor not found.</div>;

  const meta = STATUS_META[monitor.status] ?? STATUS_META.idle;
  const errorLogs = logs.filter((l) => l.status === "error");
  const latestSnapshot = snapshots[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <Button variant="ghost" size="sm" asChild>
          <Link to="/monitors">
            <ArrowLeft className="h-4 w-4" /> Back to Monitors
          </Link>
        </Button>
        <Button size="sm" onClick={handleCheckNow} disabled={checking}>
          <RefreshCw className={cn("h-3.5 w-3.5", checking && "animate-spin")} /> Check Now
        </Button>
      </div>

      {/* Header Card */}
      <Card>
        <CardContent className="p-6 flex flex-col md:flex-row gap-6">
          <div className="w-28 sm:w-32 shrink-0">
            <div className="aspect-[2/3] rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 flex items-center justify-center">
              {monitor.poster_url ? (
                <img src={monitor.poster_url} alt={monitor.movie_name} className="h-full w-full object-cover" />
              ) : (
                <Film className="h-8 w-8 text-zinc-700" />
              )}
            </div>
          </div>

          <div className="flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-2xl font-bold text-zinc-100">{monitor.movie_name}</h1>
              <Badge className={meta.colorClass}>{meta.label}</Badge>
              {monitor.booking_status === "available" && monitor.official_booking_url && (
                <Button size="sm" asChild>
                  <a href={monitor.official_booking_url} target="_blank" rel="noreferrer">
                    <Ticket className="h-3.5 w-3.5" /> Book Tickets
                  </a>
                </Button>
              )}
            </div>

            {monitor.synopsis && <p className="text-sm text-zinc-400">{monitor.synopsis}</p>}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-2">
              <div>
                <span className="text-zinc-500">Interval</span>
                <p className="font-medium text-zinc-200 mt-0.5">Every {monitor.interval_minutes} min</p>
              </div>
              <div>
                <span className="text-zinc-500">Last Check</span>
                <p className="font-medium text-zinc-200 mt-0.5">{formatRelativeTime(monitor.last_checked_at)}</p>
              </div>
              <div>
                <span className="text-zinc-500">Next Check</span>
                <p className="font-medium text-zinc-200 mt-0.5">
                  {monitor.is_enabled ? formatRelativeTime(monitor.next_check_at) : "Paused"}
                </p>
              </div>
              <div>
                <span className="text-zinc-500">Started</span>
                <p className="font-medium text-zinc-200 mt-0.5">{formatDateTime(monitor.started_at)}</p>
              </div>
            </div>

            {monitor.official_movie_url && (
              <a
                href={monitor.official_movie_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-emerald-400 hover:underline pt-1"
              >
                {monitor.official_movie_url} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-zinc-800 pb-2">
        {(
          [
            ["history", `Detection History (${events.length})`],
            ["notifications", `Notifications (${notifs.length})`],
            ["errors", `Error Logs (${errorLogs.length})`],
            ["data", "Normalized Data"],
            ["config", "Configuration"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn(
              "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
              tab === key
                ? "bg-zinc-800 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "history" && (
        <Card>
          <CardContent className="p-4 space-y-2.5">
            {events.length === 0 ? (
              <p className="text-sm text-zinc-500 py-6 text-center">No detected events yet.</p>
            ) : (
              events.map((ev) => (
                <div key={ev.id} className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-3">
                  <div className="flex justify-between gap-2">
                    <span className="text-sm font-medium text-zinc-100">{ev.title}</span>
                    <span className="text-xs text-zinc-500">{formatDateTime(ev.created_at)}</span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1">{ev.description}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {tab === "notifications" && (
        <Card>
          <CardContent className="p-4 space-y-2.5">
            {notifs.length === 0 ? (
              <p className="text-sm text-zinc-500 py-6 text-center">No notifications sent for this monitor yet.</p>
            ) : (
              notifs.map((n) => (
                <div key={n.id} className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-3 flex justify-between items-center gap-3">
                  <div>
                    <p className="text-sm font-medium text-zinc-100">
                      [{n.channel.toUpperCase()}] {n.payload?.title ?? "Alert"}
                    </p>
                    <p className="text-xs text-zinc-400">{formatDateTime(n.created_at)}</p>
                  </div>
                  <Badge className="capitalize">{n.status}</Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {tab === "errors" && (
        <Card>
          <CardContent className="p-4 space-y-2.5">
            {errorLogs.length === 0 ? (
              <p className="text-sm text-zinc-500 py-6 text-center">Zero errors recorded.</p>
            ) : (
              errorLogs.map((l) => (
                <div key={l.id} className="rounded-lg border border-red-500/20 bg-red-500/5 p-3">
                  <div className="flex justify-between text-xs text-red-300">
                    <span>{l.error_message || "Execution error"}</span>
                    <span>{formatDateTime(l.started_at)}</span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {tab === "data" && (
        <Card>
          <CardHeader>
            <CardTitle>Latest Normalized Snapshot</CardTitle>
          </CardHeader>
          <CardContent>
            {latestSnapshot ? (
              <pre className="text-xs text-zinc-300 bg-zinc-950 border border-zinc-800 rounded-lg p-4 overflow-x-auto max-h-[480px]">
                {JSON.stringify(latestSnapshot.normalized_data, null, 2)}
              </pre>
            ) : (
              <p className="text-sm text-zinc-500 py-6 text-center">No snapshot captured yet. Run "Check Now".</p>
            )}
          </CardContent>
        </Card>
      )}

      {tab === "config" && (
        <Card>
          <CardHeader>
            <CardTitle>Monitor Configuration</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveConfig} className="space-y-4 max-w-lg">
              <div className="flex items-center justify-between">
                <span className="text-sm text-zinc-200">Monitoring Enabled</span>
                <Switch checked={isEnabled} onCheckedChange={setIsEnabled} />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-zinc-400">Monitoring Interval (minutes)</label>
                <Input
                  type="number"
                  min={1}
                  max={1440}
                  value={intervalMinutes}
                  onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-zinc-400">Monitored URL</label>
                <Input value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} />
              </div>
              <Button type="submit" disabled={saving}>
                <Save className="h-4 w-4" /> Save Changes
              </Button>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
