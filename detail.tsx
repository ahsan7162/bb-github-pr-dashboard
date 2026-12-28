// The detail view for one PR: CI checks, changed files (with line comments and
// review submission), review threads (with replies), the conversation (with a
// comment box), and closing or reopening the PR.
import { Component, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { Markdown, UrlLink, experimental_useCodeTheme, useBbNavigate, useRpc, useSdk } from "@get-bb/plugin-sdk/app";
import { PatchDiff, type DiffLineAnnotation, type SelectedLineRange } from "@pierre/diffs/react";
import type { rpcContract } from "./server";
import {
  canMerge,
  checkMap,
  canSubmitReview,
  findingsPrompt,
  fixPrompt,
  fixSubjects,
  subjectKey,
  jobIdOf,
  took,
  jiraHref,
  jiraPrefixes,
  jiraSite,
  linkJira,
  detailBlockersOf,
  failedRunIds,
  prPrompts,
  fullPatch,
  parsePatch,
  rangeFromSelection,
  reviewEvents,
  toViewerSide,
  threadStatus,
  type CheckLane,
  type CommentRange,
  type FixSubject,
  type MapNode,
  type WorkflowJob,
  blockerTone,
  detailSteps,
  commitsSinceReview,
  gist,
  leadBlocker,
  nextMoves,
  prSteps,
  saidByStops,
  storyOf,
  type Move,
  type StoryStep,
  type ReviewEvent,
  type Annotation, type CheckDetail, type Comment, type Job, type JobStep, type LogLine, type Pr, type PrCommit, type PrDetail, type Reviewer, type PrFile, type Thread } from "./prs";
import {
  Avatar,
  EmptyState,
  Glow,
  Kbd,
  KeyHelp,
  INK,
  LineBar,
  LineCount,
  GLIDE,
  LinesLoading,
  SHIMMER,
  Orb,
  Pill,
  RISE,
  Route,
  Segmented,
  Skeleton,
  Spine,
  TONE_TEXT,
  Ago,
  followPointer,
  motionMs,
  prState,
  reducedMotion,
  stagger,
  useArrive,
  useGlide,
  type Tone,
} from "./parts";
import { useSeeAlerts } from "./alerts";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

// Survives remounts so a resize or coming back shows the last result at once.
const cachedDetails = new Map<string, PrDetail>();
// How often an open PR reloads while its checks run.
const LIVE_MS = 30_000;
// `owner/name#123` of PRs just opened from a GitHub link elsewhere in bb; if one cannot load, it goes to GitHub instead.
export const openedFromLink = new Set<string>();

const CONCLUSION: Record<string, string> = {
  FAILURE: "Failed",
  TIMED_OUT: "Timed out",
  CANCELLED: "Cancelled",
  ACTION_REQUIRED: "Action required",
  STARTUP_FAILURE: "Startup failure",
  ERROR: "Error",
};
/** "12" for one line, "10–12" for a multi-line comment. */
const lineLabel = (t: Thread) => (t.startLine && t.startLine !== t.line ? `${t.startLine}–${t.line}` : t.line);

const STATUS: Record<CheckDetail["status"], { icon: string; tone: Tone; bar: string }> = {
  failing: { icon: "CircleX", tone: "bad", bar: "bg-destructive" },
  pending: { icon: "Clock", tone: "warn", bar: "bg-warning" },
  passing: { icon: "CircleCheck", tone: "good", bar: "bg-success" },
  skipped: { icon: "Minus", tone: "neutral", bar: "bg-muted-foreground/30" },
};
const REVIEW: Record<string, { verb: string; tone: Tone; icon: string }> = {
  APPROVED: { verb: "approved these changes", tone: "good", icon: "CircleCheck" },
  CHANGES_REQUESTED: { verb: "requested changes", tone: "bad", icon: "FileDiff" },
  COMMENTED: { verb: "reviewed", tone: "neutral", icon: "Eye" },
  DISMISSED: { verb: "had a review dismissed", tone: "neutral", icon: "Eye" },
};

/** Markdown from GitHub, kept inside its column (wide code blocks scroll). */
function Body({ content }: { content: string }) {
  const jira = useContext(JiraContext);
  return (
    <div className="min-w-0 overflow-x-auto break-words text-sm [&_img]:max-w-full [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_table]:block [&_table]:overflow-x-auto">
      <Markdown content={jira ? linkJira(content, jira.prefixes, jira.href, jira.plugin) : content} />
    </div>
  );
}

/** How this PR's Jira keys link: to My Jira when it runs, else to the Jira site. Null until known. */
interface JiraLinker {
  prefixes: ReadonlySet<string>;
  href: (key: string) => string | null;
  plugin: boolean;
}
const JiraContext = createContext<JiraLinker | null>(null);
let cachedJira: { plugin: boolean; siteUrl: string | null } | null = null;

/** A title with its Jira keys as links. */
function JiraTitle({ title }: { title: string }) {
  const jira = useContext(JiraContext);
  if (!jira || jira.prefixes.size === 0) return <>{title}</>;
  const parts = title.split(new RegExp(`((?:${[...jira.prefixes].join("|")})-\\d+)`));
  return (
    <>
      {parts.map((part, i) => {
        const to = i % 2 === 1 ? jira.href(part) : null;
        return to ? (
          <UrlLink key={i} href={to} className="underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-foreground">
            {part}
          </UrlLink>
        ) : (
          part
        );
      })}
    </>
  );
}

/** A file path whose folder gives way first, so the file name stays readable. */
function PathLabel({ path, line, className }: { path: string; line?: number | string | null; className?: string }) {
  const parts = path.split("/");
  const file = parts.pop();
  return (
    <span className={cn("flex min-w-0 font-mono text-xs", className)} title={path}>
      <span className="min-w-0 shrink-[100] truncate text-muted-foreground">{parts.length > 0 ? `${parts.join("/")}/` : ""}</span>
      <span className="min-w-0 truncate font-semibold">{file}</span>
      {line ? <span className="shrink-0 text-muted-foreground">:{line}</span> : null}
    </span>
  );
}

/** One button of a comment box and what it sends. */
interface ComposerAction {
  label: string;
  onSubmit: (body: string) => Promise<void>;
}

const draftStorageKey = (key: string) => `bb-github-pr-dashboard:draft:${key}`;

/** Hands one place's unsent text to another, unless there is already text there. */
function moveDraft(from: string, to: string) {
  try {
    const text = localStorage.getItem(draftStorageKey(from));
    if (from === to || !text || localStorage.getItem(draftStorageKey(to))) return;
    localStorage.setItem(draftStorageKey(to), text);
    localStorage.removeItem(draftStorageKey(from));
  } catch {
    // storage can be unavailable; there is then nothing to move
  }
}

/**
 * Unsent text, kept on this computer until you send or cancel it.
 * shortcut: drafts you never come back to stay in localStorage; expire them if they ever add up.
 */
function useDraft(key: string): [string, (text: string) => void] {
  const storageKey = draftStorageKey(key);
  const [draft, setDraft] = useState(() => {
    try {
      return localStorage.getItem(storageKey) ?? "";
    } catch {
      return "";
    }
  });
  const save = (text: string) => {
    setDraft(text);
    try {
      if (text) localStorage.setItem(storageKey, text);
      else localStorage.removeItem(storageKey);
    } catch {
      // storage can be unavailable or full; the text then lasts until you leave
    }
  };
  return [draft, save];
}

/** Sends under way, by draft key. */
const sends = new Map<string, { label: string; done: Promise<void> }>();

/**
 * A draft and its sending. A box closed while it sends (you changed tab) and opened again picks the same send up,
 * so its text never looks unsent and cannot go out twice.
 */
function useSend(key: string) {
  const [draft, setDraft] = useDraft(key);
  const [earlier] = useState(() => sends.get(key));
  const [sending, setSending] = useState<string | null>(earlier?.label ?? null);
  const [error, setError] = useState<string | null>(null);
  const follow = (done: Promise<void>) =>
    done
      .then(
        () => setDraft(""),
        (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setSending(null));
  useEffect(() => {
    if (earlier) void follow(earlier.done);
  }, []); // once, for a send that began before this box opened
  const send = (label: string, work: () => Promise<void>) => {
    setSending(label);
    setError(null);
    const done = work().finally(() => sends.delete(key));
    sends.set(key, { label, done });
    return follow(done);
  };
  return { draft, setDraft, sending, error, setError, send };
}

/** A comment box: keeps the draft until GitHub confirms, and blocks double sends. ⌘↵ runs the first action. */
function Composer({
  draftKey,
  label,
  placeholder,
  actions,
  onCancel,
  autoFocus,
}: {
  /** Where unsent text is kept: one per place you can write. */
  draftKey: string;
  label: string;
  placeholder: string;
  actions: ComposerAction[];
  onCancel?: () => void;
  autoFocus?: boolean;
}) {
  const { draft, setDraft, sending, error, send: start } = useSend(draftKey);
  const send = async (action: ComposerAction) => {
    const body = draft.trim();
    if (body === "" || sending) return;
    await start(action.label, () => action.onSubmit(body));
  };
  return (
    <div className="space-y-2">
      <textarea
        aria-label={label}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send(actions[0]!);
          }
        }}
        placeholder={placeholder}
        rows={3}
        autoFocus={autoFocus}
        disabled={sending !== null}
        className="block w-full resize-y rounded-[var(--prd-radius-control)] border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      />
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Markdown, ⌘↵ to send. Posts as you on GitHub.</span>
        <div className="ml-auto flex gap-2">
          {onCancel ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setDraft("");
                onCancel();
              }}
              disabled={sending !== null}
            >
              Cancel
            </Button>
          ) : null}
          {actions.map((a, i) => (
            <Button
              key={a.label}
              size="sm"
              variant={i === 0 ? "default" : "outline"}
              onClick={() => void send(a)}
              disabled={sending !== null || draft.trim() === ""}
            >
              {sending === a.label ? "Saving…" : a.label}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---- Fix with agent ----

/** The PR on screen, for "Fix with agent" buttons deep in the tabs. */
const PrContext = createContext<PrDetail | null>(null);
/** Findings picked to go to the agent together, by subjectKey; held by the detail view so picks survive tab switches. */
const BatchContext = createContext<{ keys: string[]; toggle: (key: string) => void } | null>(null);

/** Sends a comment or failed job to the bb thread on this PR's branch, else opens a new thread prefilled with it. */
/**
 * Hands a prompt to bb: `fix` goes to the thread already on the PR's branch (queued if busy), else opens New thread;
 * `compose` always opens New thread. Either way the PR's project is preselected when one matches.
 */
function useHandOff() {
  const rpc = useRpc<typeof rpcContract>();
  const sdk = useSdk();
  const nav = useBbNavigate();
  const target = (pr: PrDetail) => rpc.call("pr_agent_target", { repo: pr.repo, number: pr.number, headRefName: pr.headRefName });
  const send = async (threadId: string, title: string, prompt: string) => {
    await sdk.threads.send({ threadId, mode: "queue-if-active", input: [{ type: "text", text: prompt, mentions: [] }] });
    toast.success(`Sent to ${title}`, { action: { label: "Open", onClick: () => nav.toThread(threadId) } });
  };
  const handOff = async (pr: PrDetail, prompt: string, mode: "fix" | "compose") => {
    let projectId: string | null = null;
    try {
      const t = await target(pr);
      projectId = t.projectId;
      if (mode === "fix" && t.thread) return await send(t.thread.id, t.thread.title, prompt);
    } catch (cause) {
      if (mode === "fix") {
        toast.error("Could not send it to the PR's thread, so starting a new one", {
          description: cause instanceof Error ? cause.message : String(cause),
        });
      }
    }
    nav.toCompose({ ...(projectId ? { projectId } : {}), initialPrompt: prompt, focusPrompt: true });
  };
  return { handOff, target, send };
}

function FixWithAgent({ subject }: { subject: FixSubject }) {
  const pr = useContext(PrContext);
  const batch = useContext(BatchContext);
  const { handOff } = useHandOff();
  const [busy, setBusy] = useState(false);
  if (!pr) return null;
  const run = async () => {
    setBusy(true);
    try {
      await handOff(pr, fixPrompt(pr, subject), "fix");
    } finally {
      setBusy(false);
    }
  };
  const key = subjectKey(subject);
  // Drafts and id-less threads can't be batched (fixSubjects leaves them out), so they still send at once.
  const batchable = !!batch && fixSubjects(pr).some((s) => subjectKey(s) === key);
  const added = batchable && batch.keys.includes(key);
  return (
    <Button
      size="sm"
      variant={added ? "secondary" : "outline"}
      aria-pressed={batchable ? added : undefined}
      onClick={batchable ? () => batch.toggle(key) : run}
      disabled={busy}
    >
      {added ? <Icon name="CircleCheck" className="size-3.5" /> : <Glyph name="fix" className="size-3.5" />}
      Fix with agent
    </Button>
  );
}

/** The picked findings, in the PR's order, sent as one prompt; shown under every tab while anything is picked. */
function BatchBar({ pr, keys, onClear }: { pr: PrDetail; keys: string[]; onClear: () => void }) {
  const { handOff } = useHandOff();
  const [busy, setBusy] = useState(false);
  const chosen = fixSubjects(pr).filter((s) => keys.includes(subjectKey(s)));
  if (chosen.length === 0) return null;
  const run = async () => {
    setBusy(true);
    try {
      await handOff(pr, findingsPrompt(pr, chosen), "fix");
      onClear();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="sticky bottom-3 z-10 mx-auto flex w-fit items-center gap-2 rounded-[var(--prd-radius-control)] border border-border bg-background px-3 py-2 shadow-lg">
      <span className="text-sm">{chosen.length} to fix</span>
      <Button size="sm" onClick={() => void run()} disabled={busy}>
        <Glyph name="fix" className="size-3.5" />
        {busy ? "Sending…" : "Send to agent"}
      </Button>
      <Button size="sm" variant="ghost" onClick={onClear} disabled={busy}>
        Clear
      </Button>
    </div>
  );
}

// ---- Checks ----

function CheckBar({ checks }: { checks: CheckDetail[] }) {
  const order: CheckDetail["status"][] = ["failing", "pending", "passing", "skipped"];
  const counts = order.map((s) => [s, checks.filter((c) => c.status === s).length] as const);
  return (
    <div className="min-w-0 flex-1 space-y-3">
      <div className="flex h-2.5 origin-left gap-1 animate-[prd-fill_600ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none" aria-hidden>
        {counts.map(([s, n]) => (n > 0 ? <div key={s} className={cn("rounded-full", STATUS[s].bar)} style={{ flexGrow: n }} /> : null))}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {counts.filter(([, n]) => n > 0).map(([s, n]) => (
          <span key={s} className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Icon name={STATUS[s].icon} className={cn("size-4", TONE_TEXT[STATUS[s].tone])} aria-hidden />
            <span className="font-semibold tabular-nums text-foreground">{n}</span> {s === "pending" ? "running" : s === "passing" ? "passed" : s}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A card's state, as colour that fades out from its top edge. */
function Tint({ tone }: { tone: Tone }) {
  return <span className={cn("pointer-events-none absolute inset-0 -z-10 m-0 rounded-[inherit] bg-[linear-gradient(to_bottom,color-mix(in_oklab,currentColor_12%,transparent),transparent_7rem)]", TONE_TEXT[tone])} aria-hidden />;
}

/** Runs one button's request and keeps its failure for ActionError, so it stays by the button until the next try. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (failed: string, work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(`${failed}: ${(cause instanceof Error ? cause.message : String(cause)).replace(/^GitHub: /, "")}`);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, act, clear: () => setError(null) };
}

function ActionError({ text, className }: { text: string | null; className?: string }) {
  return text ? (
    <p role="alert" className={cn("text-xs text-destructive", className)}>
      {text}
    </p>
  ) : null;
}

/** Restarts the failed GitHub Actions jobs; other CI tools are opened from their own link. */
function RerunButton({ repo, checks, onDone }: { repo: string; checks: CheckDetail[]; onDone: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const { busy, error, act } = useAction();
  const runIds = failedRunIds(repo, checks);
  if (runIds.length === 0) return null;
  const run = () =>
    act("Couldn't restart every failed job", async () => {
      const { started, refused } = await rpc.call("pr_rerun", { repo, runIds });
      if (started > 0) {
        toast.success("Failed jobs are restarting");
        onDone();
      }
      if (refused) throw new Error(refused);
    });
  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
        <Icon name="RotateCcw" className="size-3.5" />
        {busy ? "Restarting…" : "Re-run failed jobs"}
      </Button>
      <ActionError text={error} />
    </div>
  );
}

// Jobs that will not change any more, by id, so opening one again shows it at once.
const finishedJobs = new Map<string, Job>();

/** `live`: the page reloads itself while this runs, so a turning ring is true. */
function StatusIcon({ status, live = true, className }: { status: JobStep["status"]; live?: boolean; className: string }) {
  if (status === "waiting") return <span className={cn("shrink-0 scale-75 rounded-full border-2 border-muted-foreground/40", className)} role="img" aria-label="Not started" />;
  if (status === "pending" && live) return <span className={cn("shrink-0 rounded-full border-2 border-warning/30 border-t-warning motion-safe:animate-spin", className)} role="img" aria-label="Running" />;
  return <Icon name={STATUS[status].icon} className={cn("shrink-0", TONE_TEXT[STATUS[status].tone], className)} aria-label={status === "pending" ? "running" : status === "passing" ? "passed" : status} />;
}

function Annotations({ items }: { items: Annotation[] }) {
  return (
    <ul className="space-y-2 rounded-[var(--prd-radius-control)] bg-muted/50 p-3 text-xs">
      {items.map((a, i) => (
        <li key={i} className="flex gap-2">
          <Icon
            name={a.level === "WARNING" ? "AlertTriangle" : a.level === "NOTICE" ? "MessageSquare" : "CircleX"}
            className={cn("mt-0.5 size-3 shrink-0", a.level === "WARNING" ? "text-warning-text" : a.level === "NOTICE" ? "text-muted-foreground" : "text-destructive")}
            aria-hidden
          />
          <span className="min-w-0 break-words">
            <span className="font-mono text-muted-foreground">
              {a.path}
              {a.line ? `:${a.line}` : ""}
            </span>{" "}
            {a.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

const LOG_LINE: Record<LogLine["kind"], string> = {
  text: "",
  head: "font-semibold text-foreground",
  command: "text-foreground",
  warning: "bg-warning/10 text-warning-text",
  error: "bg-destructive/15 text-foreground",
};

/** What one step printed. It opens at the first error, with the lines that led to it in view. */
function StepLog({ repo, jobId, step, href }: { repo: string; jobId: string; step: JobStep; href: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const [log, setLog] = useState<{ lines: LogLine[]; cut: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const arrive = useArrive<HTMLDivElement>(log !== null, "--prd-expand");
  useEffect(() => {
    let left = false;
    rpc.call("pr_check_log", { repo, jobId, step: step.number }).then(
      (r) => left || setLog(r),
      (cause: unknown) => left || setError(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => void (left = true);
  }, [rpc, repo, jobId, step.number]);
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || step.status !== "failing") return;
    const first = el.querySelector<HTMLElement>("[data-error]");
    el.scrollTop = first ? first.offsetTop - el.clientHeight * 0.7 : el.scrollHeight;
  }, [log, step.status]);
  return (
    <div ref={arrive} className="space-y-2 pb-3 pl-9 pt-1">
      {error ? (
        <ActionError text={`Couldn't load this step's log: ${error}`} />
      ) : log === null ? (
        <LinesLoading label="Loading the log" />
      ) : log.lines.length === 0 ? (
        <p className="text-xs text-muted-foreground">This step printed nothing.</p>
      ) : (
        <div
          ref={panel}
          role="region"
          aria-label={`Log of ${step.name}`}
          tabIndex={0}
          className="relative max-h-96 overflow-auto rounded-[var(--prd-radius-control)] bg-muted/50 py-2 font-mono text-xs leading-5 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {log.cut > 0 ? <p className="px-3 pb-2 font-sans">The first {log.cut.toLocaleString()} lines are only on GitHub.</p> : null}
          {log.lines.map((l, i) => (
            <div key={i} data-error={l.kind === "error" ? "" : undefined} className={cn("min-h-5 whitespace-pre-wrap break-words px-3", LOG_LINE[l.kind])}>
              {l.text}
            </div>
          ))}
        </div>
      )}
      <UrlLink href={href} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
        This step on GitHub
        <Icon name="ExternalLink" className="size-3" aria-hidden />
      </UrlLink>
    </div>
  );
}

/** A job's steps, each with its place in the job's time. A step that ran opens to its log; a failed one is open already. */
function Steps({ repo, jobId, check }: { repo: string; jobId: string; check: CheckDetail }) {
  const rpc = useRpc<typeof rpcContract>();
  const [job, setJob] = useState<Job | null>(finishedJobs.get(jobId) ?? null);
  const [error, setError] = useState<string | null>(null);
  // Undefined until you pick one, null when you closed it.
  const [picked, setPicked] = useState<number | null>();
  // `check` is new after each reload of the page, which is when a running job's steps are read again.
  useEffect(() => {
    if (finishedJobs.has(jobId)) return;
    let left = false;
    rpc.call("pr_check_job", { repo, jobId }).then(
      (r) => {
        if (r.done) finishedJobs.set(jobId, r);
        if (left) return;
        setJob(r);
        setError(null);
      },
      (cause: unknown) => left || setError(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => void (left = true);
  }, [rpc, repo, jobId, check]);
  if (!job) return error ? <ActionError text={`Couldn't load the steps: ${error}`} /> : <LinesLoading label="Loading the steps" />;
  if (job.steps.length === 0) return <p className="text-sm text-muted-foreground">{job.done ? "This job ended before its first step." : "Waiting for a machine to run on."}</p>;
  const shown = picked === undefined && job.done ? job.steps.find((s) => s.status === "failing")?.number : picked;
  // Where each step that ran sits in the job's time.
  const now = new Date().toISOString();
  const spans = new Map(job.steps.flatMap((s) => (s.startedAt && s.status !== "skipped" ? [[s.number, { from: s.startedAt, to: s.completedAt ?? now }] as const] : [])));
  const begin = Math.min(...[...spans.values()].map((t) => Date.parse(t.from)));
  const length = Math.max(1_000, ...[...spans.values()].map((t) => Date.parse(t.to) - begin));
  return (
    <section aria-label="Steps">
      <h4 className="flex items-center gap-2 pb-1 text-sm font-semibold">
        Steps
        {job.attempt > 1 ? <span className="text-xs font-normal text-muted-foreground">Attempt {job.attempt}</span> : null}
        {job.done ? null : <span className="text-xs font-normal text-muted-foreground">Logs arrive when the job ends</span>}
      </h4>
      <ol className="-mx-2">
        {job.steps.map((s, i) => {
          const span = spans.get(s.number);
          const ran = job.done && span !== undefined;
          const Tag = ran ? "button" : "div";
          const open = ran && shown === s.number;
          return (
            <li key={s.number} className="relative">
              {i < job.steps.length - 1 ? <span className={cn("absolute -bottom-1.5 left-[15px] top-7 w-0.5 rounded-full", s.status === "passing" ? "bg-success/40" : "bg-foreground/10")} aria-hidden /> : null}
              <Tag
                {...(ran ? { type: "button" as const, "aria-expanded": open, onClick: () => setPicked(open ? null : s.number) } : null)}
                className={cn(
                  "group/step flex w-full items-center gap-3 rounded-[var(--prd-radius-control)] px-2 py-2 text-left text-sm outline-none",
                  ran && "transition-colors duration-[var(--prd-hover)] hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                )}
              >
                <StatusIcon status={s.status} className="size-4" />
                <span className={cn("min-w-0 flex-1", open ? "break-words font-medium" : "truncate", (s.status === "skipped" || s.status === "waiting") && "text-muted-foreground")}>{s.name}</span>
                {span ? (
                  <>
                    <span className="relative hidden h-1.5 w-40 shrink-0 overflow-hidden rounded-full bg-foreground/5 @2xl:block @5xl:w-72" aria-hidden>
                      <span
                        style={{ left: `${Math.min(98, ((Date.parse(span.from) - begin) / length) * 100)}%`, width: `max(4px, ${((Date.parse(span.to) - Date.parse(span.from)) / length) * 100}%)`, ...stagger(i) }}
                        className={cn("absolute inset-y-0 origin-left rounded-full animate-[prd-fill_480ms_cubic-bezier(0.22,1,0.36,1)_var(--stagger)_backwards] motion-reduce:animate-none", STATUS[s.status === "waiting" ? "skipped" : s.status].bar)}
                      />
                    </span>
                    <span className="w-14 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{took(span.from, span.to)}</span>
                  </>
                ) : null}
                {ran ? <Turn open={open} className="opacity-50 group-hover/step:opacity-100" /> : <span className="w-3.5 shrink-0" />}
              </Tag>
              {open ? <StepLog repo={repo} jobId={jobId} step={s} href={`${check.url}#step:${s.number}:1`} /> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** The arrow of a row that opens. */
function Turn({ open, className }: { open: boolean; className?: string }) {
  return (
    <Icon
      name="ChevronDown"
      className={cn("size-3.5 shrink-0 text-muted-foreground transition-[rotate,opacity] duration-[var(--prd-expand)] ease-[var(--prd-spring)]", open && "rotate-180", className)}
      aria-hidden
    />
  );
}

const checkKey = (check: CheckDetail) => subjectKey({ kind: "check", check });

/** "deploy (eu, prod)" as a name and its matrix values, which GitHub cuts when long. */
const nameParts = (name: string) => {
  const [, job, values] = name.match(/^([^(]+?) \((.+?)\)?$/s) ?? [];
  return { job: job ?? name, values: values ?? null };
};

/** How long the slowest of these took, or has taken so far. From first to last would count the wait before a re-run. */
const slowest = (checks: readonly CheckDetail[]) => {
  const now = new Date().toISOString();
  const ms = (c: CheckDetail) => (c.startedAt && c.conclusion !== "SKIPPED" ? Date.parse(c.completedAt ?? now) - Date.parse(c.startedAt) : -1);
  const c = [...checks].sort((a, b) => ms(b) - ms(a))[0];
  return c && ms(c) >= 0 ? took(c.startedAt, c.completedAt ?? now) : null;
};

/** What one check has to say: its errors, what its tool reported, its steps, and where to go. */
function CheckPanel({ repo, node, check, onPick }: { repo: string; node: MapNode; check: CheckDetail; onPick: (key: string) => void }) {
  const { status, url } = check;
  const failing = status === "failing";
  const tone = STATUS[status].tone;
  const jobId = jobIdOf(repo, url);
  const skipped = check.conclusion === "SKIPPED";
  const body = useArrive<HTMLDivElement>(checkKey(check), "--prd-expand");
  const host = url && URL.canParse(url) ? new URL(url).hostname : null;
  return (
    <div ref={body} role="group" aria-label={check.name} className="relative isolate flex flex-col gap-4 rounded-[var(--prd-radius-panel)] bg-background p-4 ring-1 ring-inset ring-border">
      <Tint tone={tone} />
      {node.checks.length > 1 ? (
        <div className="-m-1 flex max-h-40 flex-wrap gap-1.5 overflow-y-auto p-1" role="group" aria-label={`Copies of ${node.name}`}>
          {node.checks.map((c) => (
            <button
              key={checkKey(c)}
              type="button"
              aria-pressed={c === check}
              title={c.name}
              onClick={() => onPick(checkKey(c))}
              className={cn(
                "inline-flex max-w-60 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs outline-none ring-1 ring-inset transition-colors duration-[var(--prd-hover)] focus-visible:ring-2 focus-visible:ring-ring",
                c === check ? "bg-foreground/10 font-medium ring-foreground/30" : "text-muted-foreground ring-border hover:bg-foreground/5 hover:text-foreground",
              )}
            >
              <StatusIcon status={c.status} className="size-3.5" />
              <span className="truncate">{nameParts(c.name).values ?? c.name}</span>
            </button>
          ))}
        </div>
      ) : null}
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h4 className="min-w-0 break-words text-sm font-semibold">{check.name}</h4>
          {check.isRequired ? <Pill tone="neutral">Required</Pill> : null}
          {failing ? <Pill tone="bad">{CONCLUSION[check.conclusion ?? ""] ?? "Failed"}</Pill> : status === "pending" ? <Pill tone="warn">Running</Pill> : null}
        </div>
        {check.startedAt || check.completedAt ? (
          <p className="text-xs text-muted-foreground">
            {skipped ? "Skipped, so nothing ran. " : null}
            {check.startedAt ? "Started" : "Reported"} <Ago iso={(check.startedAt ?? check.completedAt)!} />
            {!skipped && check.startedAt && check.completedAt ? `, took ${took(check.startedAt, check.completedAt)}` : null}
          </p>
        ) : null}
      </div>
      {check.title ? <p className="break-words text-sm text-muted-foreground">{check.title}</p> : null}
      {check.annotations.length > 0 ? <Annotations items={check.annotations} /> : null}
      {check.summary ? (
        <Fold max={260}>
          <Body content={check.summary} />
        </Fold>
      ) : null}
      {jobId && !skipped ? <Steps key={jobId} repo={repo} jobId={jobId} check={check} /> : null}
      {!jobId ? <p className="text-xs text-muted-foreground">This check runs outside GitHub Actions, so GitHub has no steps for it.</p> : null}
      {failing || url ? (
        <div className="flex flex-wrap items-center gap-2">
          {failing ? <FixWithAgent subject={{ kind: "check", check }} /> : null}
          {url ? (
            <UrlLink
              href={url}
              className="inline-flex items-center gap-1 rounded-[var(--prd-radius-control)] border border-border px-2 py-1 text-xs font-medium transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:bg-accent"
            >
              Open on {host && host !== "github.com" ? host : "GitHub"}
              <Icon name="ExternalLink" className="size-3" aria-hidden />
            </UrlLink>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// The map's grid, in px. Every node has the same height, so the lines are worked out, never measured.
const NODE_H = 64;
const GAP_X = 44;
const GAP_Y = 14;
const nodeLeft = (col: number) => `calc(${col} * (var(--node) + ${GAP_X}px))`;
const nodeTop = (row: number) => row * (NODE_H + GAP_Y);

/** A job on the map. */
function JobNode({ node, sub, after, open, live, dim, ports = "", style, onPick, onHot }: {
  node: MapNode;
  sub: string | null;
  /** The jobs it waited for. */
  after: string;
  open: boolean;
  live: boolean;
  dim?: boolean;
  /** The sides a line meets it on. */
  ports?: string;
  style?: CSSProperties;
  onPick: () => void;
  onHot?: (key: string | null) => void;
}) {
  const waiting = node.status === "waiting";
  const tone = waiting ? "neutral" : STATUS[node.status as CheckDetail["status"]].tone;
  const loud = node.status === "failing" || node.status === "pending";
  const time = slowest(node.checks);
  const required = node.checks.some((c) => c.isRequired);
  const Tag = waiting ? "div" : "button";
  return (
    <Tag
      {...(waiting ? null : { type: "button" as const, "aria-expanded": open, onClick: onPick, onPointerMove: followPointer })}
      data-node={node.key}
      title={`${node.name}${after ? `\nAfter ${after}` : ""}`}
      onPointerEnter={() => onHot?.(node.key)}
      onPointerLeave={() => onHot?.(null)}
      onFocus={() => onHot?.(node.key)}
      onBlur={() => onHot?.(null)}
      style={{ height: NODE_H, ...style }}
      className={cn(
        "group @container/node flex min-w-0 items-center gap-3 rounded-[var(--prd-radius-panel)] px-3 text-left outline-none transition-[opacity,scale] duration-[var(--prd-expand)] ease-[var(--prd-ease-out)] focus-visible:ring-2 focus-visible:ring-ring",
        waiting ? "border border-dashed border-border" : "isolate bg-background hover:scale-[1.02] active:scale-[0.99] motion-reduce:scale-100",
        dim && "opacity-35",
        RISE,
      )}
    >
      {waiting ? null : (
        <>
          <span className={cn("absolute inset-0 -z-10 rounded-[inherit] bg-current", loud || open ? "opacity-[0.12]" : "opacity-[0.06]", TONE_TEXT[tone])} aria-hidden />
          <span className={cn("absolute inset-0 rounded-[inherit] ring-inset", open ? "ring-2 ring-current" : loud ? "ring-1 ring-current/40" : "ring-1 ring-border", TONE_TEXT[tone])} aria-hidden />
          <Glow tone={tone} />
        </>
      )}
      {["left", "right"].map((side) => (ports.includes(side) ? <span key={side} className={cn("absolute top-1/2 size-2 -translate-y-1/2 rounded-full bg-background ring-2 ring-current", side === "left" ? "-left-1" : "-right-1", TONE_TEXT[tone], waiting && "opacity-50")} aria-hidden /> : null))}
      <StatusIcon status={node.status} live={live} className="size-5 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:scale-115 motion-reduce:transition-none" />
      <span className="relative min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn("min-w-0 flex-1 truncate text-sm font-medium", waiting && "text-muted-foreground")}>{node.checks.length === 1 && node.checks[0]!.file ? nameParts(node.name).job : node.name}</span>
          {time ? <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{time}</span> : null}
        </span>
        {sub || required ? (
          <span className="flex items-baseline gap-2 text-xs text-muted-foreground">
            <span className={cn("min-w-0 flex-1 truncate", node.status === "failing" && "text-destructive")}>{sub}</span>
            {required ? <span className="sr-only shrink-0 @3xs/node:not-sr-only">Required</span> : null}
          </span>
        ) : null}
      </span>
    </Tag>
  );
}

/** One workflow: its jobs from left to right as they waited for each other, and under them what the picked one has to say. */
function Lane({ repo, lane, live, picked, onPick, place }: { repo: string; lane: CheckLane; live: boolean; picked: string | null; onPick: (key: string | null) => void; place: number }) {
  const [hot, setHot] = useState<string | null>(null);
  const self = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const nodes = [...lane.linked, ...lane.loose];
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const open = nodes.find((n) => n.checks.some((c) => checkKey(c) === picked));
  const check = open?.checks.find((c) => checkKey(c) === picked);
  // What the job under the pointer waited for, and what waits for it.
  const path = new Set(hot && lane.linked.some((n) => n.key === hot) ? [hot] : []);
  const back = (key: string): void => byKey.get(key)?.needs.forEach((k) => path.has(k) || (path.add(k), back(k)));
  const on = (key: string): void => lane.linked.forEach((n) => n.needs.includes(key) && !path.has(n.key) && (path.add(n.key), on(n.key)));
  if (path.size > 0) (back(hot!), on(hot!));
  const dim = (...keys: string[]) => path.size > 0 && keys.some((k) => !path.has(k));
  const trouble = nodes.some((n) => n.status === "failing") ? "bad" : nodes.some((n) => n.status === "pending") ? "warn" : null;

  const afterOf = (n: MapNode) => n.needs.map((k) => byKey.get(k)!.name).join(", ");
  const subOf = (n: MapNode) => {
    if (n.status === "waiting") return n.needs.length > 0 ? `Waits for ${afterOf(n)}` : "Not started";
    const [first] = n.checks as [CheckDetail];
    const count = n.checks.filter((c) => c.status === n.status).length;
    if (n.checks.length > 1) return `${count} of ${n.checks.length} ${n.status === "pending" ? "running" : n.status === "passing" ? "passed" : n.status}`;
    if (n.status === "failing") return first.annotations.find((a) => a.level === "FAILURE")?.message ?? first.title ?? CONCLUSION[first.conclusion ?? ""] ?? "Failed";
    return (lane.title ? null : first.workflow) ?? (first.file ? nameParts(first.name).values : null) ?? first.title;
  };
  const draw = (n: MapNode, style: CSSProperties, ports?: string) => (
    <JobNode
      key={n.key}
      node={n}
      sub={subOf(n)}
      after={afterOf(n)}
      open={n === open}
      live={live}
      dim={dim(n.key)}
      ports={ports}
      style={style}
      onPick={() => {
        // A tall one closing further up would pull this job from under the pointer. The scroll is read
        // before, as the browser cuts it short when the page gets shorter.
        const lanes = self.current!.parentElement!;
        let page: HTMLElement | null = lanes;
        while (page && !(page.scrollHeight > page.clientHeight && /auto|scroll/.test(getComputedStyle(page).overflowY))) page = page.parentElement;
        const top = self.current!.offsetTop;
        const scrolled = page?.scrollTop ?? 0;
        flushSync(() => onPick(n === open ? null : checkKey(n.checks[0]!)));
        const moved = self.current!.offsetTop - top;
        if (page && moved !== 0) {
          for (const a of lanes.getAnimations({ subtree: true })) if (a.id === GLIDE) a.cancel();
          page.scrollTo({ top: scrolled + moved, behavior: "instant" });
        }
        // In a tall map what it says opens far below: bring it up, once it is there.
        requestAnimationFrame(() => {
          if (panel.current && panel.current.getBoundingClientRect().top > window.innerHeight * 0.75) panel.current.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
        });
      }}
      onHot={ports === undefined ? undefined : setHot}
    />
  );
  return (
    <section
      ref={self}
      data-glide={lane.key}
      aria-label={lane.title ?? "Single checks"}
      style={stagger(place)}
      className={cn("relative isolate flex scroll-mt-4 flex-col gap-4 rounded-[var(--prd-radius-panel)] bg-background p-4 ring-1 ring-inset ring-border", RISE)}
    >
      {trouble ? <Tint tone={trouble} /> : null}
      <h3 className="text-sm font-semibold">{lane.title ?? "Single checks"}</h3>
      {lane.linked.length > 0 ? (
        // Room for the ports and the focus ring, which a scrolling box would cut off.
        <div className="@container -m-2 overflow-x-auto p-2">
          <div
            className="relative"
            style={{ "--node": `clamp(168px, (100cqw - ${(lane.cols - 1) * GAP_X}px) / ${lane.cols}, 296px)`, height: nodeTop(lane.rows) - GAP_Y, width: `calc(${lane.cols} * var(--node) + ${(lane.cols - 1) * GAP_X}px)` } as CSSProperties}
          >
            {lane.linked.flatMap((to) =>
              to.needs.map((k) => {
                const from = byKey.get(k)!;
                const dy = nodeTop(to.row) - nodeTop(from.row);
                const d = dy === 0 ? "M0 50H100" : dy > 0 ? "M0 0C50 0 50 100 100 100" : "M0 100C50 100 50 0 100 0";
                const ran = from.status === "passing" || from.status === "failing";
                return (
                  <svg
                    key={`${k}>${to.key}`}
                    aria-hidden
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    fill="none"
                    className={cn("absolute overflow-visible transition-opacity duration-[var(--prd-expand)] animate-[prd-draw_420ms_cubic-bezier(0.22,1,0.36,1)_var(--stagger)_backwards] motion-reduce:animate-none", dim(k, to.key) && "opacity-15")}
                    style={{ ...stagger(2 + from.col * 2), left: `calc(${nodeLeft(from.col)} + var(--node))`, width: GAP_X, top: Math.min(nodeTop(from.row), nodeTop(to.row)) + NODE_H / 2 - (dy === 0 ? 1 : 0), height: Math.abs(dy) || 2 }}
                  >
                    <path d={d} vectorEffect="non-scaling-stroke" strokeWidth="2" strokeDasharray={ran ? undefined : "3 5"} stroke="currentColor" className={ran ? cn(TONE_TEXT[STATUS[from.status as CheckDetail["status"]].tone], "opacity-50") : "text-muted-foreground opacity-40"} />
                    {to.status === "pending" && live ? <path d={d} vectorEffect="non-scaling-stroke" strokeWidth="2" strokeDasharray="4 8" stroke="currentColor" className="text-warning motion-safe:animate-[prd-flow_600ms_linear_infinite]" /> : null}
                  </svg>
                );
              }),
            )}
            {lane.linked.filter((n) => n.passes).map((n) => (
              <span
                key={n.key}
                aria-hidden
                style={{ ...stagger(n.col * 2), left: nodeLeft(n.col), top: nodeTop(n.row) + NODE_H / 2 - 1, width: "var(--node)" }}
                className={cn(
                  "absolute transition-opacity duration-[var(--prd-expand)] animate-[prd-draw_420ms_cubic-bezier(0.22,1,0.36,1)_var(--stagger)_backwards] motion-reduce:animate-none",
                  n.status === "passing" || n.status === "failing" ? cn("h-0.5 bg-current opacity-50", TONE_TEXT[STATUS[n.status].tone]) : "border-t-2 border-dashed border-muted-foreground opacity-40",
                  dim(n.key) && "opacity-10",
                )}
              />
            ))}
            {lane.linked.filter((n) => !n.passes).sort((a, b) => a.col - b.col || a.row - b.row).map((n) =>
              draw(
                n,
                { ...stagger(n.col * 2), position: "absolute", left: nodeLeft(n.col), top: nodeTop(n.row), width: "var(--node)" },
                `${n.needs.length > 0 ? "left" : ""} ${lane.linked.some((o) => o.needs.includes(n.key)) ? "right" : ""}`,
              ),
            )}
          </div>
        </div>
      ) : null}
      {lane.loose.length > 0 ? <div className={cn("grid gap-3.5", lane.linked.length > 0 ? "grid-cols-[repeat(auto-fill,min(100%,296px))] gap-x-11" : "grid-cols-[repeat(auto-fill,minmax(min(100%,208px),1fr))]")}>{lane.loose.map((n, i) => draw(n, { ...stagger(i), position: "relative" }))}</div> : null}
      {open && check ? (
        <div ref={panel}>
          <CheckPanel repo={repo} node={open} check={check} onPick={onPick} />
        </div>
      ) : null}
    </section>
  );
}

// By repo, commit and file, so it never goes stale.
const workflowsRead = new Map<string, WorkflowJob[]>();

/** The jobs in each check's workflow file. `jobs` is null while the first ones load; without them the map has no lines. */
function useWorkflows(repo: string, oid: string, checks: CheckDetail[]) {
  const rpc = useRpc<typeof rpcContract>();
  // GitHub's own workflows (code scanning's "dynamic/…") have no file in the repo.
  const files = [...new Set(checks.flatMap((c) => (c.file?.startsWith(".github/workflows/") ? [c.file] : [])))];
  const missing = oid ? files.filter((f) => !workflowsRead.has(`${repo}@${oid}:${f}`)).join("\n") : "";
  const [failed, setFailed] = useState<{ missing: string; message: string } | null>(null);
  const [, loaded] = useState(0);
  useEffect(() => {
    if (!missing) return;
    let left = false;
    rpc.call("pr_workflows", { repo, oid, files: missing.split("\n") }).then(
      (r) => {
        for (const f of missing.split("\n")) workflowsRead.set(`${repo}@${oid}:${f}`, r[f] ?? []);
        if (!left) loaded((n) => n + 1);
      },
      (cause: unknown) => left || setFailed({ missing, message: cause instanceof Error ? cause.message : String(cause) }),
    );
    return () => void (left = true);
  }, [rpc, repo, oid, missing]);
  const error = missing && failed?.missing === missing ? failed.message : null;
  // After a push, or when another workflow starts, the map stays as it was until the new files are read.
  const last = useRef<Record<string, WorkflowJob[]> | null>(null);
  const jobs = missing && !error && !last.current ? null : Object.fromEntries(files.map((f) => [f, workflowsRead.get(`${repo}@${oid}:${f}`) ?? last.current?.[f] ?? []]));
  useEffect(() => {
    if (jobs) last.current = jobs;
  });
  return { error, jobs };
}

function ChecksTab({ repo, oid, checks, leftOut, live, wanted, onRerun }: {
  repo: string;
  /** The commit the checks ran on. */
  oid: string;
  checks: CheckDetail[];
  leftOut: number;
  live: boolean;
  /** The check a move on the Overview named, by checkKey; it opens and scrolls into view. */
  wanted: string | null;
  onRerun: () => void;
}) {
  const [picked, setPicked] = useState<string | null>(() => wanted ?? checks.filter((c) => c.status === "failing").map(checkKey)[0] ?? null);
  const { jobs, error } = useWorkflows(repo, oid, checks);
  const list = useGlide<HTMLDivElement>({ resizes: true });
  const ready = jobs !== null;
  useEffect(() => {
    if (wanted && ready) list.current?.querySelector("[data-glide]:has([aria-expanded=true])")?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [ready]); // once: later reloads must not move you
  if (checks.length === 0) return <EmptyState icon="CircleCheck">No CI checks reported for this PR.</EmptyState>;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <CheckBar checks={checks} />
        <RerunButton repo={repo} checks={checks} onDone={onRerun} />
      </div>
      {leftOut > 0 ? <p className="text-sm text-muted-foreground">{leftOut} more {leftOut === 1 ? "check is" : "checks are"} only on GitHub.</p> : null}
      {error ? <ActionError text={`Couldn't read the workflow files, so the jobs are shown without what they wait for: ${error}`} /> : null}
      <div ref={list} className="space-y-4">
        {jobs ? checkMap(checks, jobs, leftOut).map((lane, i) => <Lane key={lane.key} repo={repo} lane={lane} live={live} picked={picked} onPick={setPicked} place={i} />) : (
          <div aria-busy role="status" aria-label="Loading the map of the checks" className="flex gap-11 overflow-hidden p-4">
            {[0, 1, 2].map((i) => <div key={i} style={{ height: NODE_H }} className={cn("w-[296px] rounded-[var(--prd-radius-panel)]", SHIMMER)} />)}
          </div>
        )}
      </div>
    </div>
  );
}

// ---- Changed files ----

const FILE_ICON: Record<string, { name: string; className: string }> = {
  added: { name: "DiffAdded", className: "text-success" },
  removed: { name: "DiffRemoved", className: "text-destructive" },
  renamed: { name: "DiffRenamed", className: "text-muted-foreground" },
};
const cachedFiles = new Map<string, { headOid: string | null; files: PrFile[] }>();

/** What a file needs to take line comments into your review. */
interface ReviewContext {
  prId: string;
  /** The commit the diff on screen was read at. */
  headOid: string | null;
  prUrl: string;
  pendingReviewId: string | null;
  /** All review threads: published ones and your drafts both show under their lines. */
  threads: Thread[];
  viewer: string;
  author: string;
  onSaved: () => void;
}

export type DiffView = "inline" | "split";

const VIEW_KEY = "bb-github-pr-dashboard:diff-view";
const savedView = (): DiffView => {
  try {
    return localStorage.getItem(VIEW_KEY) === "split" ? "split" : "inline";
  } catch {
    return "inline";
  }
};


/** "line 5", "lines 3–6", or GitHub's "lines −24 to +24" when a range crosses from old to new. */
function rangeText(range: CommentRange): string {
  if (!range.start) return `line ${range.line}`;
  if (range.start.side === range.side) return `lines ${range.start.line}–${range.line}`;
  const mark = (side: "LEFT" | "RIGHT", line: number) => `${side === "LEFT" ? "−" : "+"}${line}`;
  return `lines ${mark(range.start.side, range.start.line)} to ${mark(range.side, range.line)}`;
}

/** Keeps one unrenderable diff from taking down the whole page. */
class DiffBoundary extends Component<{ children: ReactNode; url: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <p className="px-3 py-3 text-xs text-muted-foreground">
        This diff could not be shown here.{" "}
        <UrlLink href={this.props.url} className="underline">
          Open it on GitHub
        </UrlLink>
        .
      </p>
    );
  }
}

/** The lines a comment box is open on, and the commit and diff they were picked on: a push can renumber them while you write. */
type PickedRange = CommentRange & { headOid: string | null; patch: PrFile["patch"] };

const lineDraftKey = (prId: string, path: string, r: CommentRange) =>
  `line:${prId}:${path}:${r.start?.side ?? ""}${r.start?.line ?? ""}-${r.side}${r.line}`;

/** The same lines, as the diff viewer names them. */
const viewerSelection = (r: CommentRange) => ({
  start: r.start?.line ?? r.line,
  side: toViewerSide(r.start?.side ?? r.side),
  end: r.line,
  endSide: toViewerSide(r.side),
});

/** What an annotation under one line carries: the threads anchored there, and whether the comment box is open. */
interface LineNote {
  threadIds: string[];
  composer: boolean;
}

function FileDiff({
  file,
  defaultOpen,
  onViewed,
  review,
  view,
  codeTheme,
  target,
  flash,
}: {
  file: PrFile;
  defaultOpen: boolean;
  onViewed: (path: string, viewed: PrFile["viewed"]) => void;
  review: ReviewContext;
  view: DiffView;
  codeTheme: { name: string; mode: "dark" | "light" };
  /** What a jump is heading for: this file opens when it is the file or holds the thread. */
  target: string | null;
  flash: string | null;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [open, setOpen] = useState(defaultOpen);
  const [range, setRange] = useState<PickedRange | null>(null);
  const rows = useMemo(() => (file.patch ? parsePatch(file.patch) : []), [file.patch]);
  const fileThreads = useMemo(
    () => review.threads.filter((t) => t.path === file.path && (t.isPending || !t.isOutdated)),
    [review.threads, file.path],
  );
  const draftCount = fileThreads.filter((t) => t.isPending).length;
  const openCount = fileThreads.filter((t) => !t.isPending && !t.isResolved).length;
  const icon = FILE_ICON[file.status] ?? { name: "DiffModified", className: "text-warning-text" };
  const body = useArrive<HTMLDivElement>(open, "--prd-expand");
  const holdsTarget = target !== null && (target === file.path || fileThreads.some((t) => t.id === target));
  useEffect(() => {
    if (holdsTarget) setOpen(true);
  }, [holdsTarget, target]);

  const { busy, error, act } = useAction();
  const tick = (viewed: boolean) =>
    act("Couldn't save the tick", async () => {
      const before = file.viewed;
      onViewed(file.path, viewed ? "VIEWED" : "UNVIEWED");
      if (viewed) setOpen(false);
      try {
        await rpc.call("pr_file_viewed", { prId: review.prId, path: file.path, viewed });
      } catch (cause) {
        onViewed(file.path, before);
        throw cause;
      }
    });

  // Clicking the gutter +, or selecting line numbers (click, Shift-click, drag), opens the comment box.
  const pick = useCallback(
    (selection: SelectedLineRange | null) => {
      if (!selection) return;
      const next = rangeFromSelection(rows, selection);
      if (!next) return void toast.error("A comment can only cover lines inside one hunk of the diff.");
      if (closedDraft.current) {
        moveDraft(closedDraft.current, lineDraftKey(review.prId, file.path, next));
        closedDraft.current = null;
      }
      setRange({ ...next, headOid: review.headOid, patch: file.patch });
    },
    [rows, review.prId, review.headOid, file.path, file.patch],
  );
  // A push changed this file while a comment box was open. A new comment still goes to the commit you picked it on;
  // a pending review takes no commit, and a line that left the diff has nowhere to show its box, so those close.
  const closedDraft = useRef<string | null>(null);
  useEffect(() => {
    if (!range || range.patch === file.patch || (!review.pendingReviewId && rangeFromSelection(rows, viewerSelection(range)))) return;
    closedDraft.current = lineDraftKey(review.prId, file.path, range);
    setRange(null);
    toast.warning(`${file.path.split("/").pop()} changed while you were writing`, {
      description: "Pick the line again; your text moves there.",
    });
  }, [file.patch, review.pendingReviewId]); // a review can also start, from another file, after the push
  // The viewer rebuilds the whole diff when it gets a new options object, so keep one while nothing in it changes.
  const options = useMemo(
    () => ({
      diffStyle: view === "split" ? ("split" as const) : ("unified" as const),
      overflow: view === "split" ? ("wrap" as const) : ("scroll" as const),
      theme: codeTheme.name,
      themeType: codeTheme.mode,
      disableFileHeader: true,
      enableGutterUtility: true,
      onGutterUtilityClick: pick,
      enableLineSelection: true,
      controlledSelection: true,
      onLineSelectionEnd: pick,
    }),
    [view, codeTheme.name, codeTheme.mode, pick],
  );
  const save = (target: PickedRange, mode: "review" | "single") => async (body: string) => {
    const result = await rpc.call("pr_line_comment", {
      prId: review.prId,
      reviewId: review.pendingReviewId,
      headOid: target.headOid,
      path: file.path,
      side: target.side,
      line: target.line,
      ...(target.start ? { startLine: target.start.line, startSide: target.start.side } : {}),
      body,
      mode,
    });
    setRange(null);
    if (result.pending) toast.success("Added to your review", { description: "Only you can see it until you finish your review." });
    else toast.success("Comment posted");
    review.onSaved();
  };

  const notes = useMemo(() => {
    const byLine = new Map<string, DiffLineAnnotation<LineNote>>();
    const at = (side: "LEFT" | "RIGHT", line: number) => {
      const key = `${side}:${line}`;
      if (!byLine.has(key)) byLine.set(key, { side: toViewerSide(side), lineNumber: line, metadata: { threadIds: [], composer: false } });
      return byLine.get(key)!.metadata;
    };
    for (const t of fileThreads) if (t.line) at(t.side, t.line).threadIds.push(t.id);
    if (range) at(range.side, range.line).composer = true;
    return [...byLine.values()];
  }, [fileThreads, range]);

  const card = (t: Thread) => (
    <ThreadCard inline thread={t} viewer={review.viewer} author={review.author} onPosted={review.onSaved} wide={flash === t.id} />
  );
  // Under its line, a thread is a tinted band with its status spine: one border deep, not a card in the diff's card.
  const renderNote = (note: DiffLineAnnotation<LineNote>) => {
    const threads = note.metadata.threadIds.map((id) => fileThreads.find((t) => t.id === id)).filter((t): t is Thread => !!t);
    return (
      <div className="font-sans text-sm">
        {threads.map((t) =>
          t.isPending ? (
            <div key={t.id} className="relative space-y-3 border-y border-border bg-muted/30 py-4 pl-6 pr-4">
              <Spine tone="warn" />
              {t.startLine && t.startLine !== t.line ? <p className="text-xs text-muted-foreground">Lines {lineLabel(t)}</p> : null}
              {t.comments.map((c) => (
                <CommentBlock key={c.url} comment={c} onDeleted={review.onSaved}>
                  <Pill tone="warn">Pending</Pill>
                </CommentBlock>
              ))}
            </div>
          ) : t.isResolved ? (
            <details key={t.id} className="border-y border-border bg-muted/30 px-4 py-3">
              <summary className="cursor-pointer select-none text-xs text-muted-foreground transition-colors duration-[var(--prd-hover)] hover:text-foreground">
                Resolved conversation · {t.comments.length} comment{t.comments.length === 1 ? "" : "s"}
                {t.comments[0] ? ` from ${t.comments[0].author}` : ""}
              </summary>
              <div className="-mx-4 -mb-3 mt-3">{card(t)}</div>
            </details>
          ) : (
            <div key={t.id}>{card(t)}</div>
          ),
        )}
        {note.metadata.composer && range ? (
          <div className="border-y border-border bg-muted/30 p-4">
            <Composer
              key={`${range.start?.side}${range.start?.line}-${range.side}${range.line}`}
              draftKey={lineDraftKey(review.prId, file.path, range)}
              label={`Comment on ${file.path} ${rangeText(range)}`}
              placeholder={
                range.start
                  ? `Comment on ${rangeText(range)}…`
                  : `Comment on ${rangeText(range)}… (select several line numbers to cover a range)`
              }
              autoFocus
              onCancel={() => setRange(null)}
              actions={
                review.pendingReviewId
                  ? [{ label: "Add review comment", onSubmit: save(range, "review") }]
                  : [
                      { label: "Start a review", onSubmit: save(range, "review") },
                      { label: "Add single comment", onSubmit: save(range, "single") },
                    ]
              }
            />
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <article data-jump={file.path} data-file={file.path} className="scroll-mt-4 overflow-hidden rounded-[var(--prd-radius-panel)] border border-border">
      <div className="flex items-stretch">
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 px-4 py-3 text-left outline-none transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <Icon name={open ? "ChevronDown" : "ChevronRight"} className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <Icon name={icon.name} className={cn("size-3.5 shrink-0", icon.className)} aria-label={file.status} />
          <span className="flex min-w-0 flex-1 items-center gap-1">
            {file.previousPath ? <PathLabel path={file.previousPath} className="max-w-[40%] opacity-70" /> : null}
            {file.previousPath ? <Icon name="ArrowRight" className="size-3 shrink-0 text-muted-foreground" aria-hidden /> : null}
            <PathLabel path={file.path} />
          </span>
          {file.viewed === "DISMISSED" ? <Pill tone="warn">Changed since viewed</Pill> : null}
          {openCount > 0 ? (
            <Pill tone="neutral" icon="MessageSquare">
              {openCount}
            </Pill>
          ) : null}
          {draftCount > 0 ? <Pill tone="warn">{draftCount} pending</Pill> : null}
          <span className="shrink-0 font-mono text-xs tabular-nums text-success">+{file.additions}</span>
          <span className="shrink-0 font-mono text-xs tabular-nums text-destructive">−{file.deletions}</span>
        </button>
        {file.viewed && review.prId ? (
          <label className="flex shrink-0 cursor-pointer items-center gap-1.5 px-4 text-xs text-muted-foreground transition-colors duration-[var(--prd-hover)] hover:text-foreground">
            <input type="checkbox" checked={file.viewed === "VIEWED"} disabled={busy} onChange={(e) => void tick(e.target.checked)} aria-label={`Viewed ${file.path}`} />
            Viewed
          </label>
        ) : null}
      </div>
      <ActionError text={error} className="px-4 pb-3 text-right" />
      {open ? (
        file.patch ? (
          <div ref={body} className="border-t border-border">
            <DiffBoundary url={`${review.prUrl}/files`}>
            <PatchDiff<LineNote>
              patch={fullPatch(file)}
              options={options}
              selectedLines={range ? viewerSelection(range) : null}
              lineAnnotations={notes}
              renderAnnotation={renderNote}
            />
            </DiffBoundary>
          </div>
        ) : (
          <p className="border-t border-border px-3 py-3 text-xs text-muted-foreground">
            No diff to show: a binary file, or too large for GitHub to diff.
          </p>
        )
      ) : null}
    </article>
  );
}

const REVIEW_CHOICE: Record<ReviewEvent, { title: string; detail: string }> = {
  COMMENT: { title: "Comment", detail: "General feedback, without approving." },
  APPROVE: { title: "Approve", detail: "Approve merging these changes." },
  REQUEST_CHANGES: { title: "Request changes", detail: "Feedback that must be addressed before merging." },
};

/** "Finish your review": a summary plus Comment, Approve or Request changes. */
function ReviewBar({
  prId,
  pendingReviewId,
  draftCount,
  viewer,
  author,
  onSubmitted,
}: {
  prId: string;
  pendingReviewId: string | null;
  draftCount: number;
  viewer: string;
  author: string;
  onSubmitted: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [open, setOpen] = useState(false);
  const [event, setEvent] = useState<ReviewEvent>("COMMENT");
  const { draft: body, setDraft: setBody, sending: submitting, error, setError, send } = useSend(`review:${prId}`);
  const [discarding, setDiscarding] = useState(false);
  const sending = discarding || submitting !== null;
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const events = reviewEvents(viewer, author);
  const discard = async () => {
    if (!pendingReviewId) return;
    setDiscarding(true);
    setError(null);
    try {
      await rpc.call("pr_discard_review", { reviewId: pendingReviewId });
      toast.success("Pending review discarded");
      setConfirmDiscard(false);
      setOpen(false);
      onSubmitted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setDiscarding(false);
    }
  };
  const submit = () =>
    send("review", async () => {
      await rpc.call("pr_submit_review", { prId, reviewId: pendingReviewId, event, body });
      toast.success(event === "APPROVE" ? "Approved" : event === "REQUEST_CHANGES" ? "Changes requested" : "Review submitted");
      setOpen(false);
      onSubmitted();
    });
  return (
    <section aria-label="Your review" className={cn("rounded-[var(--prd-radius-panel)] border", pendingReviewId ? "border-warning/50" : "border-border")}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
        <Icon name="Eye" className={cn("size-4 shrink-0", pendingReviewId ? "text-warning-text" : "text-muted-foreground")} aria-hidden />
        {pendingReviewId ? (
          <span>
            <span className="font-medium">Review in progress</span>
            <span className="text-muted-foreground">
              {" "}· {draftCount} pending comment{draftCount === 1 ? "" : "s"}, visible only to you
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">
            Press + on a line, or click line numbers (Shift-click or drag for several), to comment, or review the whole PR.
          </span>
        )}
        <span className="ml-auto flex items-center gap-2">
          {pendingReviewId ? (
            confirmDiscard ? (
              <>
                <span className="text-xs text-muted-foreground">
                  Delete {draftCount} pending comment{draftCount === 1 ? "" : "s"}?
                </span>
                <Button size="sm" variant="ghost" disabled={sending} onClick={() => setConfirmDiscard(false)}>
                  Keep
                </Button>
                <Button size="sm" variant="destructive" disabled={sending} onClick={() => void discard()}>
                  {sending ? "Discarding…" : "Discard"}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(true)}>
                Discard review
              </Button>
            )
          ) : null}
          {confirmDiscard ? null : (
            <Button size="sm" variant={pendingReviewId ? "default" : "outline"} onClick={() => setOpen(!open)}>
              {pendingReviewId ? "Finish your review" : "Review changes"}
            </Button>
          )}
        </span>
      </div>
      {open ? (
        <div className="space-y-3 border-t border-border p-4">
          <textarea
            aria-label="Review summary"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Leave a summary (optional for Approve)…"
            rows={3}
            disabled={sending}
            className="block w-full resize-y rounded-[var(--prd-radius-control)] border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          />
          <fieldset className="space-y-2">
            <legend className="sr-only">Review type</legend>
            {events.map((e) => (
              <label key={e} className="flex cursor-pointer items-start gap-2 text-sm">
                <input
                  type="radio"
                  name={`review-${prId}`}
                  value={e}
                  checked={event === e}
                  onChange={() => setEvent(e)}
                  className="mt-1"
                />
                <span>
                  <span className="font-medium">{REVIEW_CHOICE[e].title}</span>
                  <span className="block text-xs text-muted-foreground">{REVIEW_CHOICE[e].detail}</span>
                </span>
              </label>
            ))}
            {viewer === author ? (
              <p className="text-xs text-muted-foreground">GitHub does not let you approve or request changes on your own pull request.</p>
            ) : null}
          </fieldset>
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)} disabled={sending}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void submit()} disabled={sending || !canSubmitReview(event, body, draftCount)}>
              {sending ? "Submitting…" : "Submit review"}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** The PR's changed files (the file list and the diffs share them): fetched when the Files tab first opens, and again after a push. */
function usePrFiles(repo: string, number: number, headOid: string | undefined, enabled: boolean) {
  const key = `${repo}#${number}`;
  const rpc = useRpc<typeof rpcContract>();
  const [loaded, setLoaded] = useState(cachedFiles.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);
  const requested = useRef<string | undefined>(undefined);
  const latest = useRef(0);
  const load = useCallback(() => {
    const request = ++latest.current;
    setError(null);
    rpc.call("pr_files", { repo, number }).then(
      (r) => {
        if (request !== latest.current) return;
        cachedFiles.set(key, r);
        setLoaded(r);
      },
      (cause: unknown) => {
        if (request === latest.current) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
  }, [rpc, repo, number, key]);
  useEffect(() => {
    if (!enabled || headOid === undefined || requested.current === headOid) return;
    requested.current = headOid;
    load();
  }, [enabled, headOid, load]);
  const setViewed = useCallback(
    (path: string, viewed: PrFile["viewed"]) => {
      const now = cachedFiles.get(key);
      if (!now) return;
      const next = { ...now, files: now.files.map((f) => (f.path === path ? { ...f, viewed } : f)) };
      cachedFiles.set(key, next);
      setLoaded(next);
    },
    [key],
  );
  return { files: loaded?.files ?? null, filesOid: loaded?.headOid ?? null, error, retry: load, setViewed };
}

function FilesTab({
  repo,
  number,
  prId,
  viewer,
  author,
  pendingReviewId,
  threads,
  files,
  filesOid,
  error,
  onRetry,
  onViewed,
  target,
  flash,
  onChanged,
}: {
  repo: string;
  number: number;
  prId: string;
  viewer: string;
  author: string;
  pendingReviewId: string | null;
  threads: Thread[];
  files: PrFile[] | null;
  filesOid: string | null;
  error: string | null;
  onRetry: () => void;
  onViewed: (path: string, viewed: PrFile["viewed"]) => void;
  target: string | null;
  flash: string | null;
  onChanged: () => void;
}) {
  const [view, setViewState] = useState<DiffView>(savedView);
  // bb's live code theme, so diffs match the rest of the app and follow light/dark switches.
  const codeTheme = experimental_useCodeTheme();
  const setView = (next: DiffView) => {
    setViewState(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // storage can be unavailable; the choice then lasts for this visit
    }
  };
  const drafts = threads.filter((t) => t.isPending);
  const review: ReviewContext = { prId, headOid: filesOid, prUrl: `https://github.com/${repo}/pull/${number}`, pendingReviewId, threads, viewer, author, onSaved: onChanged };
  const bar = prId ? (
    <ReviewBar
      prId={prId}
      pendingReviewId={pendingReviewId}
      draftCount={drafts.length}
      viewer={viewer}
      author={author}
      onSubmitted={onChanged}
    />
  ) : null;
  const failed = error ? (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-[var(--prd-radius-panel)] border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
      <span className="min-w-0 flex-1">{files ? `This diff may be out of date. ${error}` : error}</span>
      <Button size="sm" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  ) : null;
  if (failed && !files) return failed;
  if (!files) return <Skeleton rows={3} />;
  if (files.length === 0) return <EmptyState icon="FileDiff">No changed files.</EmptyState>;
  const additions = files.reduce((n, f) => n + f.additions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);
  return (
    <div className="space-y-4">
      {failed}
      {bar}
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">
          {files.length} file{files.length === 1 ? "" : "s"} changed,{" "}
          <span className="text-success">+{additions}</span> <span className="text-destructive">−{deletions}</span>
          {files.some((f) => f.viewed) ? <span>, {files.filter((f) => f.viewed === "VIEWED").length} of {files.length} viewed</span> : null}
        </p>
        <div className="ml-auto">
          <Segmented
            label="Diff layout"
            value={view}
            onChange={setView}
            options={[
              { id: "inline", label: "Inline", icon: "Rows2" },
              { id: "split", label: "Side by side", icon: "Columns2" },
            ]}
          />
        </div>
      </div>
      {files.map((f, i) => (
        <FileDiff
          key={f.path}
          file={f}
          view={view}
          codeTheme={codeTheme}
          defaultOpen={f.viewed !== "VIEWED" && (i < 3 || threads.some((t) => t.path === f.path && !t.isResolved))}
          onViewed={onViewed}
          review={review}
          target={target}
          flash={flash}
        />
      ))}
      {files.length === 100 ? (
        <p className="text-center text-xs text-muted-foreground">Showing the first 100 files; open GitHub for the rest.</p>
      ) : null}
    </div>
  );
}

// ---- Review threads ----

function CommentBlock({ comment, onDeleted, children }: { comment: Comment; onDeleted?: () => void; children?: ReactNode }) {
  return (
    <div className="flex gap-2.5">
      <Avatar login={comment.author} url={comment.avatarUrl} size={24} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 text-xs">
          <span className="font-semibold">{comment.author}</span>
          {children}
          <UrlLink href={comment.url} className="text-muted-foreground hover:underline">
            <Ago iso={comment.createdAt} />
          </UrlLink>
          {onDeleted ? <DeleteComment comment={comment} kind="review" onDeleted={onDeleted} /> : null}
        </div>
        {comment.body.trim() ? <Body content={comment.body} /> : null}
      </div>
    </div>
  );
}

/** Delete one of your own comments, after a confirm step. */
function DeleteComment({ comment, kind, onDeleted }: { comment: Comment; kind: "issue" | "review"; onDeleted: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [confirming, setConfirming] = useState(false);
  const { busy, error, act, clear } = useAction();
  const viewer = useContext(PrContext)?.viewer;
  // Write access lets GitHub delete anyone's comment; only offer it on your own.
  if (!comment.canDelete || !comment.id || !viewer || comment.author !== viewer) return null;
  const run = () =>
    act("Couldn't delete the comment", async () => {
      await rpc.call("pr_delete_comment", { id: comment.id, kind });
      toast.success("Comment deleted");
      onDeleted();
      setConfirming(false);
    });
  return confirming ? (
    <>
      <span className="ml-auto inline-flex items-center gap-1">
        <span className="text-muted-foreground">Delete this comment?</span>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setConfirming(false);
            clear();
          }}
        >
          Cancel
        </Button>
        <Button size="sm" variant="destructive" disabled={busy} onClick={() => void run()}>
          {busy ? "Deleting…" : "Delete"}
        </Button>
      </span>
      <ActionError text={error} className="order-last basis-full text-right" />
    </>
  ) : (
    <button
      type="button"
      aria-label="Delete comment"
      title="Delete comment"
      onClick={() => setConfirming(true)}
      className="ml-auto inline-flex size-6 items-center justify-center rounded-[var(--prd-radius-control)] text-muted-foreground transition-colors duration-[var(--prd-hover)] hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M3 6h18" />
        <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
        <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
      </svg>
    </button>
  );
}

function Hunk({ hunk }: { hunk: string }) {
  return (
    <pre className="overflow-x-auto rounded-[var(--prd-radius-control)] border border-border bg-muted/30 py-1 font-mono text-xs leading-5">
      {hunk.split("\n").map((line, i) => (
        <div
          key={i}
          className={cn(
            "px-3",
            line.startsWith("+") && "bg-success/10",
            line.startsWith("-") && "bg-destructive/10",
            line.startsWith("@@") && "text-muted-foreground",
          )}
        >
          {line || " "}
        </div>
      ))}
    </pre>
  );
}

/** A thread's status colour: amber while a reply is owed, green once resolved. */
function threadTone(thread: Thread, viewer: string, author: string): Tone {
  const status = threadStatus(thread, viewer, author);
  if (status === "resolved") return "good";
  return status === "waiting-on-you" || status === "author-replied" ? "warn" : "neutral";
}

function ThreadCard({
  thread,
  viewer,
  author,
  onPosted,
  inline = false,
  wide = false,
  onShowInDiff,
}: {
  thread: Thread;
  viewer: string;
  author: string;
  onPosted: () => void;
  /** Under its line in the Files view: a tinted band, without the file path or diff snippet the diff already shows. */
  inline?: boolean;
  /** Just jumped to: the spine widens, or the card is outlined, for a moment. */
  wide?: boolean;
  /** In the Comments view, when the thread's line is in the current diff. */
  onShowInDiff?: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [replying, setReplying] = useState(false);
  const { busy: toggling, error: toggleError, act } = useAction();
  const toggleResolved = () =>
    act(thread.isResolved ? "Couldn't unresolve the thread" : "Couldn't resolve the thread", async () => {
      const { resolved } = await rpc.call("pr_resolve_thread", { threadId: thread.id, resolved: !thread.isResolved });
      toast.success(resolved ? "Thread resolved" : "Thread reopened");
      onPosted();
    });
  const pill = {
    resolved: (
      <Pill tone="good" icon="CircleCheck">
        Resolved{thread.resolvedBy ? ` by ${thread.resolvedBy === viewer ? "you" : thread.resolvedBy}` : ""}
      </Pill>
    ),
    "waiting-on-you": (
      <Pill tone="warn" icon="Clock">
        Waiting on your reply
      </Pill>
    ),
    "you-replied": (
      <Pill tone="neutral" icon="ArrowTurnBackward">
        You replied
      </Pill>
    ),
    "waiting-on-author": (
      <Pill tone="neutral" icon="Clock">
        Waiting on {author}
      </Pill>
    ),
    "author-replied": (
      <Pill tone="warn" icon="ArrowTurnBackward">
        {author} replied
      </Pill>
    ),
  }[threadStatus(thread, viewer, author)];
  const tone = threadTone(thread, viewer, author);
  return (
    <article
      data-jump={thread.id || undefined}
      className={cn(
        "group relative scroll-mt-24 space-y-4",
        inline
          ? "border-y border-border bg-muted/30 py-4 pl-6 pr-4"
          : cn("isolate rounded-[var(--prd-radius-panel)] p-5 ring-inset transition-shadow duration-300", wide ? "ring-2 ring-ring" : "ring-1 ring-border"),
      )}
    >
      {inline ? <Spine tone={tone} wide={wide} /> : <Tint tone={tone} />}
      <header className="relative flex flex-wrap items-center gap-2">
        {inline ? (
          <span className="text-xs text-muted-foreground">
            {thread.startLine && thread.startLine !== thread.line ? `Lines ${lineLabel(thread)}` : `Line ${thread.line}`}
          </span>
        ) : (
          <PathLabel path={thread.path} line={lineLabel(thread)} className="min-w-[10rem] flex-1" />
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {thread.isOutdated ? <Pill tone="neutral">Outdated</Pill> : null}
          {pill}
          {onShowInDiff ? (
            <Button size="sm" variant="outline" onClick={onShowInDiff}>
              <Icon name="FileDiff" className="size-3.5" />
              Show in diff
            </Button>
          ) : null}
        </span>
      </header>
      {thread.diffHunk && !inline ? <Hunk hunk={thread.diffHunk} /> : null}
      <div className="space-y-4">
        {thread.comments.map((c) => (
          <CommentBlock key={c.url} comment={c} onDeleted={onPosted} />
        ))}
        {replying ? (
          <Composer
            draftKey={`reply:${thread.id}`}
            label={`Reply on ${thread.path}`}
            placeholder="Write a reply…"
            autoFocus
            onCancel={() => setReplying(false)}
            actions={[
              {
                label: "Reply",
                onSubmit: async (body) => {
                  const result = await rpc.call("pr_reply", { threadId: thread.id, body });
                  setReplying(false);
                  if (result.pending) {
                    toast.warning("Reply added to your pending review", {
                      description: "It stays hidden from others until you finish your review.",
                    });
                  } else {
                    toast.success("Reply posted");
                  }
                  onPosted();
                },
              },
            ]}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {thread.id ? (
              <Button size="sm" variant="outline" onClick={() => setReplying(true)}>
                <Icon name="ArrowTurnBackward" className="size-3.5" />
                Reply
              </Button>
            ) : null}
            {thread.id && !thread.isPending && thread.canToggleResolved ? (
              <Button size="sm" variant="outline" disabled={toggling} onClick={() => void toggleResolved()}>
                <Icon name={thread.isResolved ? "RotateCcw" : "CircleCheck"} className="size-3.5" />
                {toggling ? (thread.isResolved ? "Unresolving…" : "Resolving…") : thread.isResolved ? "Unresolve" : "Resolve"}
              </Button>
            ) : null}
            {!thread.isResolved ? <FixWithAgent subject={{ kind: "thread", thread }} /> : null}
            {thread.comments[0] ? (
              <UrlLink
                href={thread.comments[0].url}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Open on GitHub
                <Icon name="ExternalLink" className="size-3" aria-hidden />
              </UrlLink>
            ) : null}
            <ActionError text={toggleError} className="basis-full" />
          </div>
        )}
      </div>
    </article>
  );
}

type ThreadFilter = "unresolved" | "resolved";

function ThreadsTab({
  threads,
  viewer,
  author,
  onPosted,
  flash,
  onShowInDiff,
}: {
  threads: Thread[];
  viewer: string;
  author: string;
  onPosted: () => void;
  flash: string | null;
  onShowInDiff: (threadId: string) => void;
}) {
  // Your unsubmitted review's drafts live in the Files tab until you finish the review.
  const published = threads.filter((t) => !t.isPending);
  const open = published.filter((t) => !t.isResolved);
  const resolved = published.filter((t) => t.isResolved);
  const [filter, setFilter] = useState<ThreadFilter>(open.length > 0 ? "unresolved" : "resolved");
  if (published.length === 0) return <EmptyState icon="MessageSquare">No review comments on this PR.</EmptyState>;
  const shown = filter === "unresolved" ? open : resolved;
  const yours = viewer === author;
  // On your PR: threads waiting on you. On someone else's: threads the author answered.
  const waiting = open.filter((t) => threadStatus(t, viewer, author) === (yours ? "waiting-on-you" : "author-replied")).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Thread status"
          value={filter}
          onChange={setFilter}
          options={[
            { id: "unresolved", label: "Unresolved", count: open.length, countTone: open.length > 0 ? "bad" : "neutral" },
            { id: "resolved", label: "Resolved", count: resolved.length },
          ]}
        />
        {waiting > 0 ? (
          <span className="text-xs text-warning-text">
            {yours ? `${waiting} waiting on your reply` : `${waiting} answered by ${author}`}
          </span>
        ) : null}
      </div>
      {shown.length === 0 ? (
        <EmptyState icon="CircleCheck">{filter === "unresolved" ? "Every thread is resolved." : "No resolved threads yet."}</EmptyState>
      ) : (
        <div className="space-y-4">
          {shown.map((t, i) => (
            <ThreadCard
              key={t.id || `${filter}-${i}`}
              thread={t}
              viewer={viewer}
              author={author}
              onPosted={onPosted}
              wide={flash === t.id}
              onShowInDiff={t.id && t.line && !t.isOutdated ? () => onShowInDiff(t.id) : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ---- Overview: the description, then comments and reviews ----

/** Long text folds behind "Show more". Tabbing into the hidden part opens it. */
function Fold({ max, children }: { max: number; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const text = box.current?.firstElementChild;
    if (!text) return;
    // A little too long shows whole: the button would take as much room.
    const measure = () => setLong(text.clientHeight > max * 1.25);
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(text);
    return () => sizes.disconnect();
  }, [max]);
  const folded = long && !open;
  return (
    <>
      <div
        ref={box}
        style={folded ? { maxHeight: max } : undefined}
        className={cn("scroll-mt-6", folded && "overflow-hidden [mask-image:linear-gradient(to_bottom,black_65%,transparent)]")}
        onFocus={(e) => {
          if (e.target.matches(":focus-visible")) setOpen(true);
        }}
      >
        <div>{children}</div>
      </div>
      {long ? (
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={open}
          className="-ml-2"
          onClick={() => {
            setOpen(!open);
            // Folding from the end of a long text would leave you far below it.
            if (open && box.current && box.current.getBoundingClientRect().top < 0) box.current.scrollIntoView({ block: "start" });
          }}
        >
          <Icon name="ChevronDown" className={cn("size-3.5 transition-transform duration-[var(--prd-expand)] ease-[var(--prd-spring)]", open && "rotate-180")} aria-hidden />
          {open ? "Show less" : "Show more"}
        </Button>
      ) : null}
    </>
  );
}

const MOVE_ICON: Record<Move["kind"], string> = {
  branch: "GitBranch",
  check: "CircleX",
  thread: "MessageSquare",
  review: "Eye",
  commits: "GitBranch",
  draft: "GitPullRequestDraft",
  merge: "GitMerge",
};
const MOVES_SHOWN = 5;

function MoveList({ moves, faces, onGo }: { moves: Move[]; faces: ReadonlyMap<string, string | null>; onGo: (go: NonNullable<Move["go"]>) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? moves : moves.slice(0, MOVES_SHOWN);
  return (
    <ul className="-mx-2">
      {shown.map((move, i) => {
        const { go } = move;
        const Tag = go ? "button" : "div";
        const face = move.who !== undefined && faces.has(move.who);
        return (
          <li key={move.id} data-glide={move.id} style={stagger(i)} className={RISE}>
            <Tag
              {...(go ? { type: "button" as const, onClick: () => onGo(go) } : null)}
              className={cn(
                "group/move flex w-full items-start gap-3 rounded-[var(--prd-radius-panel)] p-2 text-left outline-none",
                go && "transition-colors duration-[var(--prd-hover)] hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              )}
            >
              {face ? (
                <Avatar login={move.who!} url={faces.get(move.who!) ?? null} size={32} />
              ) : (
                <span
                  aria-hidden
                  className={cn(
                    "relative grid size-8 shrink-0 place-items-center overflow-hidden rounded-full transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:transition-none",
                    go && "group-hover/move:-rotate-6 group-hover/move:scale-110",
                    TONE_TEXT[move.tone],
                  )}
                >
                  <span className="absolute inset-0 bg-current opacity-10" />
                  <Icon name={move.kind === "check" && move.tone !== "bad" ? "Clock" : MOVE_ICON[move.kind]} className="relative size-4" />
                </span>
              )}
              <span className="min-w-0 flex-1 self-center">
                <span className="block break-words text-sm font-medium">{move.text}</span>
                {move.where || move.detail ? (
                  <span className="line-clamp-2 break-words text-xs text-muted-foreground">
                    {move.where ? <span className="mr-1.5 font-mono text-foreground/80">{move.where}</span> : null}
                    {move.detail}
                  </span>
                ) : null}
              </span>
              {go ? (
                <Icon
                  name="ArrowRight"
                  className="size-3.5 shrink-0 self-center text-muted-foreground opacity-50 transition-[translate,opacity] duration-200 group-hover/move:translate-x-0.5 group-hover/move:opacity-100 motion-reduce:transition-none"
                  aria-hidden
                />
              ) : null}
            </Tag>
          </li>
        );
      })}
      {moves.length > MOVES_SHOWN ? (
        <li>
          <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${moves.length - MOVES_SHOWN} more`}
          </Button>
        </li>
      ) : null}
    </ul>
  );
}

/** What the PR waits for: from you first, then from everyone else. */
function Moves({ pr, onGo }: { pr: PrDetail; onGo: (go: NonNullable<Move["go"]>) => void }) {
  const { yours, others } = nextMoves(pr);
  const glide = useGlide<HTMLDivElement>();
  const faces = new Map([
    ...pr.threads.flatMap((t) => t.comments.map((c) => [c.author, c.avatarUrl] as const)),
    ...pr.reviewers.map((v) => [v.name, v.avatarUrl] as const),
    [pr.author, pr.authorAvatarUrl] as const,
  ]);
  return (
    <div ref={glide} className="space-y-4">
      <section aria-label="Your move" className="relative isolate space-y-2 rounded-[var(--prd-radius-panel)] border border-border p-4">
        <Tint tone={yours[0]?.tone ?? "good"} />
        <h3 className="flex items-center gap-2 text-base font-semibold">
          Your move
          {yours.length > 0 ? <span className="rounded-full bg-foreground/10 px-1.5 text-xs tabular-nums">{yours.length}</span> : null}
        </h3>
        {yours.length > 0 ? (
          <MoveList moves={yours} faces={faces} onGo={onGo} />
        ) : (
          <p className="flex items-center gap-3 text-sm text-muted-foreground">
            <Icon name="CircleCheck" className="size-5 shrink-0 text-success" aria-hidden />
            Nothing for you to do right now.
          </p>
        )}
      </section>
      {others.length > 0 ? (
        <section aria-label="Waiting on others" className="space-y-2 rounded-[var(--prd-radius-panel)] border border-border p-4">
          <h3 className="text-base font-semibold">Waiting on others</h3>
          <MoveList moves={others} faces={faces} onGo={onGo} />
        </section>
      ) : null}
    </div>
  );
}

function ConversationTab({
  pr,
  end,
  onGo,
  onPosted,
}: {
  pr: PrDetail;
  /** When it was merged or closed; only the list knows. */
  end: string | null;
  onGo: (go: NonNullable<Move["go"]>) => void;
  onPosted: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const { id: subjectId, canEdit } = pr;
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [subjectId]);
  const description = pr.timeline.find((e) => e.url === pr.url);
  const open = pr.state === "OPEN";
  return (
    <div className={cn("grid gap-6", open && "@5xl:grid-cols-[minmax(0,56rem)_20rem] @5xl:gap-8")}>
      {open ? (
        <div className="@5xl:sticky @5xl:top-3 @5xl:order-last @5xl:max-h-[calc(100dvh-6rem)] @5xl:self-start @5xl:overflow-y-auto">
          <Moves pr={pr} onGo={onGo} />
        </div>
      ) : null}
      {/* A conversation is prose: keep its lines readable on wide tabs. */}
      <div className="min-w-0 max-w-4xl space-y-8">
        {editing ? (
          <section aria-label="Edit the description" className="rounded-[var(--prd-radius-panel)] border border-border bg-muted/30 p-5">
            <InlineEdit
              key={subjectId}
              value={pr.body}
              label="Description"
              multiline
              placeholder="Describe the change (Markdown)"
              onCancel={() => setEditing(false)}
              onSave={async (next) => {
                await rpc.call("pr_edit", { prId: subjectId, body: next });
                toast.success("Description updated");
                setEditing(false);
                onPosted();
              }}
            />
          </section>
        ) : description ? (
          <section aria-label="Description" className="relative space-y-4 rounded-[var(--prd-radius-panel)] border border-border bg-muted/30 p-5">
            <div className="flex items-center gap-3">
              <Avatar login={description.author} url={description.avatarUrl} size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{description.author}</p>
                <UrlLink href={description.url} className="text-xs text-muted-foreground hover:underline">
                  opened this <Ago iso={description.createdAt} />
                </UrlLink>
              </div>
              {canEdit && subjectId ? <EditButton label="Edit description" onClick={() => setEditing(true)} /> : null}
            </div>
            <Fold max={420}>
              <Body content={description.body} />
            </Fold>
          </section>
        ) : (
          <div className="flex items-center gap-2 rounded-[var(--prd-radius-panel)] border border-dashed border-border px-5 py-4 text-sm text-muted-foreground">
            No description.
            {canEdit && subjectId ? (
              <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                Add one
              </Button>
            ) : null}
          </div>
        )}
        <Story pr={pr} end={end} onGo={onGo} onDeleted={onPosted} />
        {subjectId ? (
          <section aria-label="Add a comment" className="flex gap-4">
            <Avatar login={pr.viewer} url={faceOf(pr, pr.viewer)} size={32} />
            <div className="min-w-0 flex-1 space-y-3 rounded-[var(--prd-radius-panel)] rounded-tl-sm border border-border p-4">
              <h4 className="text-sm font-semibold">Add a comment</h4>
              <Composer
                draftKey={`comment:${subjectId}`}
                label="Comment on this pull request"
                placeholder="Leave a comment…"
                actions={[
                  {
                    label: "Comment",
                    onSubmit: async (body) => {
                      await rpc.call("pr_comment", { subjectId, body });
                      toast.success("Comment posted");
                      onPosted();
                    },
                  },
                ]}
              />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** Someone's picture, from anything they did on this PR. */
function faceOf(pr: PrDetail, login: string): string | null {
  if (login === pr.author) return pr.authorAvatarUrl;
  const seen = [...pr.timeline, ...pr.threads.flatMap((t) => t.comments), ...pr.commits].find((c) => c.author === login);
  return (seen ?? pr.reviewers.find((v) => v.name === login))?.avatarUrl ?? null;
}

type StoryFilter = "all" | StoryStep["kind"];
const STORY_FILTERS: { id: StoryFilter; label: string; icon: string }[] = [
  { id: "all", label: "Everything", icon: "Layers" },
  { id: "comment", label: "Comments", icon: "MessageSquare" },
  { id: "review", label: "Reviews", icon: "Eye" },
  { id: "commits", label: "Commits", icon: "GitBranch" },
];
/** Commits shown in one step; the Commits tab has the rest. */
const COMMITS_SHOWN = 4;

function Story({ pr, end, onGo, onDeleted }: { pr: PrDetail; end: string | null; onGo: (go: NonNullable<Move["go"]>) => void; onDeleted: () => void }) {
  const story = useMemo(() => storyOf(pr), [pr]);
  const [picked, setFilter] = useState<StoryFilter>("all");
  const kinds = new Set(story.map((s) => s.kind));
  // A reload can remove the last step of the picked kind, and its filter with it.
  const filter = picked !== "all" && kinds.has(picked) && kinds.size > 1 ? picked : "all";
  const shown = filter === "all" ? story : story.filter((s) => s.kind === filter);
  const state = prState(pr);
  return (
    <section aria-label="Activity" className="space-y-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h3 className="text-base font-semibold">Activity</h3>
        {kinds.size > 1 ? (
          <Segmented
            label="Show activity"
            value={filter}
            onChange={setFilter}
            options={STORY_FILTERS.filter((f) => f.id === "all" || kinds.has(f.id)).map((f) => ({
              ...f,
              count: f.id === "all" ? undefined : story.reduce((n, s) => (s.kind !== f.id ? n : n + (s.kind === "commits" ? s.commits.length : 1)), 0),
            }))}
          />
        ) : null}
      </div>
      {story.length === 0 ? (
        <EmptyState icon="MessageSquare">No comments, reviews or commits yet.</EmptyState>
      ) : (
        // Keyed, so a filter's steps arrive as a new list.
        <ol key={filter} className="relative space-y-6 before:absolute before:bottom-4 before:left-4 before:top-4 before:w-px before:bg-border">
          {shown.map((step, i) => (
            <li key={step.id} style={stagger(i)} className={cn("relative flex gap-4", RISE)}>
              <StoryNode step={step} />
              <div className="min-w-0 flex-1 space-y-2 pt-1.5">
                <StoryStepBody step={step} prUrl={pr.url} onGo={onGo} onDeleted={onDeleted} />
              </div>
            </li>
          ))}
          {pr.state !== "OPEN" && filter === "all" ? (
            <li style={stagger(shown.length)} className={cn("relative flex items-center gap-4", RISE)}>
              <span className={cn("relative z-10 grid size-8 shrink-0 place-items-center rounded-full bg-background ring-4 ring-background", TONE_TEXT[state.tone])} aria-hidden>
                <span className="absolute inset-0 rounded-full bg-current opacity-15" />
                <Icon name={state.icon} className="relative size-4" />
              </span>
              <p className="text-sm font-semibold">
                <span className={TONE_TEXT[state.tone]}>{state.label === "Merged" ? `Merged into ${pr.baseRefName}` : "Closed without merging"}</span>
                {end ? <span className="ml-2 text-xs font-normal text-muted-foreground"><Ago iso={end} /></span> : null}
              </p>
            </li>
          ) : null}
        </ol>
      )}
    </section>
  );
}

/** The step's face: who did it, with a small badge for what it was. */
function StoryNode({ step }: { step: StoryStep }) {
  const review = step.kind === "review" ? REVIEW[step.entry?.reviewState ?? "COMMENTED"] : undefined;
  const icon = step.kind === "commits" ? "GitBranch" : review?.icon;
  return (
    <span className="relative z-10 h-fit shrink-0 rounded-full ring-4 ring-background">
      <Avatar login={step.author} url={step.avatarUrl} size={32} />
      {icon ? (
        <span className={cn("absolute -bottom-1 -right-1 grid size-[18px] place-items-center rounded-full bg-background", TONE_TEXT[review?.tone ?? "neutral"])} aria-hidden>
          <Icon name={icon} className="size-3.5" />
        </span>
      ) : null}
    </span>
  );
}

/** A bubble is as wide as its text. Not with a table: bb sizes a table from the box around it, so the two would resize each other on every frame. */
const HUG = "w-fit has-[table]:w-full";

function StoryStepBody({ step, prUrl, onGo, onDeleted }: { step: StoryStep; prUrl: string; onGo: (go: NonNullable<Move["go"]>) => void; onDeleted: () => void }) {
  const who = (verb: ReactNode, href?: string) => (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="font-semibold">{step.author}</span>
      {verb}
      {href ? (
        <UrlLink href={href} className="text-muted-foreground hover:underline">
          <Ago iso={step.at} />
        </UrlLink>
      ) : (
        <span className="text-muted-foreground">
          <Ago iso={step.at} />
        </span>
      )}
      {step.kind === "comment" ? <DeleteComment comment={step.entry} kind="issue" onDeleted={onDeleted} /> : null}
    </div>
  );
  const plain = (text: string) => <span className="text-muted-foreground">{text}</span>;
  if (step.kind === "comment") {
    return (
      <>
        {who(plain("commented"), step.entry.url)}
        {step.entry.body.trim() ? (
          <div className={cn("max-w-full rounded-[var(--prd-radius-panel)] rounded-tl-sm bg-muted/50 px-4 py-3", HUG)}>
            <Fold max={260}>
              <Body content={step.entry.body} />
            </Fold>
          </div>
        ) : null}
      </>
    );
  }
  if (step.kind === "commits") {
    const { commits } = step;
    const more = commits.length - COMMITS_SHOWN;
    return (
      <>
        {who(plain(`added ${commits.length === 1 ? "a commit" : `${commits.length} commits`}`))}
        <ul className="space-y-1.5">
          {commits.slice(-COMMITS_SHOWN).map((c) => (
            <li key={c.oid} className="flex items-center gap-2.5 text-sm">
              <Icon
                name={c.ci ? STATUS[c.ci].icon : "Minus"}
                className={cn("size-4 shrink-0", TONE_TEXT[c.ci ? STATUS[c.ci].tone : "neutral"])}
                aria-label={c.ci ? `CI ${c.ci}` : "No CI"}
              />
              <UrlLink href={`${prUrl}/commits/${c.oid}`} title={c.headline} className="min-w-0 truncate hover:underline">
                {c.headline}
              </UrlLink>
            </li>
          ))}
        </ul>
        {more > 0 ? (
          <Button size="sm" variant="ghost" className="-ml-2" onClick={() => onGo({ tab: "commits" })}>
            {more} earlier in Commits
          </Button>
        ) : null}
      </>
    );
  }
  const { entry, threads } = step;
  const review = REVIEW[entry?.reviewState ?? "COMMENTED"] ?? REVIEW.COMMENTED;
  const body = entry?.body.trim() ? entry.body : null;
  return (
    <>
      {who(
        entry ? <span className={cn("font-medium", TONE_TEXT[review.tone])}>{review.verb}</span> : plain(threads.length === 1 ? "commented on a line" : `commented on ${threads.length} lines`),
        entry?.url ?? threads[0]?.comments[0]?.url,
      )}
      {body || threads.length > 0 ? (
        <div className={cn("relative isolate min-w-[min(100%,20rem)] max-w-full space-y-3 rounded-[var(--prd-radius-panel)] rounded-tl-sm px-4 py-3 ring-1 ring-inset ring-border", HUG)}>
          <Tint tone={review.tone} />
          {body ? (
            <Fold max={260}>
              <Body content={body} />
            </Fold>
          ) : null}
          {threads.length > 0 ? (
            <ul className="-mx-2 space-y-0.5">
              {threads.map((t) => (
                <li key={t.comments[0].url}>
                  <LineNote thread={t} onGo={onGo} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** A line comment inside its review: where, the gist, and whether it is settled. An open one opens in Comments. */
function LineNote({ thread: t, onGo }: { thread: Thread; onGo: (go: NonNullable<Move["go"]>) => void }) {
  const go = !t.isResolved && t.id;
  const Tag = go ? "button" : "div";
  return (
    <Tag
      {...(go ? { type: "button" as const, onClick: () => onGo({ thread: t.id }) } : null)}
      className={cn(
        "group/note flex w-full items-start gap-2.5 rounded-[var(--prd-radius-control)] px-2 py-1.5 text-left text-sm outline-none",
        go && "transition-colors duration-[var(--prd-hover)] hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      )}
    >
      <Icon
        name={t.isResolved ? "CircleCheck" : "MessageSquare"}
        className={cn("mt-0.5 size-4 shrink-0", TONE_TEXT[t.isResolved ? "good" : "neutral"])}
        aria-label={t.isResolved ? "Resolved" : "Unresolved"}
      />
      <span className={cn("min-w-0 flex-1 break-words", t.isResolved && "text-muted-foreground")}>
        <span className="mr-2 font-mono text-xs text-muted-foreground" title={t.path}>
          {t.path.split("/").at(-1)}
          {t.line ? `:${lineLabel(t)}` : ""}
        </span>
        {gist(t.comments[0].body)}
      </span>
      {go ? <Icon name="ArrowRight" className="mt-1 size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-200 group-hover/note:opacity-100 group-focus-visible/note:opacity-100" aria-hidden /> : null}
    </Tag>
  );
}

/** Newest first; the commits after your latest review are marked, since they are what a re-review covers. */
function CommitsTab({ commits, total, prUrl, myReviewOid }: { commits: PrCommit[]; total: number; prUrl: string; myReviewOid: string | null }) {
  if (commits.length === 0) return <EmptyState icon="GitBranch">No commits.</EmptyState>;
  const reviewed = myReviewOid ? commits.findIndex((c) => c.oid === myReviewOid) : -1;
  return (
    <div className="max-w-4xl space-y-3">
      {total > commits.length ? (
        <p className="text-xs text-muted-foreground">
          The latest {commits.length} of {total} commits.{" "}
          <UrlLink href={`${prUrl}/commits`} className="hover:underline">
            All on GitHub
          </UrlLink>
        </p>
      ) : null}
      <ol className="relative space-y-1 before:absolute before:bottom-6 before:left-7 before:top-6 before:w-px before:bg-border">
        {commits.map((c, i) => (
          <li key={c.oid} style={stagger(i)} className={RISE}>
            {i === reviewed ? (
              <p className={cn("relative mb-1 mt-3 flex items-center gap-2 bg-background py-1 pl-[1.3rem] text-xs font-medium", i > 0 ? TONE_TEXT.warn : "text-muted-foreground")}>
                <Icon name="Eye" className="size-3.5" aria-hidden />
                {i > 0 ? `Your latest review was here; ${i} new ${i === 1 ? "commit" : "commits"} above` : "Your latest review was on this commit"}
              </p>
            ) : null}
            <div className="relative flex items-center gap-4 rounded-[var(--prd-radius-panel)] px-3 py-2.5 transition-colors duration-[var(--prd-hover)] hover:bg-muted/60">
              {reviewed > 0 && i < reviewed ? <Spine tone="warn" /> : null}
              <span className="rounded-full ring-4 ring-background">
                <Avatar login={c.author} url={c.avatarUrl} size={32} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium" title={c.headline}>
                  {c.headline}
                </p>
                <p className="text-xs text-muted-foreground">
                  {c.author} committed <Ago iso={c.committedDate} />
                </p>
              </div>
              {c.ci ? (
                <Icon name={STATUS[c.ci].icon} className={cn("size-4 shrink-0", TONE_TEXT[STATUS[c.ci].tone])} aria-label={`CI ${c.ci}`} />
              ) : null}
              <UrlLink
                href={`${prUrl}/commits/${c.oid}`}
                className="shrink-0 rounded-[var(--prd-radius-control)] border border-border px-2 py-0.5 font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                {c.shortOid}
              </UrlLink>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---- Page ----

/** Close an open PR (with a confirm step) or reopen a closed one; merged PRs stay merged. */
/** Reopen a closed PR; for an open one, the confirm step after "Close pull request" in the menu. */
function StateButton({
  prId,
  state,
  confirming,
  setConfirming,
  onDone,
}: {
  prId: string;
  state: string;
  confirming: boolean;
  setConfirming: (v: boolean) => void;
  onDone: () => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const { busy, error, act, clear } = useAction();
  if (!prId || (state !== "OPEN" && state !== "CLOSED")) return null;
  const action = state === "OPEN" ? "close" : "reopen";
  const run = () =>
    act(`Couldn't ${action} the pull request`, async () => {
      await rpc.call("pr_set_state", { prId, action });
      toast.success(action === "close" ? "Pull request closed" : "Pull request reopened");
      onDone();
      setConfirming(false);
    });
  if (action === "reopen") {
    return (
      <>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
          <Icon name="GitPullRequest" className="size-3.5" />
          {busy ? "Reopening…" : "Reopen"}
        </Button>
        <ActionError text={error} className="order-last basis-full text-right" />
      </>
    );
  }
  return confirming ? (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          setConfirming(false);
          clear();
        }}
      >
        Cancel
      </Button>
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void run()}>
        {busy ? "Closing…" : "Confirm close"}
      </Button>
      <ActionError text={error} className="order-last basis-full text-right" />
    </>
  ) : null;
}

const GLYPHS: Record<string, ReactNode> = {
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </>
  ),
  ask: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </>
  ),
  explain: (
    <>
      <path d="M12 7v14" />
      <path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />
    </>
  ),
  fix: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />,
  out: (
    <>
      <path d="M7 7h10v10" />
      <path d="M7 17 17 7" />
    </>
  ),
  hash: (
    <>
      <path d="M4 9h16" />
      <path d="M4 15h16" />
      <path d="M10 3 8 21" />
      <path d="M16 3l-2 18" />
    </>
  ),
  more: (
    <>
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </>
  ),
};
/** Lucide outlines bb's icon set lacks, drawn inline. */
function Glyph({ name, className }: { name: keyof typeof GLYPHS; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn("size-4", className)} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {GLYPHS[name]}
    </svg>
  );
}

type MenuItem =
  | { label: string; detail?: string; icon: ReactNode; onSelect: () => void; disabled?: boolean; danger?: boolean }
  | "separator";

/** A small menu: arrows move, Enter picks, Esc or a click outside closes. */
function Menu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    root.current?.querySelector<HTMLElement>("[role=menuitem]:not([disabled])")?.focus();
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);
  const onKey = (e: React.KeyboardEvent) => {
    const all = Array.from(root.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([disabled])") ?? []);
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      all[(at + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
    }
  };
  return (
    <div ref={root} className="relative" onKeyDown={onKey}>
      <Button ref={trigger} variant="ghost" size="icon" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Glyph name="more" />
      </Button>
      {open ? (
        <div
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full z-50 mt-1 w-80 rounded-[var(--prd-radius-panel)] border border-border bg-popover p-1.5 text-popover-foreground shadow-lg"
        >
          {items.map((item, i) =>
            item === "separator" ? (
              <div key={i} role="separator" className="my-1.5 h-px bg-border" />
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={cn(
                  "flex w-full items-start gap-3 rounded-[var(--prd-radius-control)] px-2.5 py-2 text-left text-sm outline-none transition-colors duration-[var(--prd-hover)] hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50",
                  item.danger && "text-destructive",
                )}
              >
                <span className={cn("mt-0.5 shrink-0", item.danger ? "text-destructive" : "text-muted-foreground")}>{item.icon}</span>
                <span className="min-w-0">
                  <span className="block">{item.label}</span>
                  {item.detail ? <span className="block text-xs text-muted-foreground">{item.detail}</span> : null}
                </span>
              </button>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

type LinkThread = { id: string; title: string; project: string; updatedAt: number };

/** Pick a bb thread to give this PR as context; its branch thread and its project's threads come first. */
function LinkToThread({ pr, onClose }: { pr: PrDetail; onClose: () => void }) {
  const { target, send } = useHandOff();
  const [threads, setThreads] = useState<LinkThread[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    target(pr).then(
      (t) => setThreads(t.threads),
      (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, []);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (threads ?? []).filter((t) => words.every((w) => `${t.title} ${t.project}`.toLowerCase().includes(w)));
  const choose = async (t: LinkThread) => {
    setBusy(true);
    try {
      await send(t.id, t.title, prPrompts.link(pr));
      onClose();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Link this pull request to a thread"
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        className="w-full max-w-lg space-y-3 rounded-[var(--prd-radius-panel)] border border-border bg-background p-4 shadow-xl"
      >
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Link to thread</h3>
          <p className="text-xs text-muted-foreground">Sends the pull request's link, branch and title to the thread you pick (queued if it is busy).</p>
        </div>
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && shown[0] && !busy) void choose(shown[0]);
          }}
          placeholder="Search threads by title or project"
          aria-label="Search threads"
          className="block w-full rounded-[var(--prd-radius-control)] border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : threads === null ? (
          <Skeleton rows={3} />
        ) : shown.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">No threads match.</p>
        ) : (
          <ul className="max-h-[50vh] space-y-0.5 overflow-y-auto">
            {shown.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void choose(t)}
                  className="flex w-full items-center gap-3 rounded-[var(--prd-radius-control)] px-2.5 py-2 text-left outline-none transition-colors duration-[var(--prd-hover)] hover:bg-accent focus-visible:bg-accent disabled:opacity-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{t.title}</span>
                    {t.project ? <span className="block truncate text-xs text-muted-foreground">{t.project}</span> : null}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground"><Ago iso={new Date(t.updatedAt).toISOString()} /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** The PR's ⋯ menu: hand it to a thread, ask or explain it, fix what blocks it, copy it, close it. */
function PrMenu({ pr, onRefresh, onClose, onLink }: { pr: PrDetail; onRefresh: () => void; onClose: () => void; onLink: () => void }) {
  const { handOff } = useHandOff();
  const subjects = fixSubjects(pr);
  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`Copied ${what}`),
      () => toast.error(`Could not copy the ${what}`),
    );
  const items: MenuItem[] = [
    { label: "Link to thread", icon: <Glyph name="link" />, onSelect: onLink },
    { label: "Refresh", icon: <Icon name="RotateCcw" className="size-4" />, onSelect: onRefresh },
    {
      label: "Ask a question",
      detail: "Opens a thread that knows which pull request you mean.",
      icon: <Glyph name="ask" />,
      onSelect: () => void handOff(pr, prPrompts.ask(pr), "compose"),
    },
    {
      label: "Explain this PR",
      detail: "A walk through the diff and what to read closely.",
      icon: <Glyph name="explain" />,
      onSelect: () => void handOff(pr, prPrompts.explain(pr), "compose"),
    },
    {
      label: "Fix findings in a thread",
      detail:
        subjects.length > 0
          ? `${subjects.length} unresolved ${subjects.length === 1 ? "comment or failed job" : "comments and failed jobs"}, to the branch's thread or a new one.`
          : "Nothing unresolved or failing.",
      icon: <Glyph name="fix" />,
      disabled: subjects.length === 0,
      onSelect: () => void handOff(pr, findingsPrompt(pr, subjects), "fix"),
    },
    "separator",
    { label: "Open on GitHub", icon: <Glyph name="out" />, onSelect: () => window.open(pr.url, "_blank", "noopener") },
    { label: "Copy link", icon: <Icon name="Copy" className="size-4" />, onSelect: () => void copy(pr.url, "link") },
    { label: "Copy PR number", icon: <Glyph name="hash" />, onSelect: () => void copy(`#${pr.number}`, "PR number") },
    ...(pr.state === "OPEN"
      ? (["separator", { label: "Close pull request", icon: <Icon name="GitPullRequestClosed" className="size-4" />, danger: true, onSelect: onClose }] as MenuItem[])
      : []),
  ];
  return <Menu label="Pull request actions" items={items} />;
}

/** Draft to Ready for review and back, on your own open PRs only. */
function DraftButton({ prId, state, isDraft, onDone }: { prId: string; state: string; isDraft: boolean; onDone: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const { busy, error, act } = useAction();
  if (!prId || state !== "OPEN") return null;
  const run = () =>
    act(isDraft ? "Couldn't mark it ready" : "Couldn't convert it to a draft", async () => {
      await rpc.call("pr_set_state", { prId, action: isDraft ? "ready" : "draft" });
      toast.success(isDraft ? "Ready for review" : "Converted to draft");
      onDone();
    });
  return (
    <>
      {isDraft ? (
        <Button size="sm" disabled={busy} onClick={() => void run()}>
          <Icon name="Eye" className="size-3.5" />
          {busy ? "Marking…" : "Ready for review"}
        </Button>
      ) : (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run()}>
          <Icon name="GitPullRequestDraft" className="size-3.5" />
          {busy ? "Converting…" : "Convert to draft"}
        </Button>
      )}
      <ActionError text={error} className="order-last basis-full text-right" />
    </>
  );
}

/** Merge the base branch into this one, with a confirm step; shown only when GitHub would allow it. */
function UpdateBranchButton({ detail, onDone }: { detail: PrDetail; onDone: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const { busy, error, act, clear } = useAction();
  const [confirming, setConfirming] = useState(false);
  if (detail.state !== "OPEN" || !detail.canUpdateBranch || !detail.headOid) return null;
  const run = () =>
    act("Couldn't update the branch", async () => {
      await rpc.call("pr_update_branch", { prId: detail.id, headOid: detail.headOid });
      toast.success(`Merging ${detail.baseRefName} into the branch`);
      onDone();
      setConfirming(false);
    });
  return confirming ? (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          setConfirming(false);
          clear();
        }}
      >
        Cancel
      </Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
        {busy ? "Updating…" : `Merge ${detail.baseRefName} into this branch`}
      </Button>
      <ActionError text={error} className="order-last basis-full text-right" />
    </>
  ) : (
    <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
      Update branch
    </Button>
  );
}

/** Tidy up after a merge, with a confirm step; many repos do it by themselves, so this often has nothing to show. */
function DeleteBranchButton({ detail, onDone }: { detail: PrDetail; onDone: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const { busy, error, act, clear } = useAction();
  const [confirming, setConfirming] = useState(false);
  if (!detail.canDeleteBranch) return null;
  const run = () =>
    act("Couldn't delete the branch", async () => {
      await rpc.call("pr_delete_branch", { prId: detail.id });
      toast.success(`Deleted ${detail.headRefName}`);
      onDone();
      setConfirming(false);
    });
  return confirming ? (
    <>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          setConfirming(false);
          clear();
        }}
      >
        Cancel
      </Button>
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void run()}>
        {busy ? "Deleting…" : "Confirm delete branch"}
      </Button>
      <ActionError text={error} className="order-last basis-full text-right" />
    </>
  ) : (
    <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
      Delete branch
    </Button>
  );
}

const MERGE_LABEL = { MERGE: "Merge", SQUASH: "Squash and merge", REBASE: "Rebase and merge" } as const;

type MergeMethod = PrDetail["mergeMethod"];

/** How to merge this repo's PRs: your last choice here, else what GitHub would offer first. */
function useMergeMethod(detail: PrDetail) {
  const storageKey = `bb-github-pr-dashboard:merge-method:${detail.repo}`;
  const [method, setMethod] = useState<MergeMethod>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return detail.mergeMethods.find((m) => m === saved) ?? detail.mergeMethod;
    } catch {
      return detail.mergeMethod;
    }
  });
  const choose = (next: MergeMethod) => {
    setMethod(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // storage can be unavailable; the choice then lasts for this visit
    }
  };
  // The repo may have stopped allowing it since the page opened.
  return { method: detail.mergeMethods.length === 0 || detail.mergeMethods.includes(method) ? method : detail.mergeMethod, choose };
}

/** Only where the repo leaves a choice. */
function MethodPicker({ methods, value, onChange, disabled }: { methods: MergeMethod[]; value: MergeMethod; onChange: (m: MergeMethod) => void; disabled: boolean }) {
  if (methods.length < 2) return null;
  return (
    <select
      aria-label="Merge method"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as MergeMethod)}
      className="h-8 rounded-[var(--prd-radius-control)] border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
    >
      {methods.map((m) => (
        <option key={m} value={m}>
          {MERGE_LABEL[m]}
        </option>
      ))}
    </select>
  );
}

/** Shown while GitHub is set to merge the PR by itself. */
function AutoMergeStatus({ detail, onDone }: { detail: PrDetail; onDone: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const { busy, error, act } = useAction();
  if (detail.state !== "OPEN" || !detail.autoMerge) return null;
  const cancel = () =>
    act("Couldn't cancel auto-merge", async () => {
      await rpc.call("pr_auto_merge_cancel", { prId: detail.id });
      toast.success("GitHub will no longer merge it by itself");
      onDone();
    });
  return (
    <>
      <Pill tone="good">Merges when ready</Pill>
      {detail.canDisableAutoMerge ? (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void cancel()}>
          {busy ? "Cancelling…" : "Cancel auto-merge"}
        </Button>
      ) : null}
      <ActionError text={error} className="order-last basis-full text-right" />
    </>
  );
}

/** Merge once every required check is green (every check when none is required), with a confirm step; merges the head commit those checks ran on. */
function MergeButton({ detail, onDone }: { detail: PrDetail; onDone: (merged: boolean) => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const { busy, error, act, clear } = useAction();
  const [confirming, setConfirming] = useState(false);
  const { method, choose } = useMergeMethod(detail);
  // Not ready yet: offer to let GitHub merge it later instead.
  const later = !canMerge(detail);
  if (later && (detail.state !== "OPEN" || detail.autoMerge || !detail.canEnableAutoMerge || !detail.headOid)) return null;
  const label = MERGE_LABEL[method];
  const optional = detail.checks.filter((c) => c.status === "failing" || c.status === "pending").length;
  const run = () =>
    act(later ? "Couldn't turn on auto-merge" : "Couldn't merge", async () => {
      await rpc.call(later ? "pr_auto_merge" : "pr_merge", { prId: detail.id, headOid: detail.headOid, method });
      toast.success(later ? "GitHub will merge it when it's ready" : "Pull request merged");
      onDone(!later);
      setConfirming(false);
    });
  return confirming ? (
    <>
      {later ? (
        <span className="text-xs text-muted-foreground">Waits for required checks and reviews</span>
      ) : optional > 0 ? (
        <span className="text-xs text-warning-text">
          {optional} optional check{optional === 1 ? " has" : "s have"} not passed
        </span>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          setConfirming(false);
          clear();
        }}
      >
        Cancel
      </Button>
      <MethodPicker methods={detail.mergeMethods} value={method} onChange={choose} disabled={busy} />
      <Button size="sm" disabled={busy} onClick={() => void run()}>
        {later ? (busy ? "Turning on…" : `${label} when ready`) : busy ? "Merging…" : `Confirm ${label.toLowerCase()}`}
      </Button>
      <ActionError text={error} className="order-last basis-full text-right" />
    </>
  ) : (
    <Button size="sm" variant={later ? "outline" : "default"} onClick={() => setConfirming(true)}>
      <Icon name="GitMerge" className="size-3.5" />
      {later ? "Merge when ready" : label}
    </Button>
  );
}

/** A small pencil button; bb's icon set has no pencil, so it is drawn here. */
function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--prd-radius-control)] text-muted-foreground transition-colors duration-[var(--prd-hover)] hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
        <path d="m15 5 4 4" />
      </svg>
    </button>
  );
}

/** Edit one text in place; nothing is sent until Save. onSave throws to keep the editor open with the error. */
function InlineEdit({
  value,
  label,
  multiline,
  placeholder,
  onSave,
  onCancel,
}: {
  value: string;
  label: string;
  multiline?: boolean;
  placeholder?: string;
  onSave: (value: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = multiline ? draft : draft.trim();
  const canSave = next !== value && (multiline || next !== "") && !saving;
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setSaving(false);
    }
  };
  const field =
    "block w-full rounded-[var(--prd-radius-control)] border border-input bg-background px-3 py-2 outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";
  return (
    <form
      className="w-full space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void save();
        }
      }}
    >
      {multiline ? (
        <textarea
          aria-label={label}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={saving}
          autoFocus
          placeholder={placeholder}
          rows={Math.min(24, Math.max(6, draft.split("\n").length + 1))}
          className={cn(field, "resize-y font-mono text-xs leading-relaxed")}
        />
      ) : (
        <input aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={saving} autoFocus className={cn(field, "text-base font-semibold")} />
      )}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">
          {multiline ? "Markdown, ⌘↵ to save" : "↵ to save"}, Esc to cancel. Saves to GitHub as you.
        </span>
        <div className="ml-auto flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!canSave}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    </form>
  );
}

const REVIEWER: Record<string, { label: string; icon: string; tone: Tone }> = {
  REQUESTED: { label: "review requested", icon: "Clock", tone: "warn" },
  APPROVED: { label: "approved", icon: "CircleCheck", tone: "good" },
  CHANGES_REQUESTED: { label: "requested changes", icon: "CircleX", tone: "bad" },
  COMMENTED: { label: "commented", icon: "MessageSquare", tone: "neutral" },
  DISMISSED: { label: "review dismissed", icon: "Minus", tone: "neutral" },
};

function ReviewerChip({ reviewer }: { reviewer: Reviewer }) {
  const s = REVIEWER[reviewer.state] ?? REVIEWER.COMMENTED!;
  return (
    <span className="inline-flex items-center gap-1.5" title={`${reviewer.name}: ${s.label}`}>
      <Avatar login={reviewer.name} url={reviewer.avatarUrl} size={18} />
      <span className="font-medium text-foreground">{reviewer.team ? `@${reviewer.name}` : reviewer.name}</span>
      <Icon name={s.icon} className={cn("size-3.5", TONE_TEXT[s.tone])} aria-label={s.label} />
    </span>
  );
}

/** A branch name that copies itself on click. */
function BranchName({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? `Copied ${name}` : `Copy branch ${name}`}
      onClick={() =>
        navigator.clipboard.writeText(name).then(
          () => setCopied(true),
          () => toast.error("Could not copy the branch name"),
        )
      }
      className="group/branch inline-flex max-w-[16rem] items-center gap-1 rounded-[var(--prd-radius-control)] px-1 font-mono transition-colors duration-[var(--prd-hover)] hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="truncate">{name}</span>
      <span role="status" className="sr-only">
        {copied ? "Copied" : ""}
      </span>
      <Icon
        name={copied ? "Check" : "Copy"}
        className={cn(
          "size-3 shrink-0 transition-opacity",
          copied ? "text-success" : "opacity-0 group-hover/branch:opacity-100 group-focus-visible/branch:opacity-100",
        )}
        aria-hidden
      />
    </button>
  );
}

type DetailTab = "checks" | "files" | "commits" | "threads" | "conversation";

function firstTab(d: PrDetail): DetailTab {
  if (d.checks.some((c) => c.status === "failing" || c.status === "pending")) return "checks";
  if (d.threads.some((t) => !t.isResolved)) return "threads";
  return "conversation";
}

/** A thread n and p can land on: published, unresolved, and anchored to a line of the current diff. */
const inDiff = (t: Thread) => !!t.id && !t.isPending && !t.isResolved && !!t.line && !t.isOutdated;

const navItem = (current: boolean) =>
  cn(
    "relative flex w-full min-w-0 items-center gap-2 rounded-[var(--prd-radius-control)] px-2 py-1.5 text-left outline-none transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] focus-visible:ring-2 focus-visible:ring-ring",
    current ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
  );

/** Beside the diff in the Files tab: every file one click away, with its open comments and the keys. */
function FileList({
  files,
  threads,
  currentFile,
  onJump,
}: {
  files: PrFile[];
  threads: Thread[];
  currentFile: string | null;
  onJump: (path: string) => void;
}) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        {files.map((f) => {
          const slash = f.path.lastIndexOf("/");
          const open = threads.filter((t) => t.path === f.path && !t.isPending && !t.isResolved).length;
          return (
            <button
              key={f.path}
              title={f.path}
              onClick={() => onJump(f.path)}
              aria-current={currentFile === f.path ? "location" : undefined}
              className={navItem(currentFile === f.path)}
            >
              {/* The whole name on its own line; the folder under it loses its start, not its end. */}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 font-mono text-xs">
                <span className="break-all">{f.path.slice(slash + 1)}</span>
                {slash > 0 ? (
                  <span dir="rtl" className="truncate text-left text-[11px] text-muted-foreground">
                    <bdi dir="ltr">{f.path.slice(0, slash)}</bdi>
                  </span>
                ) : null}
              </span>
              {open > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground" aria-label={`${open} unresolved`}>
                  <Icon name="MessageSquare" className="size-3" aria-hidden />
                  {open}
                </span>
              ) : null}
              <span className="shrink-0 text-xs tabular-nums text-success">+{f.additions}</span>
            </button>
          );
        })}
      </div>
      <div className="space-y-2 px-2 text-xs text-muted-foreground">
        <p className="flex items-center gap-1.5">
          <Kbd>j</Kbd>
          <Kbd>k</Kbd>
          <span className="ml-1">next and previous file</span>
        </p>
        <p className="flex items-center gap-1.5">
          <Kbd>n</Kbd>
          <Kbd>p</Kbd>
          <span className="ml-1">next and previous comment</span>
        </p>
        <p className="flex items-center gap-1.5">
          <Kbd>?</Kbd>
          <span className="ml-1">all keys</span>
        </p>
      </div>
    </div>
  );
}

/** Where this PR sits in the list you came from, for Previous and Next. */
export interface ListPosition {
  index: number;
  total: number;
  prev: { repo: string; number: number } | null;
  next: { repo: string; number: number } | null;
}

export function PrDetailView({
  repo,
  number,
  summary,
  stackedAbove,
  position,
  onOpenPr,
  onStateChanged,
  onReviewed,
  onBack,
}: {
  repo: string;
  number: number;
  /** The row from the list, for its blockers; absent on a cold deep link. */
  summary: Pr | undefined;
  /** Loaded PRs whose base is this PR's branch. */
  stackedAbove: Pr[];
  /** Null when the PR is not in the list as last shown (a deep link, a folded repo). */
  position: ListPosition | null;
  onOpenPr: (repo: string, number: number) => void;
  /** After closing or reopening, so the lists move the PR to the right tab. */
  onStateChanged: () => void;
  /** After a comment, reply, resolve or review: the lists are out of date, but nothing moved tabs yet. */
  onReviewed: () => void;
  onBack: () => void;
}) {
  const key = `${repo}#${number}`;
  const rpc = useRpc<typeof rpcContract>();
  const navNow = useBbNavigate();
  // A ref, as useBbNavigate() changes with the route and load must not refetch on that.
  const nav = useRef(navNow);
  nav.current = navNow;
  const [detail, setDetail] = useState<PrDetail | null>(cachedDetails.get(key) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<DetailTab | null>(null);
  const [wantedCheck, setWantedCheck] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  // The Merge button turns into a tick for a moment.
  const [justMerged, setJustMerged] = useState(false);
  useEffect(() => {
    if (!justMerged) return;
    const timer = window.setTimeout(() => setJustMerged(false), 2_000);
    return () => clearTimeout(timer);
  }, [justMerged]);
  const [linking, setLinking] = useState(false);
  const [batch, setBatch] = useState<string[]>([]);
  const batchContext = useMemo(
    () => ({ keys: batch, toggle: (key: string) => setBatch((b) => (b.includes(key) ? b.filter((k) => k !== key) : [...b, key])) }),
    [batch],
  );
  const [jira, setJira] = useState(cachedJira);
  useEffect(() => {
    if (cachedJira) return;
    rpc.call("jira_link", {}).then(
      (r) => {
        cachedJira = r;
        setJira(r);
      },
      () => {},
    );
  }, [rpc]);
  // Previous and Next keep this view mounted: never carry an open editor to another PR.
  useEffect(() => {
    setEditing(false);
    setConfirmClose(false);
    setLinking(false);
    setBatch([]);
  }, [repo, number]);
  const latest = useRef(0);
  const load = useCallback(() => {
    // Reloads can overlap (a timed one and one after a comment): only the newest counts.
    const request = ++latest.current;
    setLoading(true);
    rpc
      .call("pr_detail", { repo, number })
      .then(
        (result) => {
          if (request !== latest.current) return;
          openedFromLink.delete(key);
          cachedDetails.set(key, result);
          setDetail(result);
          // Settled by the first fresh answer, not the copy from last time: later reloads must not move you or drop an open edit.
          setTab((t) => t ?? firstTab(result));
          setError(null);
        },
        (cause: unknown) => {
          if (request !== latest.current) return;
          // Opened from a link and nothing to show: open it on GitHub as bb would have, and go back to the link.
          if (openedFromLink.delete(key) && !cachedDetails.has(key)) {
            nav.current.openUrl(`https://github.com/${repo}/pull/${number}`);
            history.back();
            return;
          }
          setError(cause instanceof Error ? cause.message : String(cause));
        },
      )
      .finally(() => {
        if (request === latest.current) setLoading(false);
      });
  }, [rpc, repo, number, key]);
  useEffect(load, [load]);
  // While checks run, the page keeps itself current; it stops when the last one finishes.
  const running = detail?.state === "OPEN" && detail.checks.some((c) => c.status === "pending" || c.runLive);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, LIVE_MS);
    return () => window.clearInterval(timer);
  }, [running, load]);
  // GitHub starts jobs a moment after it says yes; once they show as running, the timer above takes over.
  const soon = useRef<number[]>([]);
  useEffect(() => () => soon.current.forEach(clearTimeout), []);
  const loadSoon = () => {
    soon.current.push(...[3_000, 12_000].map((ms) => window.setTimeout(load, ms)));
    onReviewed();
  };
  const reviewed = () => {
    load();
    onReviewed();
  };
  // Leaving before it loads: a late failure must not send you anywhere.
  useEffect(() => () => void openedFromLink.delete(key), [key]);

  const state = prState(detail ?? summary ?? { isDraft: false });
  // The stack line below the title already says "Stacked on #N", with a link.
  const blockers = (detail ? detailBlockersOf(detail) : (summary?.blockers ?? [])).filter((b) => !b.startsWith("Stacked on"));
  const activeTab = tab ?? (detail ? firstTab(detail) : "checks");
  useSeeAlerts(repo, number);
  const { files, filesOid, error: filesError, retry: retryFiles, setViewed } = usePrFiles(repo, number, detail?.headOid, activeTab === "files");
  const failing = detail?.checks.filter((c) => c.status === "failing").length ?? 0;
  const unresolved = detail?.threads.filter((t) => !t.isResolved && !t.isPending).length ?? 0;
  const drafts = detail?.threads.filter((t) => t.isPending).length ?? 0;
  const comments = detail?.timeline.filter((e) => e.url !== detail.url).length ?? 0;
  const newCommits = detail ? commitsSinceReview(detail) : 0;
  const isOpen = (detail || summary) && (state.label === "Open" || state.label === "Draft");
  const mergeable = !!detail && canMerge(detail);
  const approved = (detail ?? summary)?.reviewDecision === "APPROVED";
  const lead = mergeable ? undefined : leadBlocker(blockers);
  const headTone: Tone = !detail && !summary ? "neutral" : !isOpen ? state.tone : lead ? blockerTone(lead) : "good";
  const steps = !isOpen ? null : detail ? detailSteps(detail) : summary ? prSteps(summary) : null;
  // Every check, while the step's words name the ones that decide.
  const shares = (["passing", "failing", "pending"] as const).map((status) => ({
    n: detail?.checks.filter((c) => c.status === status).length ?? 0,
    tone: STATUS[status].tone,
  }));

  // ---- Jumps: a file from the file list, a comment from Show in diff, or the keys ----
  const page = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ id: string; at: number } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [currentFile, setCurrentFile] = useState<string | null>(null);
  const lastThread = useRef<string | null>(null);
  // While a jump is under way (path ""), or its file still sits where the jump left it, the file list
  // keeps the jump's file: a short PR cannot always scroll its target to the top.
  const pin = useRef<{ path: string; top: number } | null>(null);
  const arrive = useArrive<HTMLDivElement>(activeTab);
  // Opening a PR takes focus from the row that opened it (now gone), so j/k/n/p work straight away.
  useEffect(() => {
    if (document.activeElement === document.body) page.current?.focus({ preventScroll: true });
  }, [key]);
  const jump = useCallback((id: string, view: DetailTab) => {
    setTab(view);
    setTarget({ id, at: Date.now() });
  }, []);
  useEffect(() => {
    if (!target) return;
    const { id } = target;
    if (detail?.threads.some((t) => t.id === id)) lastThread.current = id;
    const timers: number[] = [];
    let cancelled = false;
    pin.current = { path: "", top: NaN };
    const widen = () => {
      if (cancelled) return;
      setFlash(id);
      timers.push(window.setTimeout(() => setFlash((f) => (f === id ? null : f)), motionMs("--prd-expand")));
    };
    // The target can need a render or two (a view switch, a file opening, the diff laying out).
    let tries = 0;
    const find = () => {
      const el = page.current?.querySelector<HTMLElement>(`[data-jump="${CSS.escape(id)}"]`);
      if (!el) {
        if (tries++ < 60) timers.push(window.setTimeout(find, 50));
        return;
      }
      settle(el, NaN, 0);
    };
    // bb's diff viewer lays files out a beat after they mount; scroll once the target stops moving.
    const settle = (el: HTMLElement, last: number, n: number) => {
      const top = el.getBoundingClientRect().top;
      if (Math.abs(top - last) < 1 || n >= 12) return go(el);
      timers.push(window.setTimeout(() => settle(el, top, n + 1), 50));
    };
    const go = (el: HTMLElement) => {
      const file = el.closest<HTMLElement>("article[data-file]");
      if (file?.dataset.file) setCurrentFile(file.dataset.file);
      const land = () => {
        pin.current = file?.dataset.file ? { path: file.dataset.file, top: file.getBoundingClientRect().top } : null;
        widen();
      };
      const r = el.getBoundingClientRect();
      const visible = r.top >= 0 && r.bottom <= window.innerHeight;
      const smooth = !reducedMotion();
      el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: el.dataset.file ? "start" : "center" });
      if (visible || !smooth) return land();
      // Widen once the scroll lands, so the eye arrives before the spine moves.
      const done = () => {
        document.removeEventListener("scrollend", done, true);
        land();
      };
      document.addEventListener("scrollend", done, true);
      timers.push(window.setTimeout(done, 700));
    };
    timers.push(window.setTimeout(find, 0));
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      if (pin.current && !pin.current.path) pin.current = null;
    };
  }, [target]); // once per jump, not on every detail refresh

  // Which file is on screen, for the file list: the last one whose top has passed a quarter of the way down.
  useEffect(() => {
    if (activeTab !== "files" || !files || !page.current) return;
    let frame = 0;
    const track = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const held = pin.current;
        if (held) {
          if (!held.path) return;
          const el = page.current?.querySelector(`article[data-file="${CSS.escape(held.path)}"]`);
          if (el && Math.abs(el.getBoundingClientRect().top - held.top) < 2) return;
          pin.current = null;
        }
        const line = window.innerHeight / 4;
        let current: string | null = null;
        for (const a of Array.from(page.current?.querySelectorAll<HTMLElement>("article[data-file]") ?? [])) {
          if (current === null || a.getBoundingClientRect().top <= line) current = a.dataset.file ?? null;
        }
        setCurrentFile(current);
      });
    };
    track();
    document.addEventListener("scroll", track, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", track, true);
      cancelAnimationFrame(frame);
    };
  }, [activeTab, files]);

  // j/k files, n/p unresolved comments. Only while focus is on this page (or nowhere), never in a text
  // field, the diff's own controls or a dialog, and never with a modifier or Esc.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !["j", "k", "n", "p", "[", "]"].includes(e.key)) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t && t !== document.body && !page.current?.contains(t)) return;
      if (t?.closest("input, textarea, select, [contenteditable], diffs-container, [role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return;
      if (e.key === "[" || e.key === "]") {
        const to = e.key === "[" ? position?.prev : position?.next;
        if (to) {
          e.preventDefault();
          onOpenPr(to.repo, to.number);
        }
        return;
      }
      if (!detail) return;
      // Stops at the first and last item rather than wrapping round.
      const step = <T,>(list: T[], at: number, forward: boolean) =>
        list.length ? list[at < 0 ? (forward ? 0 : list.length - 1) : Math.min(list.length - 1, Math.max(0, at + (forward ? 1 : -1)))]! : null;
      if (e.key === "j" || e.key === "k") {
        if (!files) {
          e.preventDefault();
          return setTab("files"); // the file list loads; the next press moves
        }
        if (!files.length) return;
        e.preventDefault();
        const next = step(files, files.findIndex((f) => f.path === currentFile), e.key === "j");
        if (next) jump(next.path, "files");
      } else {
        const order = new Map((files ?? []).map((f, i) => [f.path, i]));
        const list = detail.threads
          .filter(inDiff)
          .sort((a, b) => (order.get(a.path) ?? 1e9) - (order.get(b.path) ?? 1e9) || (a.line ?? 0) - (b.line ?? 0));
        if (!list.length) return;
        e.preventDefault();
        const next = step(list, list.findIndex((x) => x.id === lastThread.current), e.key === "n");
        if (next) jump(next.id, "files");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, files, currentFile, jump, position, onOpenPr]);

  const jiraLinker = useMemo<JiraLinker | null>(() => {
    if (!detail || !jira) return null;
    const target = { plugin: jira.plugin, siteUrl: jira.siteUrl ?? jiraSite(detail.body) };
    return { prefixes: jiraPrefixes(detail.title, detail.headRefName, detail.body), href: (k) => jiraHref(k, target), plugin: target.plugin };
  }, [detail, jira]);

  return (
    <JiraContext.Provider value={jiraLinker}>
    {linking && detail ? <LinkToThread pr={detail} onClose={() => setLinking(false)} /> : null}
    <KeyHelp
      page={page}
      keys={[
        [["j", "k"], "Next and previous file"],
        [["n", "p"], "Next and previous unresolved comment"],
        [["[", "]"], "Previous and next pull request"],
        [["⌘", "↵"], "Send the comment you are writing"],
      ]}
    />
    <div ref={page} tabIndex={-1} className="space-y-6 outline-none">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2">
            <Icon name="ArrowLeft" className="size-4" />
            All PRs
          </Button>
          {position ? (
            <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Previous PR in the list ( [ )"
                disabled={!position.prev}
                onClick={() => position.prev && onOpenPr(position.prev.repo, position.prev.number)}
              >
                <Icon name="ChevronUp" className="size-4" />
              </Button>
              <span className="tabular-nums">
                {position.index + 1} of {position.total}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Next PR in the list ( ] )"
                disabled={!position.next}
                onClick={() => position.next && onOpenPr(position.next.repo, position.next.number)}
              >
                <Icon name="ChevronDown" className="size-4" />
              </Button>
            </span>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
            {detail && detail.viewer === detail.author ? (
              <DraftButton
                prId={detail.id}
                state={detail.state}
                isDraft={detail.isDraft}
                onDone={() => {
                  load();
                  onStateChanged();
                }}
              />
            ) : null}
            {detail ? <UpdateBranchButton detail={detail} onDone={loadSoon} /> : null}
            {detail ? <DeleteBranchButton detail={detail} onDone={load} /> : null}
            {detail ? <AutoMergeStatus detail={detail} onDone={load} /> : null}
            {justMerged ? (
              <span className={cn("inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium", TONE_TEXT.merged)}>
                <Icon name="Check" className="size-3.5" aria-hidden />
                Merged
              </span>
            ) : detail ? (
              <MergeButton
                // A PR that turns ready mid-confirm starts over, so one click never means the other action.
                key={canMerge(detail) ? "now" : "later"}
                detail={detail}
                onDone={(merged) => {
                  setJustMerged(merged);
                  load();
                  onStateChanged();
                }}
              />
            ) : null}
            {detail ? (
              <StateButton
                prId={detail.id}
                state={detail.state}
                confirming={confirmClose}
                setConfirming={setConfirmClose}
                onDone={() => {
                  load();
                  onStateChanged();
                }}
              />
            ) : null}
            <Button variant="ghost" size="icon" aria-label={loading ? "Refreshing" : "Refresh"} disabled={loading} onClick={load}>
              <Icon name="RotateCcw" className={cn("size-4", loading && "motion-safe:animate-spin")} />
            </Button>
            <UrlLink
              href={`https://github.com/${repo}/pull/${number}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-[var(--prd-radius-control)] border border-border px-3 text-xs font-medium transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] hover:bg-accent"
            >
              <Icon name="Github" className="size-3.5" aria-hidden />
              <span className="hidden sm:inline">Open on GitHub</span>
              <span className="sm:hidden">GitHub</span>
            </UrlLink>
            {detail ? <PrMenu pr={detail} onRefresh={load} onClose={() => setConfirmClose(true)} onLink={() => setLinking(true)} /> : null}
          </div>
        </div>
        {/* The card: what this PR is, what stops it, and the way to a merge. Keyed, so the next PR's builds up again. */}
        <div key={key} className="group relative space-y-5 overflow-hidden rounded-[var(--prd-radius-panel)] border border-border p-5 @2xl:p-6">
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-0 m-0 bg-[radial-gradient(640px_circle_at_0%_0%,color-mix(in_oklab,currentColor_16%,transparent),transparent)] transition-colors duration-500 motion-reduce:transition-none",
              TONE_TEXT[headTone],
            )}
          />
          <div className="relative flex items-start gap-5">
            <span className="hidden animate-[prd-pop_480ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none @xl:block">
              <Orb icon={state.icon} label={state.label} tone={headTone} steps={steps} size={72} live={running} celebrate={justMerged} />
            </span>
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <Pill tone={state.tone} icon={state.icon}>
                  {state.label}
                </Pill>
                <span className="truncate tabular-nums">
                  {repo}#{number}
                </span>
              </div>
              {detail && editing ? (
                <InlineEdit
                  key={detail.id}
                  value={detail.title}
                  label="Title"
                  onCancel={() => setEditing(false)}
                  onSave={async (title) => {
                    await rpc.call("pr_edit", { prId: detail.id, title });
                    toast.success("Title updated");
                    setEditing(false);
                    load();
                    onStateChanged();
                  }}
                />
              ) : (
                <div className="flex items-start gap-1.5">
                  <h2 className="min-w-0 text-[length:var(--prd-text-title)] font-semibold leading-snug">
                    <JiraTitle title={detail?.title ?? summary?.title ?? key} />
                  </h2>
                  {detail?.canEdit ? <EditButton label="Edit title" onClick={() => setEditing(true)} /> : null}
                </div>
              )}
              {detail ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Avatar login={detail.author} url={detail.authorAvatarUrl} size={18} />
                    <span className="font-medium text-foreground">{detail.author}</span>
                  </span>
                  <span>
                    {state.label === "Merged" ? "merged" : state.label === "Closed" ? "wanted to merge" : "wants to merge"}
                  </span>
                  <BranchName name={detail.headRefName} />
                  <Icon name="ArrowRight" className="size-3" aria-hidden />
                  <BranchName name={detail.baseRefName} />
                  <span className="ml-1 inline-flex items-center gap-1.5">
                    <LineCount additions={detail.additions} deletions={detail.deletions} />
                    <LineBar additions={detail.additions} deletions={detail.deletions} />
                    <span>
                      in {detail.changedFiles} {detail.changedFiles === 1 ? "file" : "files"}
                    </span>
                  </span>
                </div>
              ) : null}
              {detail && (detail.reviewers.length > 0 || detail.labels.length > 0) ? (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
                  {detail.reviewers.length > 0 ? (
                    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span>Reviewers</span>
                      {detail.reviewers.map((r) => (
                        <ReviewerChip key={r.name} reviewer={r} />
                      ))}
                    </span>
                  ) : null}
                  {detail.labels.length > 0 ? (
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <span className="mr-0.5">Labels</span>
                      {detail.labels.map((l) => (
                        <span key={l.name} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-foreground">
                          <span className="size-2 shrink-0 rounded-full bg-muted-foreground" style={l.color ? { background: `#${l.color}` } : undefined} aria-hidden />
                          {l.name}
                        </span>
                      ))}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {detail && (detail.stackedOn || !detail.onDefaultBranch || stackedAbove.length > 0) ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                  <Icon name="Layers" className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  {detail.stackedOn ? (
                    <span className="min-w-0">
                      Stacked on{" "}
                      <button onClick={() => onOpenPr(repo, detail.stackedOn!.number)} className="font-medium hover:underline">
                        #{detail.stackedOn.number} {detail.stackedOn.title}
                      </button>
                    </span>
                  ) : !detail.onDefaultBranch ? (
                    <span>
                      Based on <code className="font-mono">{detail.baseRefName}</code>, not the default branch
                    </span>
                  ) : null}
                  {stackedAbove.map((p) => (
                    <button key={p.id} onClick={() => onOpenPr(p.repo, p.number)} className="text-muted-foreground hover:text-foreground hover:underline">
                      #{p.number} is stacked on this
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          {steps ? (
            <div className="relative flex flex-col gap-3 rounded-[calc(var(--prd-radius-panel)-4px)] p-3 @2xl:px-4 @5xl:flex-row @5xl:items-center @5xl:gap-6">
              <span className={cn("absolute inset-0 rounded-[inherit] bg-current opacity-10", TONE_TEXT[headTone])} aria-hidden />
              <div className="relative flex flex-wrap items-center gap-x-4 gap-y-1 pl-1">
                <span className={TONE_TEXT[headTone]}>
                  <span className={cn("text-lg font-semibold tracking-tight", INK)}>
                    {lead ?? (approved ? "Approved, ready to merge" : mergeable ? "Ready to merge" : "Nothing blocking")}
                  </span>
                </span>
                {/* The stops say the rest. */}
                {blockers.filter((b) => b !== lead && !saidByStops(b)).map((b) => (
                  <span key={b} className={cn("inline-flex items-center gap-1.5 text-sm", TONE_TEXT[blockerTone(b)])}>
                    <span className="size-1.5 rounded-full bg-current" aria-hidden />
                    <span className={INK}>{b}</span>
                  </span>
                ))}
              </div>
              <Route
                steps={steps}
                checks={detail ? shares : undefined}
                live={running}
                onStep={(step) => setTab(({ checks: "checks", review: "conversation", comments: "threads" } as const)[step])}
              />
            </div>
          ) : null}
        </div>
      </header>

      {error ? (
        <div role="alert" className="rounded-[var(--prd-radius-panel)] border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      ) : null}

      {detail === null ? (
        error ? null : <Skeleton rows={3} />
      ) : (
        <div className="space-y-6">
          <Segmented
            label="Pull request details"
            value={activeTab}
            onChange={(next) => {
              setWantedCheck(null);
              setTab(next);
            }}
            options={[
              { id: "conversation", label: "Overview", icon: "FileText", count: comments },
              { id: "checks", label: "Checks", icon: "CircleCheck", count: detail.checks.length, countTone: failing > 0 ? "bad" : "neutral" },
              { id: "files", label: "Files", icon: "FileDiff", count: detail.changedFiles, countTone: drafts > 0 ? "warn" : "neutral" },
              { id: "commits", label: "Commits", icon: "GitBranch", count: detail.commitCount, countTone: newCommits > 0 ? "warn" : "neutral" },
              { id: "threads", label: "Comments", icon: "MessageSquare", count: unresolved, countTone: unresolved > 0 ? "bad" : "neutral" },
            ]}
          />
          <div
            ref={arrive}
            className={cn("min-w-0", activeTab === "files" && files && files.length > 1 && "grid gap-8 @4xl:grid-cols-[18rem_minmax(0,1fr)]")}
          >
            {activeTab === "files" && files && files.length > 1 ? (
              <nav
                aria-label="Changed files"
                className="hidden @4xl:sticky @4xl:top-3 @4xl:block @4xl:max-h-[calc(100dvh-6rem)] @4xl:self-start @4xl:overflow-y-auto"
              >
                <FileList files={files} threads={detail.threads} currentFile={currentFile} onJump={(path) => jump(path, "files")} />
              </nav>
            ) : null}
            <PrContext.Provider value={detail}>
            <BatchContext.Provider value={batchContext}>
            <div className="min-w-0">
            {activeTab === "checks" ? <ChecksTab key={key} repo={repo} oid={detail.headOid} checks={detail.checks} leftOut={detail.checksLeftOut} live={running} wanted={wantedCheck} onRerun={loadSoon} /> : null}
            {activeTab === "files" ? (
              <FilesTab
                repo={repo}
                number={number}
                prId={detail.id}
                viewer={detail.viewer}
                author={detail.author}
                pendingReviewId={detail.pendingReviewId}
                threads={detail.threads}
                files={files}
                filesOid={filesOid}
                error={filesError}
                onRetry={retryFiles}
                onViewed={setViewed}
                target={target?.id ?? null}
                flash={flash}
                onChanged={reviewed}
              />
            ) : null}
            {activeTab === "commits" ? (
              <CommitsTab commits={detail.commits} total={detail.commitCount} prUrl={detail.url} myReviewOid={detail.myReviewOid} />
            ) : null}
            {activeTab === "threads" ? (
              <ThreadsTab
                threads={detail.threads}
                viewer={detail.viewer}
                author={detail.author}
                onPosted={reviewed}
                flash={flash}
                onShowInDiff={(id) => jump(id, "files")}
              />
            ) : null}
            {activeTab === "conversation" ? (
              <ConversationTab
                pr={detail}
                end={summary?.mergedAt ?? summary?.closedAt ?? null}
                onGo={(go) => ("tab" in go ? (setWantedCheck(go.check ?? null), setTab(go.tab)) : "thread" in go ? jump(go.thread, "threads") : onOpenPr(repo, go.pr))}
                onPosted={reviewed}
              />
            ) : null}
            <BatchBar pr={detail} keys={batch} onClear={() => setBatch([])} />
            </div>
            </BatchContext.Provider>
            </PrContext.Provider>
          </div>
        </div>
      )}
    </div>
    </JiraContext.Provider>
  );
}
