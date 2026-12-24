// bb-github-pr-dashboard — frontend entry: the "My PRs" page in the nav rail.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { ReactNode } from "react";
import { UrlLink, definePluginApp, experimental_usePluginId, useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./server";
import { FOCUS, SNOOZES, blockerTone, isSetAside, leadBlocker, matchesSearch, prFromUrl, prSteps, saidByStops, snoozeUntil, type Focus, type Pr, type PrList, type SetAside } from "./prs";
import "./tokens.css";
import { PrDetailView, openedFromLink, type ListPosition } from "./detail";
import { AlertListener, AlertsStrip, NotificationSettings, useAlertBadge } from "./alerts";
import {
  EmptyState,
  Glow,
  Kbd,
  KeyHelp,
  LineCount,
  Orb,
  Pill,
  RISE,
  Segmented,
  Skeleton,
  TONE_TEXT,
  Track,
  Ago,
  followPointer,
  prState,
  type Tone,
  reducedMotion,
  stagger,
  useGlide,
  useMinute,
} from "./parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

type Tab = "open" | "review" | "reviewed" | "assigned" | "merged" | "closed";

const EMPTY: Record<Tab, string> = {
  open: "You have no open pull requests.",
  review: "No reviews are waiting on you or your teams.",
  reviewed: "No open pull requests you reviewed.",
  assigned: "No open pull requests are assigned to you.",
  merged: "No merged pull requests yet.",
  closed: "No closed pull requests.",
};

// Survives remounts (bb remounts the page on resize or when you come back to
// it), so the last result shows at once while a refresh runs.
let cachedLists: Partial<Record<Tab, PrList>> = {};
let cachedCounts: Record<Tab, number> | null = null;
let cachedAskedYou: string[] = [];
let cachedAt: string | null = null;
let lastTab: Tab = "open";
let lastQuery = "";
let lastFocus: Focus | null = null;
// The list as last shown (filters and folds applied), for Previous and Next on a PR.
let listOrder: { repo: string; number: number }[] = [];
// Where you were in the list, and the row you opened, so coming back lands there.
let listScroll = 0;
let lastOpened: string | null = null;

// Repos you chose not to see, on every tab; kept across restarts. A hide list, so a new repo shows up.
const HIDDEN_KEY = "bb-github-pr-dashboard:hidden-repos";
// Repo groups you folded, as "tab:owner/name", so each tab keeps its own.
const COLLAPSED_KEY = "bb-github-pr-dashboard:collapsed-repos";
function loadList(key: string): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((r): r is string => typeof r === "string") : [];
  } catch {
    return [];
  }
}
function saveList(key: string, values: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(values));
  } catch {
    // storage can be unavailable; the choice then lasts for this visit
  }
}

// PRs marked Done or snoozed, by id.
const ASIDE_KEY = "bb-github-pr-dashboard:set-aside";
function loadAside(): Record<string, SetAside> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(ASIDE_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, SetAside>) : {};
  } catch {
    return {};
  }
}

// With a search or hidden repos, this many matches show at most.
const MATCHES_SHOWN = 100;

type HistoryTab = "merged" | "closed";
const cachedHistory: Partial<Record<HistoryTab, PrList>> = {};

/**
 * On Merged and Closed, every PR (prs_list has only the latest 30), so Repos and search reach them all.
 * Loaded only once `wanted`: Repos is open, a search is typed, or a repo is hidden.
 */
function useHistory(tab: Tab, wanted: boolean) {
  const rpc = useRpc<typeof rpcContract>();
  const state: HistoryTab | null = tab === "merged" || tab === "closed" ? tab : null;
  const [lists, setLists] = useState({ ...cachedHistory });
  const [busy, setBusy] = useState<HistoryTab | null>(null);
  const [failed, setFailed] = useState<HistoryTab | null>(null);
  const load = useCallback(
    (s: HistoryTab) => {
      setBusy(s);
      rpc
        .call("prs_history", { state: s })
        .then(
          (r) => {
            cachedHistory[s] = r;
            setLists({ ...cachedHistory });
            setFailed(null);
          },
          () => setFailed(s), // the latest 30 from prs_list stay on screen
        )
        .finally(() => setBusy((b) => (b === s ? null : b)));
    },
    [rpc],
  );
  useEffect(() => {
    // A failure is not retried on its own (Refresh does), so a GitHub outage never loops.
    if (state && wanted && !cachedHistory[state] && busy !== state && failed !== state) load(state);
  }, [state, wanted, load, busy, failed]);
  return {
    history: state ? lists[state] : undefined,
    loading: state !== null && busy === state,
    failed: state !== null && failed === state,
    reload: () => {
      if (state && (cachedHistory[state] || failed === state)) load(state);
    },
  };
}

