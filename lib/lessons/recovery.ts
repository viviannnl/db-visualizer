import { Wal, type Rec } from "../wal";
import type { Frame, Lesson, LogRecView, Readout, RecoveryPhase, RecoveryView, Tone } from "../types";

type TxnMark = RecoveryView["txns"][number];

/** Records frames of a running (or recovering) database. */
class Recorder {
  frames: Frame[] = [];
  phase: RecoveryPhase = "running";
  cursor: number | null = null;
  txns: TxnMark[] = [];
  /** tones for individual records and pages, cleared after each frame */
  recTone: Record<number, Tone> = {};
  memTone: Record<string, Tone> = {};
  diskTone: Record<string, Tone> = {};

  constructor(readonly wal: Wal, private sql: string, private readouts: (r: Recorder) => Readout[]) {}

  static text(r: Rec): string {
    if (r.kind === "commit") return "COMMIT";
    if (r.kind === "abort") return "ROLLED BACK";
    return `${r.page}: ${r.before} → ${r.after}`;
  }

  txn(id: string, state: TxnMark["state"], tone: Tone) {
    const t = this.txns.find((x) => x.id === id);
    if (t) { t.state = state; t.tone = tone; } else this.txns.push({ id, state, tone });
  }

  frame(op: string, tone: Tone, note: string, status: string, line?: number, statusTone: Tone = tone) {
    const w = this.wal;
    const log: LogRecView[] = w.log.map((r) => ({
      lsn: r.lsn, txn: r.txn, kind: r.kind, text: Recorder.text(r), durable: r.lsn <= w.flushedLsn,
      tone: this.recTone[r.lsn] ?? (r.kind === "commit" ? "done" : r.kind === "undo" || r.kind === "abort" ? "change" : "idle"),
    }));
    const view: RecoveryView = {
      kind: "recovery", alive: w.alive, cursor: this.cursor, phase: this.phase, log, txns: structuredClone(this.txns),
      memory: [...w.memory].map(([id, p]) => ({ id, value: p.value, lsn: p.lsn, dirty: p.dirty, tone: this.memTone[id] ?? "idle" })),
      disk: [...w.disk].map(([id, p]) => ({ id, value: p.value, lsn: p.lsn, tone: this.diskTone[id] ?? "idle" })),
      probe: { label: this.sql, tone: "idle" },
    };
    this.frames.push({ view, op, tone, note, status: { text: status, tone: statusTone }, readouts: this.readouts(this), line });
    this.recTone = {}; this.memTone = {}; this.diskTone = {};
  }
}

const dirty = (w: Wal) => [...w.memory.values()].filter((p) => p.dirty).length;

/** T1 moves $30 from A to B and commits. Shared by all three lessons so they tell one story. */
function transfer(r: Recorder, narrate: boolean) {
  const w = r.wal;
  r.txn("T1", "active", "live");
  const a = w.logUpdate("T1", "A", 70);
  if (narrate) {
    r.recTone[a.lsn] = "live";
    r.frame("LOG FIRST", "live", "T1 moves $30 from A to B. Before touching A, the database writes down what it is about to do: a log record saying A goes from 100 to 70. For now that record is only in memory.", "LOG RECORD 1 WRITTEN (IN MEMORY)", 0);
  }
  w.apply(a);
  if (narrate) {
    r.memTone.A = "change"; r.recTone[a.lsn] = "idle";
    r.frame("CHANGE PAGE", "change", "Now it changes A, in memory only. The page is marked dirty: it differs from the copy on disk, which still says $100.", "A = 70 IN MEMORY · DISK STILL 100", 1);
  }
  const b = w.logUpdate("T1", "B", 230);
  w.apply(b);
  if (narrate) {
    r.recTone[b.lsn] = "live"; r.memTone.B = "change";
    r.frame("LOG, THEN CHANGE", "change", "The same two steps for B: a log record first (200 to 230), then the page in memory. Nothing has been written to disk yet.", "B = 230 IN MEMORY · 2 DIRTY PAGES", 1);
  }
  const c = w.logCommit("T1");
  if (narrate) {
    r.recTone[c.lsn] = "live";
    r.frame("COMMIT RECORD", "live", "T1 asks to commit. A commit record joins the log. The user has not been told \"done\" yet, because nothing is safe yet.", "COMMIT REQUESTED", 2);
  }
  w.flushLog(); r.txn("T1", "committed", "done");
  if (narrate) {
    for (const x of w.log) r.recTone[x.lsn] = "done";
    r.frame("FLUSH THE LOG", "done", "The log is forced to disk: one small sequential write. Only now does T1 get its \"committed\". Notice the data pages on disk are still old. That is allowed, because the log on disk says how to rebuild them.", "T1 DURABLE · LOG ON DISK, PAGES NOT", 3);
  }
}

