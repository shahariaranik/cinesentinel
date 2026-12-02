import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Film, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import type { MonitorRow } from "@/types/database";
import { cn, formatRelativeTime, STATUS_META } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge, Input } from "@/components/ui/primitives";
import { Switch } from "@/components/ui/switch";

export function MonitorsPage() {
  const { user } = useAuth();
  const [monitors, setMonitors] = useState<MonitorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);

  // Form state
  const [movieName, setMovieName] = useState("");
  const [targetUrl, setTargetUrl] = useState("https://starcineplex.com/movies");
  const [movieSlug, setMovieSlug] = useState("");
  const [intervalMinutes, setIntervalMinutes] = useState(1);
  const [priority, setPriority] = useState<"low" | "normal" | "high" | "critical">("high");
  const [saving, setSaving] = useState(false);

  const loadMonitors = useCallback(async () => {
    if (!user || !isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    const { data, error } = await supabase
      .from("monitors")
      .select("*")
      .order("created_at", { ascending: true });
    if (error) toast.error(error.message);
    if (data) setMonitors(data);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    loadMonitors();
  }, [loadMonitors]);

  const handleAddMonitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !movieName.trim()) return;
    setSaving(true);
    try {
      const slug =
        movieSlug.trim() ||
        movieName
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");

      const { data: mon, error } = await supabase
        .from("monitors")
        .insert({
          user_id: user.id,
          movie_name: movieName.trim(),
          target_url: targetUrl.trim() || "https://starcineplex.com/movies",
          movie_slug: slug,
          interval_minutes: Math.max(1, Number(intervalMinutes) || 1),
          priority,
          status: "monitoring",
          is_enabled: true,
          started_at: new Date().toISOString(),
          next_check_at: new Date().toISOString(),
        })
        .select("*")
        .single();

      if (error) throw error;

      await Promise.all([
        supabase.from("monitor_configs").insert({ monitor_id: mon.id, user_id: user.id }),
        supabase.from("monitoring_health").insert({ monitor_id: mon.id, user_id: user.id }),
      ]);

      // Trigger an immediate initial check right after creating the monitor
      const { data: runData } = await supabase.functions.invoke("monitor-run", {
        body: { monitorId: mon.id, force: true },
      });

      const stage = runData?.results?.[0]?.status;
      toast.success(
        stage
          ? `Monitor created & checked: ${stage.replace(/_/g, " ")}`
          : `Monitor created for ${movieName.trim()}`
      );
      setMovieName("");
      setMovieSlug("");
      setShowAdd(false);
      loadMonitors();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create monitor");
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (m: MonitorRow, checked: boolean) => {
    const { error } = await supabase
      .from("monitors")
      .update({
        is_enabled: checked,
        status: checked ? "monitoring" : "paused",
        next_check_at: checked ? new Date().toISOString() : null,
      })
      .eq("id", m.id);
    if (error) toast.error(error.message);
    else loadMonitors();
  };

  const handleDelete = async (m: MonitorRow) => {
    if (!confirm(`Delete monitor for "${m.movie_name}"?`)) return;
    const { error } = await supabase.from("monitors").delete().eq("id", m.id);
    if (error) toast.error(error.message);
    else {
      toast.success("Monitor deleted");
      loadMonitors();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-100">Monitors</h1>
          <p className="text-sm text-zinc-400">
            Manage tracked movies on Star Cineplex Bangladesh.
          </p>
        </div>
        <Button onClick={() => setShowAdd((v) => !v)}>
          <Plus className="h-4 w-4" />
          Add Monitor
        </Button>
      </div>

      {showAdd && (
        <Card className="border-emerald-500/30">
          <CardHeader>
            <CardTitle>Add Movie Monitor</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAddMonitor} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Movie Name *</label>
                <Input
                  required
                  placeholder="e.g. Dune: Part Three"
                  value={movieName}
                  onChange={(e) => setMovieName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">
                  Optional Movie Slug / Identifier
                </label>
                <Input
                  placeholder="e.g. dune-part-three"
                  value={movieSlug}
                  onChange={(e) => setMovieSlug(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Target Website URL</label>
                <Input
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Interval (min)</label>
                  <Input
                    type="number"
                    min={1}
                    max={1440}
                    value={intervalMinutes}
                    onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-300">Priority</label>
                  <select
                    value={priority}
                    onChange={(e) =>
                      setPriority(e.target.value as "low" | "normal" | "high" | "critical")
                    }
                    className="flex h-9 w-full rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 text-sm text-zinc-100"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="normal">Normal</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setShowAdd(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving && <RefreshCw className="h-4 w-4 animate-spin" />}
                  Create Monitor
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-zinc-900/60 border border-zinc-800 animate-pulse" />
          ))}
        </div>
      ) : monitors.length === 0 ? (
        <Card>
          <CardContent className="p-10 text-center space-y-3">
            <Film className="h-10 w-10 text-zinc-600 mx-auto" />
            <p className="text-zinc-300 font-medium">No monitors yet</p>
            <p className="text-sm text-zinc-500">Click "Add Monitor" to start tracking a movie.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {monitors.map((m) => {
            const meta = STATUS_META[m.status] ?? STATUS_META.idle;
            return (
              <Card key={m.id} className="hover:border-zinc-700 transition-colors">
                <CardContent className="p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="h-16 w-12 rounded-lg overflow-hidden bg-zinc-950 border border-zinc-800 shrink-0 flex items-center justify-center">
                      {m.poster_url ? (
                        <img src={m.poster_url} alt={m.movie_name} className="h-full w-full object-cover" />
                      ) : (
                        <Film className="h-5 w-5 text-zinc-700" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/monitors/${m.id}`}
                          className="font-display font-semibold text-zinc-100 hover:text-emerald-400 truncate"
                        >
                          {m.movie_name}
                        </Link>
                        <Badge className={meta.colorClass}>
                          <span className={cn("h-1.5 w-1.5 rounded-full", meta.dotClass)} />
                          {meta.label}
                        </Badge>
                      </div>
                      <p className="text-xs text-zinc-400 mt-1">
                        Every {m.interval_minutes}m · Last checked {formatRelativeTime(m.last_checked_at)} ·
                        Booking: <span className="uppercase font-medium">{m.booking_status}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 self-end sm:self-center">
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-zinc-400">{m.is_enabled ? "On" : "Off"}</span>
                      <Switch
                        checked={m.is_enabled}
                        onCheckedChange={(checked) => handleToggleEnabled(m, checked)}
                      />
                    </div>
                    <Button size="sm" variant="outline" asChild>
                      <Link to={`/monitors/${m.id}`}>Details</Link>
                    </Button>
                    {m.official_movie_url && (
                      <Button size="icon" variant="ghost" asChild>
                        <a href={m.official_movie_url} target="_blank" rel="noreferrer" title="Official page">
                          <ExternalLink className="h-4 w-4" />
                        </a>
                      </Button>
                    )}
                    <Button
                      size="icon"
                      variant="ghost"
                      className="text-zinc-400 hover:text-red-400"
                      onClick={() => handleDelete(m)}
                      title="Delete monitor"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