/** A tab's PRs load when the tab is first opened (and again when My PRs opens); each request also brings every tab's count. */
function usePrs(tab: Tab) {
  const rpc = useRpc<typeof rpcContract>();
  const [lists, setLists] = useState(cachedLists);
  const [counts, setCounts] = useState(cachedCounts);
  const [askedYou, setAskedYou] = useState(cachedAskedYou);
  const [fetchedAt, setFetchedAt] = useState(cachedAt);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(
    (t: Tab, { forgetOthers = false } = {}) => {
      setLoading(true);
      if (forgetOthers) {
        // Now, not when the reply comes: a tab opened in between must load its own list and keep it.
        const mine = cachedLists[t];
        cachedLists = mine ? { [t]: mine } : {};
        setLists(cachedLists);
      }
      rpc
        .call("prs_list", { tab: t })
        .then(
          (r) => {
            cachedLists = { ...cachedLists, [t]: r.list };
            cachedCounts = r.counts;
            cachedAskedYou = r.askedYou;
            cachedAt = r.fetchedAt;
            setLists(cachedLists);
            setCounts(r.counts);
            setAskedYou(r.askedYou);
            setFetchedAt(r.fetchedAt);
            setError(null);
          },
          (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
        )
        .finally(() => setLoading(false));
    },
    [rpc],
  );
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current || !cachedLists[tab]) load(tab);
    opened.current = true;
  }, [tab, load]);
  return {
    lists,
    counts,
    askedYou,
    fetchedAt,
    error,
    loading,
    refetch: () => load(tab),
    /** After closing or reopening a PR: it moved tabs, so the others reload when next opened. */
    refetchAll: () => load(tab, { forgetOthers: true }),
  };
}

/** The row's colour: its leading blocker's, else its state's. */
function rowTone(pr: Pr, isOpen: boolean): Tone {
  if (!isOpen) return prState(pr).tone;
  const lead = leadBlocker(pr.blockers);
  if (pr.myReview?.stale && (!lead || blockerTone(lead) !== "bad")) return "warn";
  return lead ? blockerTone(lead) : "good";
}
const TONE_ICON: Record<Tone, string> = { bad: "CircleX", warn: "Clock", good: "CircleCheck", merged: "GitMerge", neutral: "Minus" };

const VERDICT: Record<string, { done: string; since: string }> = {
  APPROVED: { done: "You approved", since: "New commits since you approved" },
  CHANGES_REQUESTED: { done: "You requested changes", since: "New commits since you requested changes" },
  COMMENTED: { done: "You commented", since: "New commits since your review" },
  DISMISSED: { done: "Your review was dismissed", since: "Your review was dismissed" },
};

/** Your latest review on a Reviewed row: amber when it went stale and wants another look. */
function Verdict({ review }: { review: NonNullable<Pr["myReview"]> }) {
  const words = VERDICT[review.state] ?? { done: "You reviewed", since: "New commits since your review" };
  if (review.stale) return <Pill tone="warn" icon="RotateCcw">{words.since}</Pill>;
  return (
    <Pill tone={review.state === "APPROVED" ? "good" : "neutral"} icon={review.state === "APPROVED" ? "CircleCheck" : "MessageSquare"}>
      {words.done}
    </Pill>
  );
}

const ROW_CONTROL =
  "relative inline-grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-[color,background-color,scale] duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:scale-110 hover:bg-accent hover:text-foreground active:scale-90 motion-reduce:transition-none";

/** Done and Snooze on a row, or Bring back once it is set aside. */
function AsideControls({ number, aside, onAside }: { number: number; aside: boolean; onAside: (choice: "done" | "back" | keyof typeof SNOOZES) => void }) {
  if (aside) {
    return (
      <Button size="sm" variant="ghost" className="relative" aria-label={`Bring back #${number}`} onClick={() => onAside("back")}>
        Bring back
      </Button>
    );
  }
  return (
    <>
      <button
        type="button"
        aria-label={`Done with #${number}`}
        title="Done: hide until something new happens"
        onClick={() => onAside("done")}
        className={cn(ROW_CONTROL, "hover:text-success focus-visible:ring-2 focus-visible:ring-ring")}
      >
        <Icon name="Check" className="size-4" aria-hidden />
      </button>
      <span title="Snooze" className={cn(ROW_CONTROL, "focus-within:ring-2 focus-within:ring-ring")}>
        <Icon name="Clock" className="size-4" aria-hidden />
        <select
          aria-label={`Snooze #${number}`}
          value=""
          onChange={(e) => onAside(e.target.value as keyof typeof SNOOZES)}
          className="absolute inset-0 w-full cursor-pointer opacity-0"
        >
          <option value="" disabled>
            Snooze
          </option>
          {Object.entries(SNOOZES).map(([choice, label]) => (
            <option key={choice} value={choice}>
              {label}
            </option>
          ))}
        </select>
      </span>
    </>
  );
}

