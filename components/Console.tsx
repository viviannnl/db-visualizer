"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { lessons, locate, modules } from "@/lib/course";
import { TreeStage } from "./TreeStage";
import { TxnStage } from "./TxnStage";
import { RecoveryStage } from "./RecoveryStage";
import { JoinStage } from "./JoinStage";
import { ScanStage } from "./ScanStage";
import { ReplStage } from "./ReplStage";

/** The first-visit sequence plays once per tab; after that a lesson change only changes channel. */
let entered = false;

const SPEEDS = [{ label: "0.5×", ms: 1800 }, { label: "1×", ms: 1100 }, { label: "2×", ms: 600 }];
const DONE_KEY = "dbviz.done";

// completed lessons, kept in this browser; tolerant of blocked or corrupt storage
const listeners = new Set<() => void>();
const readDone = () => { try { return window.localStorage.getItem(DONE_KEY) ?? "[]"; } catch { return "[]"; } };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
function markDone(slug: string) {
  try {
    const cur: string[] = JSON.parse(readDone());
    if (cur.includes(slug)) return;
    window.localStorage.setItem(DONE_KEY, JSON.stringify([...cur, slug]));
    listeners.forEach((fn) => fn());
  } catch { /* progress is a nicety; the lesson still works without it */ }
}
function useDone(): string[] {
  const raw = useSyncExternalStore(subscribe, readDone, () => "[]");
  return useMemo(() => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; } }, [raw]);
}

const at = (ms: number) => ({ ["--d" as string]: `${ms}ms` }) as React.CSSProperties;