// ---------------------------------------------------------------- 1. write-ahead log

function buildWal(): Frame[] {
  const wal = new Wal({ A: 100, B: 200 });
  const r = new Recorder(wal, "T1: move $30 from A to B", (x) => [
    { label: "log records on disk", value: x.wal.flushedLsn, big: true, tone: x.wal.flushedLsn ? "done" : "live" },
    { label: "log records", value: x.wal.log.length },
    { label: "dirty pages", value: dirty(x.wal), tone: dirty(x.wal) ? "change" : "idle" },
    { label: "committed", value: x.txns.filter((t) => t.state === "committed").length, tone: "done" },
  ]);
  r.frame("READY", "idle",
    "A database keeps pages in memory because disk is slow. But memory is erased if the power fails. So how can it promise that a committed change is never lost? It keeps a diary: the log.",
    "A = $100 · B = $200 · LOG EMPTY", undefined, "idle");
  transfer(r, true);
  wal.flushPage("A"); r.diskTone.A = "done";
  r.frame("WRITE PAGE LATER", "done", "Some time later, when it is convenient, the database writes page A back to disk. There was no rush: the commit never depended on it.", "A WRITTEN TO DISK · 1 DIRTY PAGE LEFT", 4);
  wal.flushPage("B"); r.diskTone.B = "done";
  r.frame("ALL CLEAN", "done", "And B. The rule that made this safe has a name, write-ahead logging: the log record always reaches disk before the page it describes.", "MEMORY AND DISK AGREE", 4);
  return r.frames;
}

// ---------------------------------------------------------------- 2. crash

/** T1 committed; T2 half done, with one of its pages already on disk; then the power fails. */
function runUntilCrash(r: Recorder, narrate: boolean) {
  const w = r.wal;
  transfer(r, false);
  if (narrate) r.frame("READY", "idle",
    "T1 moved $30 from A to B and committed. Its log records are on disk, but its pages are not: both are still dirty in memory. Now a second transaction starts.",
    "T1 COMMITTED · 2 DIRTY PAGES", undefined, "idle");
  r.txn("T2", "active", "live");
  const u = w.logUpdate("T2", "B", 180);
  w.apply(u);
  if (narrate) {
    r.recTone[u.lsn] = "live"; r.memTone.B = "change";
    r.frame("T2 WORKS", "change", "T2 starts withdrawing $50 from B: a log record (230 to 180), then the page in memory. T2 has not committed.", "T2 WRITES B = 180 · NOT COMMITTED", 0);
  }
  const { forcedLog } = w.flushPage("B");
  if (narrate) {
    r.diskTone.B = "change"; r.recTone[u.lsn] = "live";
    r.frame("PAGE STOLEN", "change", `Memory is full, so the database writes page B to disk to make room${forcedLog ? ", forcing T2's log record out first, as the rule demands" : ""}. Disk now holds a change from a transaction that has not committed. That sounds dangerous. It is fine, as long as the log knows about it.`, "B = 180 ON DISK · T2 STILL RUNNING", 1);
  }
  const v = w.logUpdate("T2", "A", 120);
  w.apply(v);
  if (narrate) {
    r.recTone[v.lsn] = "live"; r.memTone.A = "change";
    r.frame("T2 WORKS", "change", "T2 carries on and changes A in memory (70 to 120). That last log record is still only in memory.", "T2 WRITES A = 120 · LOG RECORD 5 NOT ON DISK", 0);
  }
  w.crash(); r.phase = "crashed"; r.txn("T2", "active", "change");
  if (narrate) {
    r.diskTone.A = "change"; r.diskTone.B = "change";
    r.frame("CRASH", "change", "The power fails. Memory is gone, and so is the one log record that had not reached disk. Look at what is left on disk: A says $100, missing T1's committed transfer. B says $180, containing T2's unfinished withdrawal. The disk is wrong in both directions.", "POWER LOST · DISK: A = 100, B = 180", 2);
    r.frame("WHAT SURVIVED", "live", "But the log survived, up to record 4. It says exactly what T1 did, that T1 committed, and what T2 did before it died. That is enough to put everything right, which is the next lesson.", "LOG ON DISK: 4 RECORDS", 3, "live");
  }
}

