import { describe, expect, it } from "vitest";
import { lessons, modules } from "./course";
import type { JoinView, ReplView, ScanView, TxnView } from "./types";

const frames = (slug: string) => lessons.find((l) => l.slug === slug)!.build();
const big = (slug: string, i = -1) => frames(slug).at(i)!.readouts.find((r) => r.big)!.value;

describe("course", () => {
  it("has five modules in teaching order, and every lesson has a unique address", () => {
    expect(modules.map((m) => m.name)).toEqual(["Indexes", "Queries", "Transactions", "Recovery", "Replication"]);
    expect(new Set(lessons.map((l) => l.slug)).size).toBe(lessons.length);
    expect(lessons).toHaveLength(18);
    for (const l of lessons) for (const line of l.pseudocode) expect(line.length).toBeLessThanOrEqual(34); // what fits the listing without being cut off
  });
});

describe("joins", () => {
  const out = (slug: string) => (frames(slug).at(-1)!.view as JoinView).output;
  it("nested loop compares every pair: 4 customers × 6 orders", () => {
    expect(big("nested-loop-join")).toBe(24);
    expect(out("nested-loop-join")).toHaveLength(6);
  });
  it("hash join does one lookup per order and returns the same rows", () => {
    expect(big("hash-join")).toBe(6);
    expect([...out("hash-join")].sort()).toEqual([...out("nested-loop-join")].sort());
  });
  it("every order is joined to the customer it names", () => {
    for (const row of out("hash-join")) expect(row).toMatch(/^(Ana · #13|Ben · #1[146]|Cy · #15|Dee · #12)$/);
  });
  it("the hash table is complete before the first probe", () => {
    const fs = frames("hash-join");
    const firstProbe = fs.findIndex((f) => f.op === "PROBE");
    expect((fs[firstProbe].view as JoinView).buckets).toHaveLength(4);
    expect(fs.slice(0, firstProbe).every((f) => (f.view as JoinView).output.length === 0)).toBe(true);
  });
});

describe("index scans", () => {
  const views = (slug: string) => frames(slug).map((f) => f.view as ScanView);
  it("the index is sorted by city, then age", () => {
    const e = views("composite-index")[0].entries;
    const sorted = [...e].sort((x, y) => x.a.localeCompare(y.a) || x.b - y.b);
    expect(e.map((x) => `${x.a}${x.b}`)).toEqual(sorted.map((x) => `${x.a}${x.b}`));
    expect(new Set(e.map((x) => x.row)).size).toBe(10); // one entry per table row
  });
  it("a query on the leading column reads only its group (plus the entry that ends it)", () => {
    const fs = frames("composite-index");
    const stop = fs.find((f) => f.op === "STOP")!;
    expect(stop.readouts.find((r) => r.label === "entries read")!.value).toBe(4);
    expect((stop.view as ScanView).result).toHaveLength(3);
  });
  it("a query on the second column alone reads every entry", () => {
    const last = frames("composite-index").at(-1)!;
    expect(last.op).toBe("FULL SCAN");
    expect(last.readouts.find((r) => r.label === "entries read")!.value).toBe(10);
    expect((last.view as ScanView).result).toEqual(["Jo, Berlin"]);
  });
  it("both columns narrow the scan to exactly the matches", () => {
    const done = frames("composite-index").find((f) => f.op === "DONE")!;
    expect(done.readouts.find((r) => r.label === "entries read")!.value).toBe(3);
    expect((done.view as ScanView).result).toEqual(["Mika, 35", "Siv, 41", "Tess, 60"]);
  });
  it("covering: the first query fetches a table row per match, the second none", () => {
    const fs = frames("covering-index");
    const fetched = (f: (typeof fs)[number]) => f.readouts.find((r) => r.label === "table rows fetched")!.value;
    expect(fetched(fs.find((f) => f.op === "DONE")!)).toBe(3);
    expect(fetched(fs.at(-1)!)).toBe(0);
    expect((fs.at(-1)!.view as ScanView).result).toEqual(["19", "28", "52"]);
    // a fetch always lights the row the entry points at
    for (const f of fs.filter((x) => x.op === "FETCH ROW")) {
      const v = f.view as ScanView;
      expect(v.heap.filter((h) => h.tone === "live").map((h) => h.row)).toEqual([v.entries[v.cursor!].row]);
    }
  });
});

describe("isolation levels", () => {
  const ops = (level: string) => frames("isolation-levels").filter((f) => (f.view as TxnView).probe!.label.endsWith(level));
  const t1Reads = (level: string) => (ops(level).at(-1)!.view as TxnView).lanes[0].ops.map((o) => o.text).filter((t) => t.startsWith("READ"));
  it("read uncommitted lets T1 see a value that is then rolled back", () => {
    expect(t1Reads("READ UNCOMMITTED")).toEqual(["READ A → 100", "READ A → 150"]);
    const last = ops("READ UNCOMMITTED").at(-1)!.view as TxnView;
    expect(last.rows[0].value).toBe(100);
    expect(last.lanes[1].state).toBe("aborted");
  });
  it("read committed hides the uncommitted write but changes after the commit", () => {
    expect(t1Reads("READ COMMITTED")).toEqual(["READ A → 100", "READ A → 100", "READ A → 150"]);
  });
  it("repeatable read gives the same answer throughout", () => {
    expect(new Set(t1Reads("REPEATABLE READ"))).toEqual(new Set(["READ A → 100"]));
  });
  it("counts one dirty read and one changed read in total", () => {
    const r = frames("isolation-levels").at(-1)!.readouts;
    expect(r.find((x) => x.label === "dirty reads")!.value).toBe(1);
    expect(r.find((x) => x.label === "changed mid-way")!.value).toBe(1);
  });
});

describe("replication", () => {
  const views = (slug: string) => frames(slug).map((f) => f.view as ReplView);
  const isPrefix = (a: number[], b: number[]) => a.every((v, i) => b[i] === v);
  it("there is always exactly one leader, or none while it is down", () => {
    for (const slug of ["leader-followers", "stale-reads", "failover"])
      for (const v of views(slug)) expect(v.nodes.filter((n) => n.role === "leader").length).toBeLessThanOrEqual(1);
  });
  it("a follower's log is always a prefix of its leader's", () => {
    for (const slug of ["leader-followers", "stale-reads"])
      for (const v of views(slug)) {
        const leader = v.nodes.find((n) => n.role === "leader")!;
        for (const n of v.nodes.filter((x) => x.role === "follower")) expect(isPrefix(n.log, leader.log)).toBe(true);
      }
  });
  it("synchronous mode never confirms a write that is on only one node", () => {
    const fs = frames("leader-followers").filter((f) => (f.view as ReplView).mode === "synchronous");
    for (const f of fs.filter((x) => (x.view as ReplView).client.text === "OK ✓")) {
      const v = f.view as ReplView;
      const x = v.nodes.find((n) => n.role === "leader")!.log.at(-1);
      expect(v.nodes.filter((n) => n.log.at(-1) === x).length).toBeGreaterThanOrEqual(2);
    }
    expect(fs.some((f) => (f.view as ReplView).client.text === "OK ✓")).toBe(true);
  });
  it("the stale read returns an older value than the leader holds, and the retry does not", () => {
    const fs = frames("stale-reads");
    const stale = fs.find((f) => f.op === "STALE READ")!.view as ReplView;
    expect(stale.client.text).toBe("READ x → 1");
    expect(stale.nodes.find((n) => n.role === "leader")!.log.at(-1)).toBe(2);
    expect((fs.find((f) => f.op === "READ YOUR WRITES")!.view as ReplView).client.to).toBe("N1");
    expect(big("stale-reads")).toBe(1);
  });
  it("failover promotes the most complete follower, loses exactly the unreplicated write, and ends in agreement", () => {
    const fs = frames("failover");
    const promote = fs.find((f) => f.op === "PROMOTE")!.view as ReplView;
    expect(promote.nodes.find((n) => n.role === "leader")!.id).toBe("N2");
    expect(promote.nodes.find((n) => n.id === "N1")!.role).toBe("down");
    const last = fs.at(-1)!.view as ReplView;
    expect(new Set(last.nodes.map((n) => n.log.join(","))).size).toBe(1);
    expect(last.nodes[0].log).not.toContain(3);
    expect(big("failover")).toBe(1);
  });
});