export function Console({ slug }: { slug: string }) {
  const loc = locate(slug)!;
  const { lesson, module: mod } = loc;
  const frames = useMemo(() => lesson.build(), [lesson]);
  const last = frames.length - 1;
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [intro] = useState(() => !entered);
  useEffect(() => { entered = true; }, []);
  const done = useDone();

  const frame = frames[step];
  const atEnd = step === last;

  useEffect(() => {
    if (!playing) return;
    if (atEnd) { setPlaying(false); return; }
    const id = setTimeout(() => setStep((s) => Math.min(s + 1, last)), SPEEDS[speed].ms);
    return () => clearTimeout(id);
  }, [playing, step, speed, atEnd, last]);

  useEffect(() => { if (atEnd) markDone(slug); }, [atEnd, slug]);

  const stateRef = useRef({ atEnd, last });
  stateRef.current = { atEnd, last };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el?.tagName === "TEXTAREA" || el?.tagName === "SELECT" || (el?.tagName === "INPUT" && (el as HTMLInputElement).type !== "range");
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") {
        e.preventDefault();
        if (stateRef.current.atEnd) { setStep(0); setPlaying(true); } else setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") { e.preventDefault(); setPlaying(false); setStep((s) => Math.min(s + 1, stateRef.current.last)); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); setPlaying(false); setStep((s) => Math.max(s - 1, 0)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const channel = `CH ${loc.channel} · ${lesson.title}`;
  const pct = last ? (step / last) * 100 : 0;
  const pad = String(last).length;
  const enter = intro ? "enter" : "";

  return (
    <div className="console">
      <header className={`topbar ${intro ? "enter enter-down" : ""}`}>
        <Link href="/" className="brand" aria-label="Database Visualizer, first lesson">
          <span className="mark" aria-hidden="true"><i /></span>
          <span className="serif brand-name">Database Visualizer</span>
          <span className="label model">DB-1</span>
        </Link>
        <span className="spacer" />
        <div className="progress" data-testid="progress">
          <span className="label">watched <b className="mono">{lessons.filter((l) => done.includes(l.slug)).length} / {lessons.length}</b></span>
          <div className="meter" aria-hidden="true">{lessons.map((l) => <span key={l.slug} data-on={done.includes(l.slug)} />)}</div>
        </div>
        <span className="vents" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <span key={i} />)}</span>
        <span className="label status-led"><span className={`led led-on ${playing ? "led-pulse" : ""}`} data-tone={playing ? "live" : "done"} />{playing ? "running" : "ready"}</span>
      </header>

      {/* The selector deck: modules are the big keys, lessons the small ones. Like choosing a band, then a channel. */}
      <nav className={`deck ${enter}`} style={at(60)} aria-label="Course">
        <div className="deck-group">
          <span className="label">module</span>
          <div className="tray module-tray" role="group" aria-label="Module">
            {modules.map((m) => {
              const ready = m.lessons.length > 0;
              const current = m.id === mod.id;
              const body = (<><span className="mono mod-no">{m.no}</span><span className="mod-name">{m.name}</span></>);
              return ready ? (
                <Link key={m.id} href={`/lessons/${m.lessons[0].slug}`} className="key mod-key" aria-pressed={current} aria-current={current ? "true" : undefined}>
                  <span className="led" data-tone={current ? "live" : "off"} aria-hidden="true" />{body}
                </Link>
              ) : (
                <span key={m.id} className="key mod-key" aria-disabled="true" title={`${m.name}: ${m.planned.join(", ")}`}>
                  <span className="led" data-tone="off" aria-hidden="true" />{body}<span className="label soon">soon</span>
                </span>
              );
            })}
          </div>
        </div>
        <div className="deck-group">
          <span className="label">lesson</span>
          <div className="tray lesson-tray" role="group" aria-label={`${mod.name} lessons`}>
            {mod.lessons.map((l, i) => (
              <Link key={l.slug} href={`/lessons/${l.slug}`} className="key lesson-key" aria-pressed={l.slug === slug} aria-current={l.slug === slug ? "page" : undefined} data-testid="lesson-key">
                <span className="mono">{i + 1}</span><span>{l.title}</span>
                {done.includes(l.slug) && <span className="sr-only">(completed)</span>}
              </Link>
            ))}
          </div>
        </div>
      </nav>

      <div className={`asks ${enter}`} style={at(140)}>
        <span className="plate"><span className="label">ch</span>{loc.channel}</span>
        <h1 className="serif question">{lesson.question}</h1>
      </div>

      <main className="stage-wrap">
        <div className={`bezel stage-bezel ${intro ? "enter-module" : ""}`} style={at(220)}>
          <div className="glass glass-grid stage-glass" data-testid="glass">
            {intro ? (
              <div className="crt-boot mono" style={at(380)} aria-hidden="true">
                <span className="boot-text phosphor-text">DB-1 · warming up</span>
                <span className="crt-boot-bar"><span style={at(460)} /></span>
              </div>
            ) : (
              <div className="crt-channel mono" aria-hidden="true"><span className="boot-text phosphor-text">ch {loc.channel} · {lesson.title}</span></div>
            )}
            <div className="crt-on picture" style={at(intro ? 820 : 120)}>
              {frame.view.kind === "tree" ? <TreeStage view={frame.view} frame={frame} subject={lesson.subject} channel={channel} />
                : frame.view.kind === "txn" ? <TxnStage view={frame.view} frame={frame} subject={lesson.subject} channel={channel} />
                : frame.view.kind === "recovery" ? <RecoveryStage view={frame.view} frame={frame} subject={lesson.subject} channel={channel} />
                : frame.view.kind === "join" ? <JoinStage view={frame.view} frame={frame} subject={lesson.subject} channel={channel} />
                : frame.view.kind === "scan" ? <ScanStage view={frame.view} frame={frame} subject={lesson.subject} channel={channel} />
                : <ReplStage view={frame.view} frame={frame} subject={lesson.subject} channel={channel} />}
            </div>
            {atEnd && <div className="crt-sweep" aria-hidden="true" />}
          </div>
        </div>
      </main>

      {/* Under the glass: what just happened, in words — the part a student reads — then the controls. */}
      <section className={`desk ${enter}`} style={at(320)}>
        <div className="module narrator" aria-live="polite" data-testid="narrator">
          <div className="faceplate">
            <div className="narrator-head">
              <span className="plate op" data-tone={frame.tone}><span className="led" data-tone={frame.tone} aria-hidden="true" />{frame.op}</span>
              <span className="label">step <b className="mono">{String(step).padStart(pad, "0")}</b> of {last}</span>
            </div>
            <p className="note">{frame.note}</p>
          </div>
        </div>

        {/* The transport is its own instrument: a module like the narrator, same height, keys centred. */}
        <div className="module transport" data-testid="transport">
          <div className="faceplate">
            <div className="transport-head">
              <span className="label">transport</span>
              <div className="tray speed-tray" role="group" aria-label="Speed">
                {SPEEDS.map((s, i) => <button key={s.label} className="key key-sm mono" aria-pressed={speed === i} onClick={() => setSpeed(i)}>{s.label}</button>)}
              </div>
            </div>
            <div className="scrub-row">
              <div className="scrub">
                <input type="range" min={0} max={last} value={step} onChange={(e) => { setPlaying(false); setStep(Number(e.target.value)); }} className="scrubber-input" aria-label="Step" />
                <div className="groove" aria-hidden="true"><b style={{ width: `${pct}%` }} /></div>
                <div className="ticks" aria-hidden="true">{frames.map((_, i) => <span key={i} data-on={i <= step} />)}</div>
                <div className="scrubber-thumb knob" style={{ left: `calc(${pct}% - 9px)` }} aria-hidden="true"><span className="grip" /></div>
              </div>
              <span className="glass glass-sm mono counter-glass" aria-hidden="true"><b className="phosphor-text">{String(step).padStart(pad, "0")}</b><i>/{last}</i></span>
            </div>
            <div className="keys">
              <div className="tray transport-tray">
                <button className="key" onClick={() => { setPlaying(false); setStep((s) => Math.max(s - 1, 0)); }} disabled={step === 0} aria-label="Step back (left arrow)">◂ Back</button>
                {atEnd ? (
                  <button className={`key play ${loc.next ? "" : "key-signal"}`} onClick={() => { setStep(0); setPlaying(true); }} aria-label="Replay">↺ Replay</button>
                ) : (
                  <button className="key key-signal play" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause (space)" : "Play (space)"}>{playing ? "❚❚ Pause" : "▶ Play"}</button>
                )}
                <button className="key" onClick={() => { setPlaying(false); setStep((s) => Math.min(s + 1, last)); }} disabled={atEnd} aria-label="Step forward (right arrow)">Next ▸</button>
              </div>
              {loc.next && (
                <Link href={`/lessons/${loc.next.slug}`} className={`key next-lesson ${atEnd ? "key-signal" : ""}`} data-testid="next-lesson">
                  <span className="label">next lesson</span>→
                </Link>
              )}
            </div>
          </div>
        </div>

        <div className="listing">
          <div className="label">in pseudocode</div>
          <div className="glass glass-sm mono code">
            {lesson.pseudocode.map((line, i) => (
              <div key={i} className="code-line" aria-current={frame.line === i ? "true" : undefined}>
                <span className="code-mark" aria-hidden="true">{frame.line === i ? "▸" : ""}</span><span className="code-text">{line}</span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
