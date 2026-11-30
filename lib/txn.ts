/**
 * The two mechanisms a database uses to let many transactions run at once.
 *
 * - LockTable: strict two-phase locking. A transaction takes locks as it goes and releases them
 *   all at commit or abort. Shared (S) locks are compatible with each other; exclusive (X) with
 *   nothing. A request that cannot be granted queues, in order.
 * - VersionStore: multi-version concurrency control. A write adds a new version instead of
 *   overwriting; each transaction reads from the snapshot taken when it began, so readers never
 *   wait for writers.
 */

export type Mode = "S" | "X";

interface LockEntry {
  holders: { txn: string; mode: Mode }[];
  waiters: { txn: string; mode: Mode }[];
}

export class LockTable {
  private rows = new Map<string, LockEntry>();

  private entry(row: string): LockEntry {
    let e = this.rows.get(row);
    if (!e) this.rows.set(row, (e = { holders: [], waiters: [] }));
    return e;
  }

  private static compatible(e: LockEntry, txn: string, mode: Mode): boolean {
    const others = e.holders.filter((h) => h.txn !== txn);
    return others.length === 0 || (mode === "S" && others.every((h) => h.mode === "S"));
  }

  /** Ask for a lock. Granted at once if compatible and nobody is queued ahead; otherwise the request waits. */
  acquire(txn: string, row: string, mode: Mode): "granted" | "waiting" {
    const e = this.entry(row);
    const mine = e.holders.find((h) => h.txn === txn);
    if (mine && (mine.mode === "X" || mode === "S")) return "granted";
    if (LockTable.compatible(e, txn, mode) && e.waiters.length === 0) {
      if (mine) mine.mode = mode; else e.holders.push({ txn, mode });
      return "granted";
    }
    if (!e.waiters.some((w) => w.txn === txn)) e.waiters.push({ txn, mode });
    return "waiting";
  }

  /** Release everything a transaction holds or waits for. Returns the requests that are granted as a result. */
  releaseAll(txn: string): { txn: string; row: string; mode: Mode }[] {
    const granted: { txn: string; row: string; mode: Mode }[] = [];
    for (const [row, e] of this.rows) {
      e.holders = e.holders.filter((h) => h.txn !== txn);
      e.waiters = e.waiters.filter((w) => w.txn !== txn);
      while (e.waiters.length && LockTable.compatible(e, e.waiters[0].txn, e.waiters[0].mode)) {
        const w = e.waiters.shift()!;
        e.holders.push(w);
        granted.push({ ...w, row });
      }
    }
    return granted;
  }

  view(row: string): LockEntry {
    const e = this.entry(row);
    return { holders: e.holders.map((h) => ({ ...h })), waiters: e.waiters.map((w) => ({ ...w })) };
  }

  holds(txn: string): string[] {
    return [...this.rows].filter(([, e]) => e.holders.some((h) => h.txn === txn)).map(([row]) => row);
  }

  /** Who waits for whom: an edge from each waiter to every holder of the lock it wants. */
  waitsFor(): { from: string; to: string }[] {
    const out: { from: string; to: string }[] = [];
    for (const e of this.rows.values())
      for (const w of e.waiters)
        for (const h of e.holders) if (h.txn !== w.txn) out.push({ from: w.txn, to: h.txn });
    return out;
  }

  /** A deadlock is a loop in the waits-for graph. Returns the transactions on one, or null. */
  cycle(): string[] | null {
    const edges = this.waitsFor();
    const next = (t: string) => edges.filter((e) => e.from === t).map((e) => e.to);
    const visit = (t: string, path: string[]): string[] | null => {
      if (path.includes(t)) return path.slice(path.indexOf(t));
      for (const n of next(t)) {
        const hit = visit(n, [...path, t]);
        if (hit) return hit;
      }
      return null;
    };
    for (const t of new Set(edges.map((e) => e.from))) {
      const hit = visit(t, []);
      if (hit) return hit;
    }
    return null;
  }
}

// ---------------------------------------------------------------- MVCC

export interface Version {
  value: number;
  by: string;
  /** commit time of the writer; null while it is still running */
  begin: number | null;
  /** commit time of whoever replaced it; null while it is the latest */
  end: number | null;
}

export class VersionStore {
  private clock = 0;
  private start = new Map<string, number>();
  private chains = new Map<string, Version[]>();

  constructor(initial: Record<string, number>) {
    for (const [row, value] of Object.entries(initial)) this.chains.set(row, [{ value, by: "T0", begin: 0, end: null }]);
  }

  begin(txn: string): number {
    const ts = ++this.clock;
    this.start.set(txn, ts);
    return ts;
  }

  /** Can `txn` see this version? It must have been committed before txn began, and not replaced before then. */
  visible(txn: string, v: Version): boolean {
    const ts = this.start.get(txn);
    if (ts === undefined) return false;
    if (v.by === txn && v.begin === null) return true; // its own uncommitted write
    return v.begin !== null && v.begin <= ts && (v.end === null || v.end > ts);
  }

  read(txn: string, row: string): number {
    const chain = this.chains.get(row)!;
    return [...chain].reverse().find((v) => this.visible(txn, v))!.value;
  }

  write(txn: string, row: string, value: number): void {
    this.chains.get(row)!.push({ value, by: txn, begin: null, end: null });
  }

  commit(txn: string): number {
    const ts = ++this.clock;
    for (const chain of this.chains.values()) {
      chain.forEach((v, i) => {
        if (v.by !== txn || v.begin !== null) return;
        v.begin = ts;
        for (let k = i - 1; k >= 0; k--) if (chain[k].end === null && chain[k].begin !== null) { chain[k].end = ts; break; }
      });
    }
    this.start.delete(txn);
    return ts;
  }

  /** Remove versions no running transaction can still see. Returns how many were removed. */
  vacuum(row: string): number {
    const chain = this.chains.get(row)!;
    const oldest = Math.min(...this.start.values(), Infinity);
    const keep = chain.filter((v) => v.end === null || v.end > oldest);
    this.chains.set(row, keep);
    return chain.length - keep.length;
  }

  versions(row: string): Version[] {
    return this.chains.get(row)!.map((v) => ({ ...v }));
  }

  running(): string[] {
    return [...this.start.keys()];
  }
}