function PrRow({
  pr,
  index,
  askedYou,
  onOpen,
  showAuthor,
  aside,
  onAside,
}: {
  pr: Pr;
  /** Its place in the group, so rows arrive one after another. */
  index: number;
  askedYou: boolean;
  onOpen: () => void;
  showAuthor: boolean;
  aside: boolean;
  onAside: Parameters<typeof AsideControls>[0]["onAside"];
}) {
  const state = prState(pr);
  const isOpen = state.label === "Open" || state.label === "Draft";
  const tone = rowTone(pr, isOpen);
  const lead = leadBlocker(pr.blockers);
  const leadTone = lead ? blockerTone(lead) : "good";
  const steps = isOpen ? prSteps(pr) : null;
  return (
    <li
      data-glide={pr.id}
      style={stagger(index)}
      onPointerMove={followPointer}
      className={cn("group relative flex items-center gap-0.5 pr-3 first:rounded-t-[inherit] last:rounded-b-[inherit]", RISE)}
    >
      <Glow tone={tone} />
      <button
        onClick={onOpen}
        data-pr-row={pr.id}
        className="relative flex min-w-0 flex-1 items-center gap-4 rounded-[var(--prd-radius-panel)] py-4 pl-4 pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Orb icon={state.icon} label={state.label} tone={tone} steps={steps} />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="line-clamp-2 text-[length:var(--prd-text-row)] font-semibold leading-snug text-pretty">{pr.title}</span>
          {isOpen ? (
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
              {askedYou ? <Pill tone="warn">Asked you</Pill> : null}
              {pr.myReview ? <Verdict review={pr.myReview} /> : null}
              <span className={cn("inline-flex items-center gap-1.5 font-medium", TONE_TEXT[leadTone])}>
                <Icon name={TONE_ICON[leadTone]} className="size-3.5 shrink-0" aria-hidden />
                {lead ?? (pr.reviewDecision === "APPROVED" ? "Approved, ready to merge" : "Nothing blocking")}
              </span>
              {pr.failingChecks.length > 0 ? (
                <span className="min-w-0 truncate text-muted-foreground" title={pr.failingChecks.map((c) => (c.workflow ? `${c.workflow} › ${c.name}` : c.name)).join("\n")}>
                  {pr.failingChecks.map((c) => c.name).join(", ")}
                </span>
              ) : null}
              {/* The track says most of these once there is room for it. */}
              {pr.blockers.filter((b) => b !== lead).map((b) => (
                <span key={b} className={cn("inline-flex items-center gap-1.5 text-xs", saidByStops(b) && "@4xl/list:hidden", TONE_TEXT[blockerTone(b)])}>
                  <span className="size-1.5 rounded-full bg-current" aria-hidden />
                  {b}
                </span>
              ))}
            </span>
          ) : (
            <span className={cn("block text-sm font-medium", TONE_TEXT[tone])}>
              {pr.mergedAt ? "Merged" : "Closed without merging"} <Ago iso={pr.mergedAt ?? pr.closedAt ?? pr.updatedAt} />
            </span>
          )}
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="tabular-nums">#{pr.number}</span>
            {showAuthor ? <span>by {pr.author}</span> : null}
            <LineCount additions={pr.additions} deletions={pr.deletions} />
            {isOpen ? <span>updated <Ago iso={pr.updatedAt} /></span> : null}
          </span>
        </span>
        {steps ? <Track steps={steps} className="hidden w-[22rem] shrink-0 @4xl/list:grid" /> : null}
      </button>
      {isOpen ? <AsideControls number={pr.number} aside={aside} onAside={onAside} /> : null}
      <UrlLink href={pr.url} aria-label={`Open #${pr.number} on GitHub`} title="Open on GitHub" className={cn(ROW_CONTROL, "focus-visible:ring-2 focus-visible:ring-ring")}>
        <Icon name="ExternalLink" className="size-4" />
      </UrlLink>
    </li>
  );
}

const TILES: { id: Focus; label: string; icon: string; tone: Tone }[] = [
  { id: "ready", label: "Ready to merge", icon: "GitMerge", tone: "good" },
  { id: "failing", label: "CI failing", icon: "CircleX", tone: "bad" },
  { id: "changes", label: "Changes requested", icon: "FileDiff", tone: "bad" },
  { id: "comments", label: "Unresolved comments", icon: "MessageSquare", tone: "bad" },
];

