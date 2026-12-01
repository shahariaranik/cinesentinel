import React, { useEffect, useState } from "react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import type { DetectedEventRow, ExecutionLogRow } from "@/types/database";
import { cn, formatDateTime } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";

export function ActivityPage() {
  const { user } = useAuth();
  const [events, setEvents] = useState<DetectedEventRow[]>([]);
  const [logs, setLogs] = useState<ExecutionLogRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user || !isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    Promise.all([
      supabase.from("detected_events").select("*").order("created_at", { ascending: false }).limit(50),
      supabase.from("monitor_execution_logs").select("*").order("started_at", { ascending: false }).limit(50),
    ]).then(([eRes, lRes]) => {
      if (eRes.data) setEvents(eRes.data);
      if (lRes.data) setLogs(lRes.data);
      setLoading(false);
    });
  }, [user]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-zinc-100">Activity & Execution Logs</h1>
        <p className="text-sm text-zinc-400">
          Real-time audit trail of detected changes and backend monitoring runs.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Detected Events</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {loading ? (
              <p className="text-sm text-zinc-500">Loading...</p>
            ) : events.length === 0 ? (
              <p className="text-sm text-zinc-500 py-6 text-center">No events recorded yet.</p>
            ) : (
              events.map((ev) => (
                <div key={ev.id} className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-zinc-100">{ev.title}</span>
                    <Badge
                      className={cn(
                        ev.severity === "critical"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : ev.severity === "high"
                          ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                          : "bg-zinc-800 text-zinc-300 border-zinc-700"
                      )}
                    >
                      {ev.severity}
                    </Badge>
                  </div>
                  <p className="text-xs text-zinc-400 mt-1">{ev.description}</p>
                  <p className="text-[11px] text-zinc-500 mt-1.5">{formatDateTime(ev.created_at)}</p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Backend Execution Logs</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {loading ? (
              <p className="text-sm text-zinc-500">Loading...</p>
            ) : logs.length === 0 ? (
              <p className="text-sm text-zinc-500 py-6 text-center">No execution logs yet.</p>
            ) : (
              logs.map((l) => (
                <div
                  key={l.id}
                  className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-xs"
                >
                  <div>
                    <span
                      className={cn(
                        "font-semibold uppercase",
                        l.status === "success"
                          ? "text-emerald-400"
                          : l.status === "error"
                          ? "text-red-400"
                          : "text-amber-400"
                      )}
                    >
                      {l.status}
                    </span>
                    <span className="text-zinc-400 ml-2">
                      {l.duration_ms}ms {l.changes_detected ? "· Changes detected" : ""}
                    </span>
                    {l.error_message && <p className="text-red-400 mt-0.5">{l.error_message}</p>}
                  </div>
                  <span className="text-zinc-500">{formatDateTime(l.started_at)}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
