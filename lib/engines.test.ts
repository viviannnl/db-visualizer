import { describe, expect, it } from "vitest";
import { LockTable, VersionStore } from "./txn";
import { Wal } from "./wal";
import { lessons } from "./course";
import type { RecoveryView, TxnView } from "./types";

const frames = (slug: string) => lessons.find((l) => l.slug === slug)!.build();
const txn = (slug: string) => frames(slug).map((f) => f.view as TxnView);
const rec = (slug: string) => frames(slug).map((f) => f.view as RecoveryView);

describe("lock table", () => {
  it("shared locks coexist, exclusive locks do not", () => {
    const l = new LockTable();
    expect(l.acquire("T1", "A", "S")).toBe("granted");
    expect(l.acquire("T2", "A", "S")).toBe("granted");
    expect(l.acquire("T3", "A", "X")).toBe("waiting");
    expect(l.view("A").holders.map((h) => h.txn)).toEqual(["T1", "T2"]);
  });
  it("asking again for a lock you hold is free", () => {
    const l = new LockTable();
    l.acquire("T1", "A", "X");
    expect(l.acquire("T1", "A", "X")).toBe("granted");
    expect(l.acquire("T1", "A", "S")).toBe("granted");
    expect(l.view("A").holders).toHaveLength(1);
  });
  it("release hands the lock to the queue in order, and a reader may not jump a waiting writer", () => {
    const l = new LockTable();
    l.acquire("T1", "A", "S");
    expect(l.acquire("T2", "A", "X")).toBe("waiting");
    expect(l.acquire("T3", "A", "S")).toBe("waiting"); // would starve T2 otherwise
    expect(l.releaseAll("T1").map((g) => g.txn)).toEqual(["T2"]);
    expect(l.releaseAll("T2").map((g) => g.txn)).toEqual(["T3"]);
  });
  it("finds a loop in the waits-for graph, and only a loop", () => {
    const l = new LockTable();
    l.acquire("T1", "A", "X"); l.acquire("T2", "B", "X");
    l.acquire("T1", "B", "X");
    expect(l.cycle()).toBeNull(); // one waiter is not a deadlock
    l.acquire("T2", "A", "X");
    expect(l.cycle()!.sort()).toEqual(["T1", "T2"]);
    l.releaseAll("T2");
    expect(l.cycle()).toBeNull();
    expect(l.holds("T1").sort()).toEqual(["A", "B"]);
  });
});

describe("version store", () => {
  it("a snapshot never changes, whatever commits afterwards", () => {
    const s = new VersionStore({ A: 100 });
    s.begin("R");
    expect(s.read("R", "A")).toBe(100);
    s.begin("W"); s.write("W", "A", 150);
    expect(s.read("R", "A")).toBe(100); // uncommitted
    expect(s.read("W", "A")).toBe(150); // its own write
    s.commit("W");
    expect(s.read("R", "A")).toBe(100); // committed, but after R began
    s.begin("N");
    expect(s.read("N", "A")).toBe(150);
  });
  it("vacuum removes only versions nobody can still see", () => {
    const s = new VersionStore({ A: 1 });
    s.begin("R");
    s.begin("W"); s.write("W", "A", 2); s.commit("W");
    expect(s.vacuum("A")).toBe(0); // R still needs the old one
    s.commit("R");
    expect(s.vacuum("A")).toBe(1);
    expect(s.versions("A").map((v) => v.value)).toEqual([2]);
  });
});

describe("write-ahead log", () => {
  const scenario = () => {
    const w = new Wal({ A: 100, B: 200 });
    for (const [p, v] of [["A", 70], ["B", 230]] as const) w.apply(w.logUpdate("T1", p, v));
    w.logCommit("T1"); w.flushLog();
    return w;
  };
  it("a commit is durable once the log is flushed, with no data page written", () => {
    const w = scenario();
    expect([w.disk.get("A")!.value, w.disk.get("B")!.value]).toEqual([100, 200]);
    w.crash(); w.recover();
    expect([w.disk.get("A")!.value, w.disk.get("B")!.value]).toEqual([70, 230]);
  });
  it("flushing a page forces its log record out first", () => {
    const w = new Wal({ A: 1 });
    w.apply(w.logUpdate("T1", "A", 2));
    expect(w.flushedLsn).toBe(0);
    expect(w.flushPage("A").forcedLog).toBe(true);
    expect(w.flushedLsn).toBe(1);
    expect(w.violatedWalRule).toBe(false);
  });
  it("an uncommitted change that reached disk is undone; an unlogged one is simply gone", () => {
    const w = scenario();
    w.apply(w.logUpdate("T2", "B", 180)); w.flushPage("B"); // stolen page
    w.apply(w.logUpdate("T2", "A", 120));                    // never leaves memory
    w.crash();
    expect(w.log).toHaveLength(4);
    expect([w.disk.get("A")!.value, w.disk.get("B")!.value]).toEqual([100, 180]);
    expect(w.analysis()).toEqual({ winners: ["T1"], losers: ["T2"] });
    w.recover();
    expect([w.disk.get("A")!.value, w.disk.get("B")!.value]).toEqual([70, 230]);
    expect(w.violatedWalRule).toBe(false);
  });
  it("recovery can be repeated: crashing again right after it changes nothing", () => {
    const w = scenario();
    w.apply(w.logUpdate("T2", "B", 180)); w.flushPage("B");
    w.crash(); w.recover();
    const once = [w.disk.get("A")!.value, w.disk.get("B")!.value];
    w.crash(); w.recover();
    expect([w.disk.get("A")!.value, w.disk.get("B")!.value]).toEqual(once);
  });
  it.each([0, 1, 2, 3, 4, 5, 6])("crash after %i steps: disk ends with all of every committed transfer and nothing else", (cut) => {
    const w = new Wal({ A: 100, B: 200 });
    const steps = [
      () => w.apply(w.logUpdate("T1", "A", 70)), () => w.apply(w.logUpdate("T1", "B", 230)),
      () => { w.logCommit("T1"); w.flushLog(); }, () => w.flushPage("A"),
      () => w.apply(w.logUpdate("T2", "B", 180)), () => w.flushPage("B"),
    ];
    steps.slice(0, cut).forEach((s) => s());
    w.crash(); w.recover();
    const t1 = cut >= 3;
    expect([w.disk.get("A")!.value, w.disk.get("B")!.value]).toEqual(t1 ? [70, 230] : [100, 200]);
    expect(w.disk.get("A")!.value + w.disk.get("B")!.value).toBe(300); // money is never created or lost
  });
});