function buildCrash(): Frame[] {
  const wal = new Wal({ A: 100, B: 200 });
  const r = new Recorder(wal, "T1 committed  ·  T2: withdraw $50 from B, then …", (x) => [
    { label: "log records on disk", value: x.wal.flushedLsn, big: true, tone: x.wal.alive ? "live" : "done" },
    { label: "pages in memory", value: x.wal.memory.size, tone: x.wal.alive ? "idle" : "change" },
    { label: "A on disk", value: `$${x.wal.disk.get("A")!.value}` },
    { label: "B on disk", value: `$${x.wal.disk.get("B")!.value}` },
  ]);
  runUntilCrash(r, true);
  return r.frames;
}

// ---------------------------------------------------------------- 3. redo and undo

function buildRecovery(): Frame[] {
  const wal = new Wal({ A: 100, B: 200 });
  let redone = 0, skipped = 0, undone = 0;
  const r = new Recorder(wal, "restart after the crash", (x) => [
    { label: "phase", value: x.phase === "crashed" ? "DOWN" : x.phase === "recovered" ? "DONE" : x.phase.toUpperCase(), big: true, tone: x.phase === "recovered" ? "done" : x.phase === "undo" || x.phase === "crashed" ? "change" : "live" },
    { label: "redone", value: redone },
    { label: "already on disk", value: skipped },
    { label: "undone", value: undone, tone: undone ? "change" : "idle" },
  ]);
  runUntilCrash(r, false);
  r.frame("READY", "change",
    "The machine is back on. Disk holds A = $100 and B = $180, both wrong, and a log of 4 records. The right answer is A = $70, B = $230: all of T1, none of T2. Recovery gets there in three passes over the log.",
    "DISK: A = 100, B = 180 · SHOULD BE 70, 230", undefined, "change");

  wal.restart(); r.phase = "analysis";
  r.frame("RESTART", "live", "First the pages are read back into memory exactly as the crash left them.", "PAGES LOADED · STARTING ANALYSIS", 0);
  for (const rec of wal.log) {
    r.cursor = rec.lsn; r.recTone[rec.lsn] = "live";
    if (rec.kind === "commit") {
      r.txn(rec.txn, "winner", "done");
      r.frame("ANALYSIS", "done", `Record ${rec.lsn} is ${rec.txn}'s commit. ${rec.txn} finished: it is a winner, and everything it did must survive.`, `${rec.txn} COMMITTED → WINNER`, 0);
    } else if (!r.txns.some((t) => t.id === rec.txn && t.state !== "active" && t.state !== "committed") && rec.txn === "T2") {
      r.txn(rec.txn, "loser", "change");
      r.frame("ANALYSIS", "change", `Record ${rec.lsn} belongs to ${rec.txn}, and the log ends without a commit for it. ${rec.txn} is a loser: whatever it did must be taken back.`, `${rec.txn} NEVER COMMITTED → LOSER`, 0);
    }
  }

  r.phase = "redo";
  for (const rec of [...wal.log]) {
    if (rec.kind !== "update") continue;
    r.cursor = rec.lsn; r.recTone[rec.lsn] = "live";
    const page = wal.memory.get(rec.page!)!;
    const seenLsn = page.lsn;
    if (wal.redo(rec)) {
      redone++; r.memTone[rec.page!] = "live";
      r.frame("REDO", "live", `Record ${rec.lsn}: ${rec.page} goes ${rec.before} to ${rec.after}. The page last saw record ${seenLsn}, so this change never reached disk. Do it again.`, `REDO ${rec.lsn} · ${rec.page} = ${rec.after}`, 1);
    } else {
      skipped++; r.memTone[rec.page!] = "dim";
      r.frame("SKIP", "idle", `Record ${rec.lsn}: ${rec.page} goes ${rec.before} to ${rec.after}. The page is stamped with record ${seenLsn}, so it already has this change. Nothing to do. Note that redo replays T2's work as well: it repeats history exactly, winners and losers alike.`, `RECORD ${rec.lsn} ALREADY ON THE PAGE`, 2, "idle");
    }
  }

  r.phase = "undo";
  for (const rec of [...wal.log].reverse()) {
    if (rec.kind !== "update" || rec.txn !== "T2") continue;
    r.cursor = rec.lsn; r.recTone[rec.lsn] = "change";
    const clr = wal.undo(rec); undone++;
    r.memTone[rec.page!] = "change"; r.recTone[clr.lsn] = "change";
    r.frame("UNDO", "change", `Now backwards through the loser's records. Record ${rec.lsn} changed ${rec.page} from ${rec.before} to ${rec.after}; put ${rec.before} back. The undo is logged too, so a crash during recovery could itself be recovered.`, `UNDO ${rec.lsn} · ${rec.page} = ${rec.before}`, 3);
  }
  wal.logAbort("T2"); r.txn("T2", "rolled back", "change"); r.cursor = null;
  wal.flushLog();
  for (const id of wal.memory.keys()) { wal.flushPage(id); r.diskTone[id] = "done"; r.memTone[id] = "done"; }
  r.phase = "recovered";
  r.frame("RECOVERED", "done", "Finished. A = $70 and B = $230: T1's transfer is there in full, T2's withdrawal is gone without a trace. The database opens for business, and no committed work was lost.", "A = $70 · B = $230 · CONSISTENT", 4);
  return r.frames;
}

// ---------------------------------------------------------------- lessons

export const recoveryLessons: Lesson[] = [
  {
    slug: "write-ahead-log", module: "recovery", title: "The log comes first",
    question: "How can a database promise your change is saved before it has written the data?",
    subject: "write-ahead log · memory above, disk below",
    pseudocode: ["append a log record", "change the page in memory", "commit: append COMMIT", "force log to disk → durable", "write pages later"],
    build: buildWal,
  },
  {
    slug: "crash", module: "recovery", title: "Crash",
    question: "What is left on disk when the power fails halfway through?",
    subject: "a crash mid-transaction",
    pseudocode: ["log, then change the page", "memory full → write page early", "power fails: memory gone", "the log on disk survives"],
    build: buildCrash,
  },
  {
    slug: "redo-undo", module: "recovery", title: "Redo and undo",
    question: "How does the database repair itself from the log after a crash?",
    subject: "ARIES recovery · analysis, redo, undo",
    pseudocode: ["analysis: who committed?", "redo: replay missing records", "  page has it → skip", "undo: reverse the losers", "open for business"],
    build: buildRecovery,
  },
];
