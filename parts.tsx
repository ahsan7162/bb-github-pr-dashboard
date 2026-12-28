// Presentational pieces shared by the list (app.tsx) and detail.tsx.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, PointerEvent, ReactNode, RefObject } from "react";
import type { PrStep } from "./prs";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

function ago(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** Calls back every minute, so times keep up while the page is open. */
const everyMinute = (tick: () => void) => {
  const timer = setInterval(tick, 60_000);
  return () => clearInterval(timer);
};

/** The current minute, for anything that must notice time passing. */
export const useMinute = () => useSyncExternalStore(everyMinute, () => Math.floor(Date.now() / 60_000));

/** "5m ago", kept current; hover shows the exact time. */
export function Ago({ iso }: { iso: string }) {
  const text = useSyncExternalStore(everyMinute, () => ago(iso));
  return (
    <time dateTime={iso} title={new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}>
      {text}
    </time>
  );
}

export type Tone = "bad" | "warn" | "good" | "merged" | "neutral";
/** Text colour per tone; soft fills are derived from the same theme tokens. */
export const TONE_TEXT: Record<Tone, string> = {
  bad: "text-destructive",
  warn: "text-warning-text",
  good: "text-success",
  merged: "text-[var(--prd-merged)]",
  neutral: "text-muted-foreground",
};
/** Words on a tint of their own colour, inside a TONE_TEXT parent: pulled toward the foreground, or they miss 4.5:1 in light. */
export const INK = "text-[color-mix(in_oklab,currentColor_65%,var(--foreground))]";
const TONE_FILL: Record<Tone, string> = {
  bad: "bg-destructive/10 text-destructive",
  warn: "bg-warning/15 text-warning-text",
  good: "bg-success/10 text-success",
  merged: "bg-[var(--prd-merged)]/10 text-[var(--prd-merged)]",
  neutral: "bg-muted text-muted-foreground",
};

const TONE_SPINE: Record<Tone, string> = {
  bad: "bg-destructive",
  warn: "bg-warning",
  good: "bg-success",
  merged: "bg-[var(--prd-merged)]",
  neutral: "bg-muted-foreground/40",
};

/**
 * The status spine on a PR or thread's left edge (MASTER.md). Drawn 5px wide at 3/5 scale so it
 * widens with a transform, never a width change: on hover of the nearest `group`, or while `wide`.
 * The parent needs `relative`.
 */
export function Spine({ tone, wide = false }: { tone: Tone; wide?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-y-3 left-0 w-[var(--prd-spine-wide)] origin-left rounded-full transition-transform group-hover:scale-x-100",
        wide
          ? "scale-x-100 duration-[var(--prd-expand)] ease-[var(--prd-spring)]"
          : "scale-x-[0.6] duration-[var(--prd-hover)] ease-[var(--prd-ease-out)]", // 0.6 = --prd-spine / --prd-spine-wide (3px of 5px)
        TONE_SPINE[tone],
      )}
    />
  );
}

/** A motion token in ms, read from tokens.css (0 under reduced motion). */
export function motionMs(token: "--prd-hover" | "--prd-arrive" | "--prd-expand"): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const n = parseFloat(v);
  return Number.isFinite(n) ? (v.endsWith("ms") ? n : n * 1000) : 0;
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Plays the "arrive" motion (fade and rise 4px) whenever `key` changes; `--prd-expand` for a file opening. */
export function useArrive<T extends HTMLElement>(key: unknown, token: "--prd-arrive" | "--prd-expand" = "--prd-arrive") {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const ms = motionMs(token);
    if (!ref.current || ms === 0) return;
    const ease = getComputedStyle(document.documentElement).getPropertyValue("--prd-spring").trim() || "ease-out";
    ref.current.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: ms, easing: ease });
  }, [key, token]);
  return ref;
}

/** Things that arrive one after another: the nth waits 40ms per place, and never more than 280ms. */
export const RISE = "animate-[prd-rise_380ms_cubic-bezier(0.22,1,0.36,1)_var(--stagger)_backwards] motion-reduce:animate-none";
export const stagger = (n: number) => ({ "--stagger": `${Math.min(n, 7) * 40}ms` }) as CSSProperties;

export const GLIDE = "glide";
/**
 * Elements marked `data-glide="<id>"` slide to a new place instead of jumping there. Call it on every
 * render of the list; `resizes` also covers a list whose items grow on their own. One inside another is
 * measured from that one, so no move is counted twice.
 */