describe("transaction lessons", () => {
  it("lost update really loses the deposit", () => {
    const v = txn("lost-update").at(-1)!;
    expect(v.rows[0].value).toBe(70);
    expect(v.lanes.every((l) => l.state === "committed")).toBe(true);
  });
  it("locking gets it right, by making T2 wait exactly while T1 holds the lock", () => {
    const vs = txn("two-phase-locking");
    expect(vs.at(-1)!.rows[0].value).toBe(120);
    const waiting = vs.filter((v) => v.lanes[1].state === "waiting");
    expect(waiting.length).toBeGreaterThan(0);
    for (const v of waiting) expect(v.rows[0].lock!.holders.map((h) => h.txn)).toEqual(["T1"]);
    for (const v of vs) expect(v.rows[0].lock!.holders.length).toBeLessThanOrEqual(1); // never two writers
    expect(vs.at(-1)!.rows[0].lock!.holders).toEqual([]);
  });
  it("deadlock: a cycle appears once, one victim is rolled back, and money is conserved", () => {
    const vs = txn("deadlock");
    // the loop is on the glass from the moment it forms until the victim's locks are released
    const loop = vs.map((v) => v.cycle);
    expect(loop.filter(Boolean).length).toBeGreaterThanOrEqual(1);
    expect(loop.slice(loop.lastIndexOf(true) + 1).every((c) => !c)).toBe(true);
    expect(loop.indexOf(true)).toBe(vs.findIndex((v) => v.lanes.every((l) => l.state === "waiting")));
    const last = vs.at(-1)!;
    expect(last.lanes.map((l) => l.state)).toEqual(["committed", "aborted"]);
    expect(last.rows.map((r) => r.value)).toEqual([90, 210]);
    expect(last.rows[0].value + last.rows[1].value).toBe(300);
    expect(last.waits).toEqual([]);
  });
  it("MVCC: nobody ever waits, and the reader sees one value throughout", () => {
    const fs = frames("mvcc");
    for (const f of fs) expect((f.view as TxnView).lanes.some((l) => l.state === "waiting")).toBe(false);
    const t1Reads = fs.flatMap((f) => (f.view as TxnView).lanes[0].ops.map((o) => o.text)).filter((t) => t.startsWith("READ"));
    expect(new Set(t1Reads)).toEqual(new Set(["READ A → 100"]));
    const versions = fs.map((f) => (f.view as TxnView).rows[0].versions!.length);
    expect(Math.max(...versions)).toBe(2);
    expect(versions.at(-1)).toBe(1);
  });
  it("every operation sits in a column that exists, and at most one is lit per frame", () => {
    for (const slug of ["lost-update", "two-phase-locking", "deadlock", "mvcc"]) {
      for (const v of txn(slug)) {
        const ops = v.lanes.flatMap((l) => l.ops);
        for (const o of ops) { expect(o.slot).toBeGreaterThanOrEqual(0); expect(o.slot).toBeLessThan(v.slots); }
        expect(ops.filter((o) => o.slot === v.now).length).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("recovery lessons", () => {
  it("the log comes first: no page is ever dirtied without a log record for it", () => {
    for (const v of rec("write-ahead-log")) {
      for (const p of v.memory) if (p.dirty) expect(v.log.some((r) => r.lsn === p.lsn)).toBe(true);
      for (const p of v.disk) if (p.lsn > 0) expect(v.log.find((r) => r.lsn === p.lsn)!.durable).toBe(true);
    }
  });
  it("crash: memory is empty, the unflushed record is gone, and disk is wrong both ways", () => {
    const v = rec("crash").at(-1)!;
    expect(v.alive).toBe(false);
    expect(v.memory).toEqual([]);
    expect(v.log.map((r) => r.lsn)).toEqual([1, 2, 3, 4]);
    expect(v.disk.map((p) => p.value)).toEqual([100, 180]);
  });
  it("redo and undo: ends with all of T1 and none of T2, on disk", () => {
    const vs = rec("redo-undo");
    const last = vs.at(-1)!;
    expect(last.disk.map((p) => p.value)).toEqual([70, 230]);
    expect(last.txns.map((t) => t.state)).toEqual(["winner", "rolled back"]);
    expect(last.phase).toBe("recovered");
    expect([...new Set(vs.map((v) => v.phase))]).toEqual(["crashed", "analysis", "redo", "undo", "recovered"]);
  });
});
