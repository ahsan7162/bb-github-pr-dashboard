// PR alerts on the client: toasts as they arrive, the My PRs badge, the "new
// since you last looked" strip, and the test button on the plugin's settings
// page. System notifications are sent by the server (see pushAlerts).
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useBbNavigate, useRealtime, useRpc, useSettings, type ExperimentalBadge } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import { ALERTS_NEW, ALERTS_SEEN, alertDetail, type Alert } from "./prs";
import { Ago, RISE, stagger } from "./parts";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const ICON: Record<Alert["kind"], { name: string; className: string }> = {
  ci: { name: "CircleX", className: "text-destructive" },
  comment: { name: "MessageSquare", className: "text-warning-text" },
  test: { name: "BellDot", className: "text-muted-foreground" },
};

/** Realtime payloads come from our server, but check the shape before use. */
function alertsIn(payload: unknown): Alert[] {
  const alerts = (payload as { alerts?: unknown } | null)?.alerts;
  return Array.isArray(alerts)
    ? alerts.filter((a): a is Alert => typeof a?.id === "string" && typeof a?.headline === "string")
    : [];
}

function useOpenAlert() {
  const nav = useBbNavigate();
  return useCallback(
    (a: Alert) => nav.toPluginPanel("prs", a.number > 0 ? { subPath: `${a.repo}/${a.number}` } : undefined),
    [nav],
  );
}

/** How alerts may reach you, from the plugin settings; everything is on until settings load. */
function useAlertPrefs() {
  const values = useSettings().values;
  return {
    toasts: values?.showToasts !== false,
    badge: values?.showBadge !== false,
  };
}

/** Mounted once per window: shows each new alert as it lands. */
export function AlertListener() {
  const open = useOpenAlert();
  // A ref, so a realtime handler registered earlier still sees the latest settings.
  const current = useAlertPrefs();
  const prefs = useRef(current);
  prefs.current = current;
  useRealtime(ALERTS_NEW, (payload) => {
    for (const a of alertsIn(payload)) {
      if (prefs.current.toasts) {
        toast(a.headline, { description: alertDetail(a), action: { label: "Open", onClick: () => open(a) } });
      }
    }
  });
  return null;
}

function useAlerts() {
  const rpc = useRpc<typeof rpcContract>();
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(() => {
    rpc.call("alerts_list").then((r) => setUnread(r.unread), () => {});
  }, [rpc]);
  useEffect(refresh, [refresh]);
  useRealtime(ALERTS_NEW, refresh);
  useRealtime(ALERTS_SEEN, refresh);
  return unread;
}

/** The red count on the My PRs rail icon. */
export function useAlertBadge(): ExperimentalBadge | null {
  const unread = useAlerts();
  const { badge } = useAlertPrefs();
  return badge && unread > 0
    ? { count: unread, tone: "critical", label: `${unread} new PR alert${unread === 1 ? "" : "s"}` }
    : null;
}

/** On a PR's page: its alert is looked at, so later news about it notifies you again. */
export function useSeeAlerts(repo: string, number: number) {
  const rpc = useRpc<typeof rpcContract>();
  const see = useCallback(() => {
    if (document.visibilityState === "visible") void rpc.call("alerts_see_pr", { repo, number }).catch(() => {});
  }, [rpc, repo, number]);
  useEffect(() => {
    see();
    document.addEventListener("visibilitychange", see);
    return () => document.removeEventListener("visibilitychange", see);
  }, [see]);
  useRealtime(ALERTS_NEW, see);
}

/** Why alerts stopped, while they have, and what arrived since you last opened My PRs; opening the page marks it seen. */
export function AlertsStrip() {
  const rpc = useRpc<typeof rpcContract>();
  const open = useOpenAlert();
  const [shown, setShown] = useState<Alert[]>([]);
  const [paused, setPaused] = useState<string | null>(null);
  const catchUp = useCallback(() => {
    rpc.call("alerts_list").then((r) => {
      setPaused(r.paused);
      const unread = r.alerts.filter((a) => !a.seen);
      if (unread.length === 0) return;
      setShown((prev) => [...unread, ...prev.filter((p) => !unread.some((u) => u.id === p.id || (u.number > 0 && u.repo === p.repo && u.number === p.number)))]);
      // A page left open in a hidden window has not been looked at.
      if (document.visibilityState === "visible") void rpc.call("alerts_mark_seen").catch(() => {});
    }, () => {});
  }, [rpc]);
  useEffect(() => {
    catchUp();
    document.addEventListener("visibilitychange", catchUp);
    return () => document.removeEventListener("visibilitychange", catchUp);
  }, [catchUp]);
  useRealtime(ALERTS_NEW, catchUp);
  return (
    <>
    {paused ? (
      <div role="status" className="flex items-start gap-3 rounded-[var(--prd-radius-panel)] border border-border px-4 py-3 text-xs">
        <Icon name="BellDot" className="size-3.5 shrink-0 text-warning-text" aria-hidden />
        <span className="min-w-0">
          <span className="block font-semibold">Alerts paused</span>
          <span className="block break-words text-muted-foreground">{paused}</span>
        </span>
      </div>
    ) : null}
    {shown.length > 0 ? (
    <section aria-label="New alerts" className="overflow-hidden rounded-[var(--prd-radius-panel)] border border-border">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3 text-xs">
        <Icon name="BellDot" className="size-3.5 text-destructive" aria-hidden />
        <span className="font-semibold">New since you last looked</span>
        <span className="rounded-full bg-destructive/10 px-1.5 tabular-nums text-destructive">{shown.length}</span>
        <button
          onClick={() => setShown([])}
          className="ml-auto rounded-[var(--prd-radius-control)] px-1.5 py-0.5 text-muted-foreground outline-none transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          Dismiss
        </button>
      </header>
      <ul className="divide-y divide-border">
        {shown.slice(0, 6).map((a, i) => (
          <li key={a.id} style={stagger(i)} className={RISE}>
            <button
              onClick={() => open(a)}
              className="group/alert flex w-full items-center gap-3 px-4 py-3 text-left outline-none transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className={cn("relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-full transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover/alert:-rotate-6 group-hover/alert:scale-110 motion-reduce:transition-none", ICON[a.kind].className)} aria-hidden>
                <span className="absolute inset-0 bg-current opacity-10" />
                <Icon name={ICON[a.kind].name} className="relative size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{a.headline}</span>
                <span className="block truncate text-xs text-muted-foreground">{alertDetail(a)}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground"><Ago iso={a.at} /></span>
            </button>
          </li>
        ))}
      </ul>
    </section>
    ) : null}
    </>
  );
}

/** Plugin settings page: what reaches you, and a test that goes through every path. */
export function NotificationSettings() {
  const rpc = useRpc<typeof rpcContract>();
  const [sending, setSending] = useState(false);
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Alerts show as bb toasts and a badge on My PRs. Desktop notifications go out through bb's Push notifications
        plugin, one per check, to the channels turned on there: desktop and web while a bb window is open, and your
        registered phones. The watcher runs on the bb server, so it pauses when bb is not running.
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={sending}
        onClick={() => {
          setSending(true);
          rpc.call("alerts_test").then(
            ({ push }) => {
              setSending(false);
              if (push.sent) toast.success(push.message);
              else toast.error(push.message);
            },
            (cause: unknown) => {
              setSending(false);
              toast.error(cause instanceof Error ? cause.message : String(cause));
            },
          );
        }}
      >
        <Icon name="BellDot" className="size-4" />
        Send test notification
      </Button>
    </div>
  );
}
