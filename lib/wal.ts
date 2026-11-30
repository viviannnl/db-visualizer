/**
 * Write-ahead logging and crash recovery, reduced to what a student needs to see.
 *
 * - Pages live in memory (fast, lost in a crash) and on disk (slow, survives).
 * - Every change is first described in a log record. The log is forced to disk at commit, which
 *   is cheap because it is one sequential write. Data pages are written back whenever convenient.
 * - The write-ahead rule: a page may not reach disk before the log records describing its
 *   changes have. That is what makes any state of the disk repairable.
 * - Recovery (ARIES, simplified): analysis finds who committed; redo repeats history, replaying
 *   every logged change the disk is missing; undo rolls back whoever never committed.
 */

export interface Rec {
  lsn: number;
  txn: string;
  kind: "update" | "commit" | "undo" | "abort";
  page?: string;
  before?: number;
  after?: number;
}

interface Copy { value: number; lsn: number }

export class Wal {
  memory = new Map<string, Copy & { dirty: boolean }>();
  disk = new Map<string, Copy>();
  log: Rec[] = [];
  /** every record with lsn <= this is on disk */
  flushedLsn = 0;
  alive = true;
  /** set if a data page ever reached disk ahead of its log record (must never happen) */
  violatedWalRule = false;

  constructor(initial: Record<string, number>) {
    for (const [id, value] of Object.entries(initial)) {
      this.disk.set(id, { value, lsn: 0 });
      this.memory.set(id, { value, lsn: 0, dirty: false });
    }
  }

  private append(r: Omit<Rec, "lsn">): Rec {
    const rec = { ...r, lsn: this.log.length + 1 };
    this.log.push(rec);
    return rec;
  }

  /** Describe the change in the log. The page itself is changed separately, by `apply`. */
  logUpdate(txn: string, page: string, after: number): Rec {
    return this.append({ txn, kind: "update", page, before: this.memory.get(page)!.value, after });
  }

  apply(rec: Rec, value = rec.after!): void {
    const p = this.memory.get(rec.page!)!;
    p.value = value; p.lsn = rec.lsn; p.dirty = true;
  }

  logCommit(txn: string): Rec {
    return this.append({ txn, kind: "commit" });
  }

  flushLog(upTo = this.log.length): void {
    this.flushedLsn = Math.max(this.flushedLsn, Math.min(upTo, this.log.length));
  }

  /** Write a page back to disk. The log is forced first if it has to be (the write-ahead rule). */
  flushPage(page: string): { forcedLog: boolean } {
    const p = this.memory.get(page)!;
    const forcedLog = p.lsn > this.flushedLsn;
    if (forcedLog) this.flushLog(p.lsn);
    if (p.lsn > this.flushedLsn) this.violatedWalRule = true;
    this.disk.set(page, { value: p.value, lsn: p.lsn });
    p.dirty = false;
    return { forcedLog };
  }

  /** Power fails: memory and any log records not yet on disk are gone. */
  crash(): void {
    this.alive = false;
    this.memory.clear();
    this.log = this.log.filter((r) => r.lsn <= this.flushedLsn);
  }

  /** Restart: bring the pages back up from disk, exactly as the crash left them. */
  restart(): void {
    this.alive = true;
    for (const [id, c] of this.disk) this.memory.set(id, { ...c, dirty: false });
  }

  /** Analysis: who committed (winners), who did not (losers). */
  analysis(): { winners: string[]; losers: string[] } {
    const all = [...new Set(this.log.map((r) => r.txn))];
    const ended = new Set(this.log.filter((r) => r.kind === "commit" || r.kind === "abort").map((r) => r.txn));
    return { winners: all.filter((t) => ended.has(t)), losers: all.filter((t) => !ended.has(t)) };
  }

  /** Redo one record if the page has not seen it yet. Returns whether it changed anything. */
  redo(rec: Rec): boolean {
    if (rec.kind !== "update" && rec.kind !== "undo") return false;
    const p = this.memory.get(rec.page!)!;
    if (p.lsn >= rec.lsn) return false;
    this.apply(rec);
    return true;
  }

  /** Undo one of a loser's updates: put the old value back, and log that we did. */
  undo(rec: Rec): Rec {
    const clr = this.append({ txn: rec.txn, kind: "undo", page: rec.page, before: this.memory.get(rec.page!)!.value, after: rec.before });
    this.apply(clr);
    return clr;
  }

  logAbort(txn: string): Rec {
    return this.append({ txn, kind: "abort" });
  }

  /** The whole recovery in one call (lessons step through the same three phases one record at a time). */
  recover(): void {
    this.restart();
    const { losers } = this.analysis();
    for (const r of [...this.log]) this.redo(r);
    const undone = new Set(this.log.filter((r) => r.kind === "undo").map((r) => `${r.txn}:${r.page}:${r.after}`));
    for (const r of [...this.log].reverse()) {
      if (r.kind === "update" && losers.includes(r.txn) && !undone.has(`${r.txn}:${r.page}:${r.before}`)) this.undo(r);
    }
    for (const t of losers) this.logAbort(t);
    this.flushLog();
    for (const id of this.memory.keys()) this.flushPage(id);
  }
}