export function useGlide<T extends HTMLElement>({ resizes = false } = {}) {
  const ref = useRef<T>(null);
  const places = useRef(new Map<string, number>());
  const glide = useCallback(() => {
    const root = ref.current;
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>("[data-glide]"));
    const top = (el: Element) => el.getBoundingClientRect().top;
    // How far a running glide has it from its place, so a second measure in the same move changes nothing.
    const off = (el: Element) => (el.getAnimations().some((a) => a.id === GLIDE) ? new DOMMatrixReadOnly(getComputedStyle(el).transform).m42 : 0);
    const now = new Map(items.map((el) => [el.dataset.glide!, top(el) - off(el) - top(el.parentElement!.closest("[data-glide]") ?? root)]));
    const before = places.current;
    places.current = now;
    if (reducedMotion()) return;
    for (const el of items) {
      const dy = (before.get(el.dataset.glide!) ?? NaN) - now.get(el.dataset.glide!)!;
      // Under 12px is a row's own entrance; over 900px would be a blur across the page.
      if (Math.abs(dy) >= 12 && Math.abs(dy) <= 900) {
        const from = dy + off(el);
        for (const a of el.getAnimations()) if (a.id === GLIDE) a.cancel();
        el.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], { id: GLIDE, duration: 340, easing: "cubic-bezier(0.3, 1.25, 0.5, 1)" });
      }
    }
  }, []);
  useLayoutEffect(glide);
  useEffect(() => {
    if (!resizes || !ref.current) return;
    const sizes = new ResizeObserver(glide);
    sizes.observe(ref.current);
    return () => sizes.disconnect();
  }, [resizes, glide]);
  return ref;
}

/** Light in the state's colour under the pointer. Put `onPointerMove={followPointer}` on the nearest `group`. */
export function Glow({ tone }: { tone: Tone }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-0 rounded-[inherit] bg-[radial-gradient(260px_circle_at_var(--x,20%)_var(--y,50%),color-mix(in_oklab,currentColor_14%,transparent),transparent)] opacity-0 transition-opacity duration-300 group-hover:opacity-100",
        TONE_TEXT[tone],
      )}
    />
  );
}
export function followPointer(e: PointerEvent<HTMLElement>) {
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty("--x", `${e.clientX - r.left}px`);
  e.currentTarget.style.setProperty("--y", `${e.clientY - r.top}px`);
}

/** Shares of one ring, clockwise from the top. A `live` share that waits pulses, so only for checks the page keeps current. */
function Ring({ parts }: { parts: { n: number; tone: Tone; live?: boolean }[] }) {
  const shown = parts.filter((p) => p.n > 0);
  const total = shown.reduce((n, p) => n + p.n, 0);
  const whole = shown.every((p) => p.tone === shown[0]?.tone);
  const pulse = (p?: { tone: Tone; live?: boolean }) => p?.live && p.tone === "warn" && "motion-safe:animate-pulse";
  let from = 0;
  return (
    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="absolute inset-0 size-full -rotate-90" aria-hidden>
      {whole ? (
        <circle cx="24" cy="24" r="22" className={cn(TONE_TEXT[shown[0]?.tone ?? "neutral"], pulse(shown[0]))} opacity={shown[0] && shown[0].tone !== "neutral" ? 0.9 : 0.3} />
      ) : (
        shown.map((p, i) => {
          const share = (p.n / total) * 100;
          const start = from;
          from += share;
          return (
            <circle
              key={i}
              cx="24"
              cy="24"
              r="22"
              pathLength="100"
              strokeDasharray={`${Math.max(share - 7, 0.5)} 100`}
              strokeDashoffset={-start - 3.5}
              opacity={p.tone === "neutral" ? 0.3 : undefined}
              className={cn(TONE_TEXT[p.tone], pulse(p))}
            />
          );
        })
      )}
    </svg>
  );
}

/**
 * A PR's face: its state's icon in a ring with a quarter for each stop on the way to a merge. All four
 * green close into a circle. Without steps (merged or closed) the ring is whole.
 */