/** The Open tab's totals. Click one to see only those PRs, again to see them all. */
function FocusTiles({ items, focus, onFocus }: { items: Pr[]; focus: Focus | null; onFocus: (focus: Focus | null) => void }) {
  return (
    <div role="group" aria-label="Show only" className="grid grid-cols-2 gap-3 @xl:grid-cols-4 @6xl:grid-cols-2">
      {TILES.map(({ id, label, icon, tone }, i) => {
        const value = items.filter(FOCUS[id]).length;
        const on = focus === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={on}
            disabled={value === 0 && !on}
            onClick={() => onFocus(on ? null : id)}
            style={stagger(i)}
            className={cn(
              "group/tile relative flex flex-col items-start overflow-hidden rounded-[var(--prd-radius-panel)] p-4 text-left outline-none ring-inset transition-[scale,opacity,box-shadow] duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] focus-visible:ring-2 focus-visible:ring-ring enabled:hover:scale-[1.02] enabled:active:scale-[0.97] motion-reduce:transition-none",
              value > 0 || on ? TONE_TEXT[tone] : "text-muted-foreground",
              on ? "ring-2 ring-current" : focus && "opacity-55 hover:opacity-100",
              RISE,
            )}
          >
            <span className={cn("absolute inset-0 bg-current transition-opacity duration-200 motion-reduce:transition-none", on ? "opacity-[0.16]" : "opacity-[0.07] group-enabled/tile:group-hover/tile:opacity-[0.12]")} aria-hidden />
            <Icon
              name={icon}
              className="absolute -bottom-4 -right-3 size-20 -rotate-12 opacity-10 transition-transform duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-enabled/tile:group-hover/tile:rotate-0 group-enabled/tile:group-hover/tile:scale-110 motion-reduce:transition-none"
              aria-hidden
            />
            {/* Keyed, so a new number pops in. */}
            <span key={value} className="relative block w-fit text-3xl font-semibold leading-none tracking-tight tabular-nums animate-[prd-pop_420ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none">
              {value}
            </span>
            <span className={cn("relative mt-2 block text-sm font-medium", value > 0 || on ? "text-foreground" : "text-muted-foreground")}>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function groupByRepo(items: Pr[]): [string, Pr[]][] {
  const groups = new Map<string, Pr[]>();
  for (const pr of items) groups.set(pr.repo, [...(groups.get(pr.repo) ?? []), pr]);
  return [...groups]; // insertion order: the repo with the most recent update first
}

function RepoHeader({
  repo,
  count,
  collapsed,
  onToggle,
  onHide,
}: {
  repo: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  onHide: () => void;
}) {
  const [owner, name] = repo.split("/");
  return (
    <h3 className="group/repo flex min-w-0 items-center gap-3 px-1 text-sm">
      <button
        onClick={onToggle}
        aria-expanded={!collapsed}
        title={collapsed ? `Show the PRs in ${repo}` : `Fold the PRs in ${repo}`}
        className="-ml-1 flex min-w-0 items-center gap-2 rounded-[var(--prd-radius-control)] px-1 py-0.5 outline-none transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon
          name="ChevronDown"
          className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-[var(--prd-hover)] ease-[var(--prd-ease-out)]", collapsed && "-rotate-90")}
          aria-hidden
        />
        <span className="truncate">
          <span className="text-muted-foreground">{owner}/</span>
          <span className="font-semibold">{name}</span>
        </span>
      </button>
      <span className="relative h-px min-w-20 flex-1 bg-border">
        <button
          onClick={onHide}
          title={`Hide ${repo}`}
          className="absolute right-0 top-1/2 -translate-y-1/2 rounded-[var(--prd-radius-control)] bg-background px-2 py-0.5 text-xs text-muted-foreground opacity-0 outline-none transition-[opacity,color,background-color] duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/repo:opacity-100"
        >
          Hide repo
        </button>
      </span>
      <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
    </h3>
  );
}

function ListView({
  prs: { lists, counts, askedYou, fetchedAt, error, loading, refetch },
  tab,
  setTab,
  onOpen,
}: {
  prs: ReturnType<typeof usePrs>;
  tab: Tab;
  setTab: (tab: Tab) => void;
  onOpen: (pr: Pr) => void;
}) {
  const list = lists[tab];
  const pluginId = experimental_usePluginId();
  const [query, setQueryState] = useState(lastQuery);
  const setQuery = (q: string) => {
    lastQuery = q;
    setQueryState(q);
  };
  const [picked, setPickedState] = useState(lastFocus);
  const setFocus = (f: Focus | null) => {
    lastFocus = f;
    setPickedState(f);
  };
  const focus = tab === "open" ? picked : null;
  const glide = useGlide<HTMLDivElement>();
  const [hidden, setHiddenState] = useState<string[]>(() => loadList(HIDDEN_KEY));
  const setHidden = (repos: string[]) => {
    saveList(HIDDEN_KEY, repos);
    setHiddenState(repos);
  };
  const toggleRepo = (repo: string) => setHidden(hidden.includes(repo) ? hidden.filter((r) => r !== repo) : [...hidden, repo]);
  const [collapsed, setCollapsedState] = useState<string[]>(() => loadList(COLLAPSED_KEY));
  const toggleCollapsed = (repo: string) => {
    const key = `${tab}:${repo}`;
    const next = collapsed.includes(key) ? collapsed.filter((k) => k !== key) : [...collapsed, key];
    saveList(COLLAPSED_KEY, next);
    setCollapsedState(next);
  };
  const [reposOpen, setReposOpen] = useState(false);
  const wantHistory = reposOpen || query.trim() !== "" || !!list?.items.some((p) => hidden.includes(p.repo));
  const { history, loading: historyLoading, failed: historyFailed, reload: reloadHistory } = useHistory(tab, wantHistory);
  // Merged and Closed filter and search their whole history once it has loaded.
  const source = history ?? list;
  // The choices on each tab are the repos in that tab's list; the hide list itself is shared by every tab.
  const perRepo = new Map<string, number>();
  for (const p of source?.items ?? []) perRepo.set(p.repo, (perRepo.get(p.repo) ?? 0) + 1);
  const repos = [...perRepo.keys()].sort();
  const hiddenCount = repos.filter((r) => hidden.includes(r)).length;
  const showAll = () => setHidden(hidden.filter((r) => !repos.includes(r)));
  const hideAll = () => setHidden([...new Set([...hidden, ...repos])]);
  const filtering = query.trim() !== "" || hiddenCount > 0 || focus !== null;
  const [asides, setAsides] = useState(loadAside);
  const [showAside, setShowAside] = useState(false);
  const now = useMinute() * 60_000; // a snooze that ends brings its row back while you watch
  const isAside = (p: Pr) => !p.mergedAt && !p.closedAt && isSetAside(p, asides[p.id], now);
  // Works from storage, not this page's copy: Undo can come after you left the list, or from another bb window.
  const setAside = (id: string, entry: SetAside | null) => {
    const { [id]: _, ...rest } = loadAside();
    const next = Object.fromEntries([
      // shortcut: Done entries of PRs you never see again stay until 500 newer ones push them out.
      ...Object.entries(rest).filter(([, e]) => e.until === null || Date.parse(e.until) > Date.now()).slice(-499),
      ...(entry ? [[id, entry] as const] : []),
    ]);
    try {
      localStorage.setItem(ASIDE_KEY, JSON.stringify(next));
    } catch {
      // storage can be unavailable; the choice then lasts for this visit
    }
    setAsides(next);
  };
  const onAside = (pr: Pr, choice: "done" | "back" | keyof typeof SNOOZES) => {
    if (choice === "back") return setAside(pr.id, null);
    const until = choice === "done" ? null : snoozeUntil(choice, new Date()).toISOString();
    // The row goes away, so focus moves to the one after it.
    const rows = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-pr-row]") ?? []);
    const at = rows.findIndex((r) => r.dataset.prRow === pr.id);
    if (!showAside) (rows[at + 1] ?? rows[at - 1])?.focus({ preventScroll: true });
    setAside(pr.id, { updatedAt: pr.updatedAt, until });
    toast(choice === "done" ? `#${pr.number} is done until something new happens` : `#${pr.number} snoozed ${SNOOZES[choice].replace(/^./, (c) => c.toLowerCase())}`, {
      action: { label: "Undo", onClick: () => setAside(pr.id, null) },
    });
  };
  const found = source?.items.filter((p) => !hidden.includes(p.repo) && matchesSearch(p, query));
  const asideCount = found?.filter(isAside).length ?? 0;
  // What the tiles count; one that is picked then narrows the rows, never the counts.
  const pool = showAside ? found : found?.filter((p) => !isAside(p));
  const matches = focus ? pool?.filter(FOCUS[focus]) : pool;
  // Unfiltered, a tab shows the page prs_list loaded; filtered, up to MATCHES_SHOWN matches from everything.
  const items = matches?.slice(0, filtering ? MATCHES_SHOWN : (list?.items.length ?? 0));
  const inHidden = source?.items.filter((p) => hidden.includes(p.repo)).length ?? 0;
  const groups = items ? groupByRepo(items) : [];
  const isFolded = (repo: string) => collapsed.includes(`${tab}:${repo}`);
  const allFolded = groups.length > 0 && groups.every(([repo]) => isFolded(repo));
  const foldAll = (fold: boolean) => {
    const keys = groups.map(([repo]) => `${tab}:${repo}`);
    const next = fold ? [...new Set([...collapsed, ...keys])] : collapsed.filter((k) => !keys.includes(k));
    saveList(COLLAPSED_KEY, next);
    setCollapsedState(next);
  };
  useEffect(() => {
    listOrder = groups.filter(([repo]) => !isFolded(repo)).flatMap(([, prs]) => prs.map((p) => ({ repo: p.repo, number: p.number })));
  });

  // Coming back from a PR: focus its row, so j/k and Enter carry on from there.
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!lastOpened) return;
    root.current?.querySelector<HTMLElement>(`[data-pr-row="${CSS.escape(lastOpened)}"]`)?.focus({ preventScroll: true });
    lastOpened = null;
  }, []);
  // j/k between PRs (Enter opens the focused one), / to search; never while typing or in a dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !["j", "k", "/"].includes(e.key)) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t && t !== document.body && !root.current?.contains(t)) return;
      if (t?.closest("input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog]")) return;
      e.preventDefault();
      if (e.key === "/") return search.current?.focus();
      const rows = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-pr-row]") ?? []);
      const at = rows.indexOf(document.activeElement as HTMLElement);
      const forward = e.key === "j";
      const next = rows[at < 0 ? (forward ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, at + (forward ? 1 : -1)))];
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Wide tabs, Open tab: alerts and totals move to a right column beside the PRs.
  const side = tab === "open" && !!pool && (pool.length > 0 || focus !== null);
  return (
    <>
    <KeyHelp
      page={root}
      keys={[
        [["j", "k"], "Next and previous pull request"],
        [["↵"], "Open the focused one"],
        [["/"], "Search"],
      ]}
    />
    <div ref={root} className="space-y-6">
      <div className="flex items-center gap-2">
        <Segmented
          label="Pull request state"
          value={tab}
          onChange={setTab}
          options={[
            { id: "open", label: "Open", icon: "GitPullRequest", tone: "good", count: counts?.open },
            {
              id: "review",
              label: "Review requested",
              icon: "Eye",
              count: counts?.review,
              // Amber only when someone asked for you by name; team requests are nearly always there.
              countTone: askedYou.length > 0 ? "warn" : "neutral",
            },
            {
              id: "reviewed",
              label: "Reviewed",
              icon: "CircleCheck",
              count: counts?.reviewed,
              // Amber when a PR you reviewed changed since: it wants another look.
              countTone: lists.reviewed?.items.some((p) => p.myReview?.stale) ? "warn" : "neutral",
            },
            { id: "assigned", label: "Assigned", icon: "UserRound", count: counts?.assigned },
            { id: "merged", label: "Merged", icon: "GitMerge", tone: "merged", count: counts?.merged },
            { id: "closed", label: "Closed", icon: "GitPullRequestClosed", tone: "bad", count: counts?.closed },
          ]}
        />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <UrlLink
            href={`/settings/plugins/${pluginId}`}
            aria-label="Notification settings"
            title="Notification settings"
            className="inline-flex size-9 items-center justify-center rounded-[var(--prd-radius-control)] text-muted-foreground transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:bg-accent hover:text-foreground"
          >
            <Icon name="BellDot" className="size-4" />
          </UrlLink>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh"
            disabled={loading}
            onClick={() => {
              refetch();
              reloadHistory();
            }}
          >
            <Icon name="RotateCcw" className={cn("size-4", loading && "motion-safe:animate-spin")} />
          </Button>
        </div>
      </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {repos.length > 0 ? (
            <>
            <div className="relative w-full max-w-sm">
              <Icon name="Search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                ref={search}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, #number, repo or author"
                aria-label="Search pull requests"
                className="rounded-[var(--prd-radius-control)] pl-9 pr-9"
              />
              {query ? null : (
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" aria-hidden>
                  <Kbd>/</Kbd>
                </span>
              )}
            </div>
            <Button variant="outline" size="sm" aria-expanded={reposOpen} onClick={() => setReposOpen(!reposOpen)}>
              <Icon name="SlidersHorizontal" className="size-3.5" />
              Repos
              <span className="tabular-nums text-muted-foreground">
                {hiddenCount > 0 ? `${repos.length - hiddenCount} of ${repos.length}` : repos.length}
              </span>
            </Button>
            {inHidden > 0 ? (
              <span className="text-xs text-muted-foreground">
                {inHidden} PR{inHidden === 1 ? "" : "s"} on this tab in hidden repos
              </span>
            ) : null}
            {asideCount > 0 ? (
              <Button variant="ghost" size="sm" aria-pressed={showAside} onClick={() => setShowAside(!showAside)}>
                {asideCount} done or snoozed · {showAside ? "Hide" : "Show"}
              </Button>
            ) : null}
            {groups.length > 1 ? (
              <Button variant="ghost" size="sm" onClick={() => foldAll(!allFolded)}>
                <Icon name={allFolded ? "ChevronDown" : "ChevronUp"} className="size-3.5" />
                {allFolded ? "Expand all" : "Collapse all"}
              </Button>
            ) : null}
            {historyLoading ? (
              <span className="text-xs text-muted-foreground">Loading all {list?.total} for Repos and search…</span>
            ) : historyFailed ? (
              <span className="text-xs text-warning-text">Could not load the older ones; Repos and search cover the latest {list?.items.length}.</span>
            ) : filtering && list && !history && list.items.length < list.total ? (
              <span className="text-xs text-muted-foreground">Repos and search cover the latest {list.items.length} of {list.total}.</span>
            ) : null}
            </>
            ) : null}
            <div className="ml-auto flex items-center gap-2">
              {fetchedAt ? (
                <span className="hidden text-xs text-muted-foreground sm:inline">Updated <Ago iso={fetchedAt} /></span>
              ) : null}
              <AccountPicker />
            </div>
          </div>
          {repos.length > 0 && reposOpen ? (
            <div role="group" aria-label="Repos to show" className="flex flex-wrap items-center gap-2 rounded-[var(--prd-radius-panel)] border border-border p-4">
              {repos.map((r) => {
                const shown = !hidden.includes(r);
                return (
                  <button
                    key={r}
                    aria-pressed={shown}
                    onClick={() => toggleRepo(r)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs outline-none transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] focus-visible:ring-2 focus-visible:ring-ring",
                      shown
                        ? "border-border bg-muted text-foreground hover:bg-muted/60"
                        : "border-dashed border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon name={shown ? "CircleCheck" : "Circle"} className="size-3.5" aria-hidden />
                    {r}
                    <span className="tabular-nums text-muted-foreground">{perRepo.get(r)}</span>
                  </button>
                );
              })}
              <span className="ml-auto flex gap-1">
                <Button variant="ghost" size="sm" disabled={hiddenCount === 0} onClick={showAll}>
                  Select all
                </Button>
                <Button variant="ghost" size="sm" disabled={hiddenCount === repos.length} onClick={hideAll}>
                  Deselect all
                </Button>
              </span>
            </div>
          ) : null}
        </div>
      {error ? (
        <div role="alert" className="rounded-[var(--prd-radius-panel)] border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}
      {/* Same tree on every tab, so the alerts strip never remounts (it marks alerts seen on mount). */}
      <div className={cn("grid gap-6", side && "@6xl:grid-cols-[minmax(0,1fr)_22rem] @6xl:items-start @6xl:gap-8")}>
        <aside className={cn("min-w-0 space-y-6 empty:hidden", side && "@6xl:sticky @6xl:top-3 @6xl:col-start-2 @6xl:row-start-1")}>
          <AlertsStrip />
          {side ? <FocusTiles items={pool} focus={focus} onFocus={setFocus} /> : null}
        </aside>
        <div className={cn("@container/list min-w-0 space-y-6", side && "@6xl:col-start-1 @6xl:row-start-1")}>
      {source === undefined || matches === undefined || items === undefined ? (
        error ? null : <Skeleton rows={4} />
      ) : (
        <>
          {source.items.length === 0 ? (
            <EmptyState icon="GitPullRequest">{EMPTY[tab]}</EmptyState>
          ) : items.length === 0 ? (
            <EmptyState icon="Search">
              <span>
                {focus
                  ? `Nothing under “${TILES.find((t) => t.id === focus)!.label}” now.`
                  : asideCount > 0 && !query.trim()
                    ? "Everything here is done or snoozed."
                    : "No PRs on this tab match."}
              </span>
              <span className="flex gap-2">
                {focus ? (
                  <Button size="sm" variant="outline" onClick={() => setFocus(null)}>
                    Show all open PRs
                  </Button>
                ) : null}
                {query.trim() ? (
                  <Button size="sm" variant="outline" onClick={() => setQuery("")}>
                    Clear search
                  </Button>
                ) : null}
                {inHidden > 0 ? (
                  <Button size="sm" variant="outline" onClick={showAll}>
                    Show hidden repos
                  </Button>
                ) : null}
              </span>
            </EmptyState>
          ) : (
            <div ref={glide} className="space-y-6">
            {groups.map(([repo, prs]) => {
              const folded = isFolded(repo);
              return (
                <section key={repo} data-glide={repo} className="min-w-0 space-y-2">
                  <RepoHeader
                    repo={repo}
                    count={prs.length}
                    collapsed={folded}
                    onToggle={() => toggleCollapsed(repo)}
                    onHide={() => toggleRepo(repo)}
                  />
                  {folded ? null : (
                    <ul className="divide-y divide-border rounded-[var(--prd-radius-panel)] border border-border">
                      {prs.map((pr, i) => (
                        <PrRow
                          key={pr.id}
                          index={i}
                          pr={pr}
                          askedYou={askedYou.includes(pr.id)}
                          onOpen={() => onOpen(pr)}
                          aside={isAside(pr)}
                          onAside={(choice) => onAside(pr, choice)}
                          showAuthor={tab === "review" || tab === "reviewed" || tab === "assigned"}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
            </div>
          )}
          {items.length > 0 ? (
            <p className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground">
              <Kbd>j</Kbd>
              <Kbd>k</Kbd>
              <span className="mr-3">move between PRs,</span>
              <Kbd>↵</Kbd>
              <span className="mr-3">opens one,</span>
              <Kbd>/</Kbd>
              <span className="mr-3">searches,</span>
              <Kbd>?</Kbd>
              <span>shows all keys</span>
            </p>
          ) : null}
          {items.length < (filtering ? matches.length : source.total - (showAside ? 0 : asideCount)) ? (
            <p className="text-center text-xs text-muted-foreground">
              {filtering
                ? `Showing the ${items.length} most recently updated of ${matches.length} matches.`
                : `Showing the ${items.length + (showAside ? 0 : asideCount)} most recently updated of ${source.total}.${history ? " Search or pick repos to reach the older ones." : ""}`}
              {history && history.total > history.items.length ? ` GitHub search goes back ${history.items.length} PRs.` : ""}
            </p>
          ) : null}
        </>
      )}
        </div>
      </div>
    </div>
    </>
  );
}

/** `owner/name/123` (each segment percent-encoded) → the PR it names. */
function parseRoute(subPath: string): { repo: string; number: number } | null {
  try {
    const parts = subPath.split("/").filter(Boolean).map(decodeURIComponent);
    if (parts.length !== 3 || !/^\d+$/.test(parts[2]!)) return null;
    return { repo: `${parts[0]}/${parts[1]}`, number: Number(parts[2]) };
  } catch {
    return null; // malformed % escape in a hand-typed URL
  }
}

/** Forget everything loaded for the previous account. */
function forgetLoaded() {
  cachedLists = {};
  cachedCounts = null;
  cachedAskedYou = [];
  cachedAt = null;
  for (const k of Object.keys(cachedHistory) as HistoryTab[]) delete cachedHistory[k];
  listOrder = [];
  listScroll = 0;
  lastOpened = null;
}

let cachedAccounts: { accounts: { login: string; ghActive: boolean }[]; selected: string | null; usingToken: boolean } | null = null;
const AccountSwitched = createContext<() => void>(() => {});

/** Shown only when gh has more than one github.com login and no token is set in the settings. */
function AccountPicker() {
  const rpc = useRpc<typeof rpcContract>();
  const switched = useContext(AccountSwitched);
  const [data, setData] = useState(cachedAccounts);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (cachedAccounts) return;
    rpc.call("accounts", {}).then(
      (r) => {
        cachedAccounts = r;
        setData(r);
      },
      () => {}, // no picker; the list shows its own auth error
    );
  }, [rpc]);
  if (!data || data.usingToken || data.accounts.length < 2) return null;
  const choose = async (login: string) => {
    setBusy(true);
    try {
      await rpc.call("account_select", { login });
      cachedAccounts = { ...data, selected: login };
      setData(cachedAccounts);
      toast.success(`Showing pull requests for ${login}`);
      switched();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <label className="relative inline-flex items-center text-muted-foreground hover:text-foreground">
      <span className="sr-only">GitHub account</span>
      <Icon name="Github" className="pointer-events-none absolute left-2.5 size-3.5" aria-hidden />
      <select
        value={data.selected ?? ""}
        disabled={busy}
        onChange={(e) => void choose(e.target.value)}
        className="h-9 max-w-[12rem] cursor-pointer appearance-none truncate rounded-[var(--prd-radius-control)] border border-border bg-background pl-8 pr-7 text-xs font-medium text-foreground outline-none transition-colors duration-[var(--prd-hover)] hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        {data.accounts.map((a) => (
          <option key={a.login} value={a.login}>
            {a.login}
            {a.ghActive ? " (gh default)" : ""}
          </option>
        ))}
      </select>
      <Icon name="ChevronDown" className="pointer-events-none absolute right-2 size-3.5" aria-hidden />
    </label>
  );
}

/** Switching account remounts the page, so every list, count and PR reloads as the new account. */
function PrsPage({ subPath }: { subPath: string }) {
  const [account, setAccount] = useState(0);
  const switched = useCallback(() => {
    forgetLoaded();
    setAccount((n) => n + 1);
  }, []);
  return (
    <AccountSwitched.Provider value={switched}>
      <PrsPageBody key={account} subPath={subPath} />
    </AccountSwitched.Provider>
  );
}

function PrsPageBody({ subPath }: { subPath: string }) {
  // Owned here, not in ListView, so the list and tab survive a visit to a PR.
  const [tab, setTabState] = useState<Tab>(lastTab);
  const setTab = (next: Tab) => {
    lastTab = next;
    setTabState(next);
  };
  const prs = usePrs(tab);
  const nav = useBbNavigate();
  const route = parseRoute(subPath);
  // A PR can be in two lists (e.g. review requested and assigned); keep one copy.
  const all = [...new Map(Object.values(prs.lists).flatMap((l) => l.items.map((p) => [p.id, p] as const))).values()];
  const openPr = (repo: string, number: number) => nav.toPluginPanel("prs", { subPath: `${repo}/${number}` });
  const at = route ? listOrder.findIndex((p) => p.repo === route.repo && p.number === route.number) : -1;
  const position: ListPosition | null =
    at < 0 ? null : { index: at, total: listOrder.length, prev: listOrder[at - 1] ?? null, next: listOrder[at + 1] ?? null };
  // Reviewing on a PR changes its row; the list reloads once, when you are back on it.
  const reviewed = useRef(false);
  const onList = route === null;
  useEffect(() => {
    if (!onList || !reviewed.current) return;
    reviewed.current = false;
    prs.refetchAll();
  }, [onList]); // once per return to the list
  // Back on the list: where you left it.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!route && scroller.current) scroller.current.scrollTop = listScroll;
  }, [subPath]); // once per page change
  return (
    // Keyed by route so opening a PR starts at the top.
    <div
      key={route ? subPath : "list"}
      ref={scroller}
      data-my-prs-page // PrLinkListener leaves links in here alone

      onScroll={(e) => {
        if (!route) listScroll = e.currentTarget.scrollTop;
      }}
      className="h-full min-h-0 flex-1 overflow-y-auto"
    >
      <div className="@container mx-auto box-border w-full max-w-[100rem] space-y-4 px-3 pb-6 pt-3 sm:px-4 md:px-5 md:pt-4">
        {route ? (
          <PrDetailView
            repo={route.repo}
            number={route.number}
            summary={all.find((p) => p.repo === route.repo && p.number === route.number)}
            // Only from the lists already loaded; GitHub has no cheap "PRs based on this branch" field here.
            stackedAbove={all.filter((p) => p.repo === route.repo && p.stackedOn?.number === route.number && !p.mergedAt && !p.closedAt)}
            position={position}
            onOpenPr={openPr}
            onStateChanged={prs.refetchAll}
            onReviewed={() => {
              reviewed.current = true;
            }}
            onBack={() => nav.toPluginPanel("prs")}
          />
        ) : (
          <ListView
            prs={prs}
            tab={tab}
            setTab={setTab}
            onOpen={(pr) => {
              lastOpened = pr.id;
              openPr(pr.repo, pr.number);
            }}
          />
        )}
      </div>
    </div>
  );
}

/**
 * A plain click on a github.com PR link anywhere in bb opens the PR here instead.
 * bb has no hook to take over links, so this reads clicks on real `<a href>` anchors. Only UrlLink is
 * documented as one; that Markdown links and github-pr-status's PR links (beside the composer, Info tab)
 * are anchors is observed in bb's bundles, not documented. Controls that call openUrl() with no href
 * (the context card's PR row, "Open on GitHub" menu items) cannot be reached and still go to GitHub.
 */
function PrLinkListener() {
  const nav = useBbNavigate();
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement) || a.closest("[data-my-prs-page]")) return;
      // A link that says where it goes ("Open on GitHub") keeps going there.
      if (/\bon github/i.test(a.getAttribute("aria-label") ?? a.textContent ?? "")) return;
      const pr = prFromUrl(a.href);
      if (!pr) return;
      // Capture phase on document runs before bb's own handlers; stopping here keeps them from also opening GitHub.
      e.preventDefault();
      e.stopPropagation();
      openedFromLink.add(`${pr.repo}#${pr.number}`);
      nav.toPluginPanel("prs", { subPath: `${pr.repo}/${pr.number}` });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [nav]);
  return null;
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "prs",
    title: "My PRs",
    icon: "GitPullRequest",
    path: "prs",
    component: PrsPage,
    experimental_useBadge: useAlertBadge,
  });
  app.slots.experimental_appOverlay({ id: "pr-alerts", component: AlertListener });
  app.slots.experimental_appOverlay({ id: "pr-links", component: PrLinkListener });
  app.slots.settingsSection({
    id: "notifications",
    title: "Notifications",
    description: "Get told when CI starts failing or someone comments on one of your open PRs.",
    component: NotificationSettings,
  });
});