export function Orb({ icon, label, tone, steps, size = 44, live, celebrate = false }: {
  icon: string;
  label: string;
  tone: Tone;
  steps?: PrStep[] | null;
  size?: number;
  live?: boolean;
  /** Just merged: sparks, once. */
  celebrate?: boolean;
}) {
  return (
    <span style={{ width: size, height: size }} className={cn("relative grid shrink-0 place-items-center", TONE_TEXT[tone])}>
      <span className="absolute inset-0 transition-transform duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:rotate-90 motion-reduce:transition-none">
        <Ring parts={steps?.map((s) => ({ n: 1, tone: s.tone, live: live && s.key === "checks" })) ?? [{ n: 1, tone }]} />
      </span>
      <span className="absolute inset-[13%] rounded-full bg-current opacity-10 transition-opacity duration-200 group-hover:opacity-20" aria-hidden />
      <Icon
        name={icon}
        style={{ width: size * 0.4, height: size * 0.4 }}
        className="relative transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:-rotate-12 group-hover:scale-110 motion-reduce:transition-none"
        aria-label={label}
      />
      {celebrate
        ? Array.from({ length: 12 }, (_, i) => (
            <span
              key={i}
              aria-hidden
              style={{ "--turn": `${i * 30}deg`, animationDelay: `${(i % 3) * 60}ms` } as CSSProperties}
              className={cn(
                "absolute size-1.5 rounded-full bg-current opacity-0 animate-[prd-spark_900ms_cubic-bezier(0.16,1,0.3,1)] motion-reduce:hidden",
                i % 3 === 1 && "text-success",
                i % 3 === 2 && "text-warning-text",
              )}
            />
          ))
        : null}
    </span>
  );
}

const STEP_LABEL: Record<PrStep["key"], string> = { checks: "Checks", review: "Review", comments: "Comments", merge: "Merge" };
const STEP_ICON: Record<PrStep["tone"], string> = { good: "Check", bad: "X", warn: "Clock", neutral: "Minus" };

const stepIcon = (step: PrStep) => (step.key === "merge" ? "GitMerge" : step.key === "comments" ? "MessageSquare" : STEP_ICON[step.tone]);

/** The colour of the line into a stop: green while nothing before it is in the way. */
function lineInto(steps: PrStep[], i: number) {
  const stop = steps.findIndex((s) => s.tone === "bad" || s.tone === "warn");
  const waiting = steps[i].key === "merge" && steps[i].tone === "neutral";
  return (stop === -1 || i <= stop) && !waiting ? "bg-success/60" : "bg-border";
}

/** The way to a merge, small, for a row. */
export function Track({ steps, className }: { steps: PrStep[]; className?: string }) {
  return (
    <span className={cn("grid grid-cols-4", className)}>
      {steps.map((step, i) => (
        <span key={step.key} className="relative flex min-w-0 flex-col items-center text-center">
          {i > 0 ? <span aria-hidden className={cn("absolute right-[calc(50%+17px)] top-[13px] h-0.5 w-[calc(100%-34px)] rounded-full", lineInto(steps, i))} /> : null}
          <span className={cn("relative grid size-7 place-items-center", TONE_TEXT[step.tone])}>
            <Ring parts={[{ n: 1, tone: step.tone }]} />
            <Icon name={stepIcon(step)} className="relative size-3.5" aria-hidden />
          </span>
          <span className="mt-1 text-[11px] leading-4 text-muted-foreground">{STEP_LABEL[step.key]}</span>
          <span className={cn("max-w-full truncate text-xs font-medium leading-4", step.tone === "neutral" ? "text-foreground/70" : TONE_TEXT[step.tone])}>{step.text}</span>
        </span>
      ))}
    </span>
  );
}

/** The way to a merge, large, for a PR's page: every stop but the last opens its tab. */
export function Route({ steps, checks, live, onStep }: {
  steps: PrStep[];
  /** Every check's outcome, for the first stop's ring; without it that ring is whole. */
  checks?: { n: number; tone: Tone }[];
  live?: boolean;
  onStep: (key: Exclude<PrStep["key"], "merge">) => void;
}) {
  return (
    <ol className="grid min-w-0 flex-1 grid-cols-2 gap-y-2 @2xl:flex">
      {steps.map((step, i) => {
        const { key } = step;
        const Tag = key === "merge" ? "span" : "button";
        return (
          <li key={key} style={stagger(i + 1)} className={cn("flex min-w-0 items-center", i > 0 && "@2xl:flex-1", RISE)}>
            {i > 0 ? (
              <span
                aria-hidden
                style={{ animationDelay: `${220 + i * 110}ms` }}
                className={cn("mx-1 hidden h-0.5 min-w-3 flex-1 origin-left rounded-full animate-[prd-fill_420ms_ease-out_backwards] motion-reduce:animate-none @2xl:block", lineInto(steps, i))}
              />
            ) : null}
            <Tag
              {...(key === "merge" ? null : { type: "button" as const, onClick: () => onStep(key) })}
              className={cn(
                "group/stop flex min-w-0 items-center gap-2.5 rounded-full py-1 pl-1 pr-3 text-left outline-none",
                key !== "merge" && "transition-colors duration-[var(--prd-hover)] hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring",
              )}
            >
              <span
                className={cn(
                  "relative grid size-11 shrink-0 place-items-center transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] motion-reduce:transition-none",
                  key !== "merge" && "group-hover/stop:-rotate-6 group-hover/stop:scale-110",
                  TONE_TEXT[step.tone],
                )}
              >
                <Ring parts={key === "checks" ? (checks ?? [{ n: 1, tone: step.tone }]).map((p) => ({ ...p, live })) : [{ n: 1, tone: step.tone }]} />
                <Icon name={stepIcon(step)} className="relative size-5" aria-hidden />
              </span>
              <span className={cn("min-w-0", TONE_TEXT[step.tone])}>
                <span className="block text-xs text-muted-foreground">{STEP_LABEL[key]}</span>
                <span className={cn("block truncate text-sm font-medium", INK)}>{step.text}</span>
              </span>
            </Tag>
          </li>
        );
      })}
    </ol>
  );
}

/** Lines added and removed as shares of one bar. */
export function LineBar({ additions, deletions }: { additions: number; deletions: number }) {
  if (additions + deletions === 0) return null;
  return (
    <span className="flex h-1.5 w-24 origin-left gap-0.5 animate-[prd-fill_600ms_cubic-bezier(0.22,1,0.36,1)_300ms_backwards] motion-reduce:animate-none" aria-hidden>
      {additions > 0 ? <span style={{ flexGrow: additions }} className="min-w-1.5 rounded-full bg-success" /> : null}
      {deletions > 0 ? <span style={{ flexGrow: deletions }} className="min-w-1.5 rounded-full bg-destructive" /> : null}
    </span>
  );
}

/** A key hint, e.g. j or /. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-grid min-w-5 place-items-center rounded-[var(--prd-radius-control)] border border-border px-1 text-xs text-muted-foreground">
      {children}
    </kbd>
  );
}

/** `?` lists the page's shortcuts. Like the other keys, it stays quiet while you type or use another control. */
export function KeyHelp({ page, keys }: { page: RefObject<HTMLElement | null>; keys: [string[], string][] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t && t !== document.body && !page.current?.contains(t)) return;
      if (t?.closest("input, textarea, select, [contenteditable], diffs-container, [role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return;
      e.preventDefault();
      dialog.current?.showModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page]);
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-label="Keyboard shortcuts"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      onKeyDown={(e) => {
        e.stopPropagation(); // bb has its own use for Escape
        if (e.key === "?") close();
      }}
      className="m-auto w-full max-w-sm rounded-[var(--prd-radius-panel)] border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/50"
    >
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Keyboard shortcuts</h3>
          <button
            type="button"
            onClick={close}
            className="rounded-[var(--prd-radius-control)] px-2 py-1 text-xs text-muted-foreground transition-colors duration-[var(--prd-hover)] hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Close
          </button>
        </div>
        <dl className="space-y-2 text-sm">
          {[...keys, [["?"], "Show or hide this list"] as [string[], string]].map(([names, what]) => (
            <div key={what} className="flex items-center justify-between gap-4">
              <dt className="text-muted-foreground">{what}</dt>
              <dd className="flex shrink-0 gap-1">
                {names.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </dialog>
  );
}

export function Pill({ tone, icon, children }: { tone: Tone; icon?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium",
        TONE_FILL[tone],
      )}
    >
      {icon ? <Icon name={icon} className="size-3" aria-hidden /> : null}
      <span className={INK}>{children}</span>
    </span>
  );
}

/** GitHub's PR state glyphs and colours, from a list row or a detail. */
export function prState(pr: {
  isDraft: boolean;
  state?: string;
  mergedAt?: string | null;
  closedAt?: string | null;
}): { icon: string; tone: Tone; label: string } {
  if (pr.mergedAt || pr.state === "MERGED") return { icon: "GitMerge", tone: "merged", label: "Merged" };
  if (pr.closedAt || pr.state === "CLOSED") return { icon: "GitPullRequestClosed", tone: "bad", label: "Closed" };
  if (pr.isDraft) return { icon: "GitPullRequestDraft", tone: "neutral", label: "Draft" };
  return { icon: "GitPullRequest", tone: "good", label: "Open" };
}

export function Avatar({ login, url, size = 24 }: { login: string; url: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  // The name is always printed beside it, so the image itself is decorative.
  return url && !failed ? (
    <img
      src={url}
      alt=""
      style={style}
      className="shrink-0 rounded-full bg-muted object-cover"
      onError={() => setFailed(true)}
    />
  ) : (
    <span
      aria-hidden
      style={style}
      className="grid shrink-0 place-items-center rounded-full bg-muted text-[10px] font-semibold uppercase text-muted-foreground"
    >
      {login.slice(0, 2)}
    </span>
  );
}

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  icon?: string;
  /** Colours the icon, for an option that is itself a PR state. */
  tone?: Tone;
  count?: number;
  /** Colours the count, e.g. red for failing checks. */
  countTone?: Tone;
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (value: T) => void;
  options: SegmentOption<T>[];
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; width: number } | null>(null);
  // Measured again when any tab changes size, since a count that loads moves the ones after it.
  useLayoutEffect(() => {
    const measure = () => {
      const on = box.current?.querySelector<HTMLElement>("[aria-selected=true]");
      if (on) setAt((p) => (p?.left === on.offsetLeft && p.width === on.offsetWidth ? p : { left: on.offsetLeft, width: on.offsetWidth }));
    };
    measure();
    const sizes = new ResizeObserver(measure);
    box.current?.querySelectorAll("[role=tab]").forEach((tab) => sizes.observe(tab));
    return () => sizes.disconnect();
  }, [value, options.length]);
  return (
    <div ref={box} role="tablist" aria-label={label} className="relative inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[calc(var(--prd-radius-control)+4px)] bg-muted p-1">
      {at ? (
        <span
          aria-hidden
          style={{ width: at.width, transform: `translateX(${at.left}px)` }}
          className="absolute inset-y-1 left-0 rounded-[var(--prd-radius-control)] bg-background shadow-sm transition-[transform,width] duration-300 ease-[cubic-bezier(0.3,1.25,0.5,1)] motion-reduce:transition-none"
        />
      ) : null}
      {options.map((o) => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn(
            "group/tab relative inline-flex shrink-0 items-center gap-1.5 rounded-[var(--prd-radius-control)] px-3 py-1.5 text-sm font-medium outline-none transition-colors duration-[var(--prd-hover)] ease-[var(--prd-ease-out)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            value === o.id ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {/* Icons give way on compact screens so every option stays visible. */}
          {o.icon ? (
            <Icon
              name={o.icon}
              className={cn("hidden size-3.5 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover/tab:-rotate-12 group-hover/tab:scale-115 motion-reduce:transition-none sm:block", o.tone && TONE_TEXT[o.tone])}
              aria-hidden
            />
          ) : null}
          {o.label}
          {o.count !== undefined ? (
            <span
              className={cn(
                "rounded-full px-1.5 text-xs tabular-nums",
                o.countTone && o.countTone !== "neutral" ? TONE_FILL[o.countTone] : "bg-foreground/5",
              )}
            >
              {o.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function EmptyState({ icon, children }: { icon?: string; children: ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-4 rounded-[var(--prd-radius-panel)] border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground"
    >
      {icon ? (
        <span className="relative grid size-14 place-items-center animate-[prd-pop_480ms_cubic-bezier(0.22,1,0.36,1)] motion-reduce:animate-none" aria-hidden>
          <span className="absolute inset-0 rounded-full border-2 border-dashed border-current opacity-30" />
          <Icon name={icon} className="size-6" />
        </span>
      ) : null}
      {children}
    </div>
  );
}

export const SHIMMER =
  "bg-muted bg-[linear-gradient(100deg,transparent_30%,color-mix(in_oklab,var(--foreground)_12%,transparent)_50%,transparent_70%)] bg-[length:200%_100%] animate-[prd-shimmer_1.6s_linear_infinite] motion-reduce:animate-none";

/** Lines of text on their way. */
export function LinesLoading({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div aria-busy role="status" aria-label={label} className="space-y-3 py-1.5">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn("h-3 rounded-full", SHIMMER)} style={{ width: `${70 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

/** Skeleton rows while the first load is in flight. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy className="space-y-3" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} style={stagger(i)} className={cn("flex items-center gap-4 rounded-[var(--prd-radius-panel)] border border-border p-4", RISE)}>
          <div className="size-11 shrink-0 rounded-full border-[3px] border-muted" />
          <div className="flex-1 space-y-2.5">
            <div className={cn("h-3.5 w-1/2 rounded-full", SHIMMER)} />
            <div className={cn("h-3 w-1/3 rounded-full", SHIMMER)} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** "+120 −30": lines added and removed, GitHub's colours. */
export function LineCount({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="inline-flex gap-1.5 font-mono tabular-nums" aria-label={`${additions} lines added, ${deletions} removed`}>
      <span className="text-success">+{additions}</span>
      <span className="text-destructive">−{deletions}</span>
    </span>
  );
}
