import type { Frame, Lesson, Readout, ReplNode, ReplView, Tone } from "../types";

/**
 * A leader and two followers holding one value, x. A node's log is the list of values it has
 * applied; its current x is the last one. Followers copy the leader's log, in order.
 */
class Cluster {
  frames: Frame[] = [];
  nodes: ReplNode[] = [
    { id: "N1", role: "leader", log: [1], tone: "idle" },
    { id: "N2", role: "follower", log: [1], tone: "idle" },
    { id: "N3", role: "follower", log: [1], tone: "idle" },
  ];
  client: ReplView["client"] = { text: "idle", tone: "dim" };
  mode: ReplView["mode"] = "asynchronous";
  acked = 0;
  lost = 0;
  stale = 0;
  constructor(private sql: string, private big: "followers behind" | "stale reads" | "writes lost") {}

  node(id: string) { return this.nodes.find((n) => n.id === id)!; }
  get leader() { return this.nodes.find((n) => n.role === "leader")!; }
  x(id: string) { return this.node(id).log.at(-1)!; }
  /** how many followers are missing entries the leader has */
  get behind() { const l = this.leader; return l ? this.nodes.filter((n) => n.role === "follower" && n.log.length < l.log.length).length : 0; }

  frame(op: string, tone: Tone, note: string, status: string, line?: number, statusTone: Tone = tone) {
    const view: ReplView = { kind: "repl", mode: this.mode, nodes: structuredClone(this.nodes), client: { ...this.client }, probe: { label: this.sql, tone: "idle" } };
    const all: Readout[] = [
      { label: "followers behind", value: this.behind, tone: this.behind ? "change" : "idle" },
      { label: "writes confirmed", value: this.acked, tone: "done" },
      { label: "stale reads", value: this.stale, tone: this.stale ? "change" : "idle" },
      { label: "writes lost", value: this.lost, tone: this.lost ? "change" : "idle" },
    ];
    const big = all.find((r) => r.label === this.big)!;
    const rest = all.filter((r) => r !== big).slice(0, 2);
    this.frames.push({
      view, op, tone, note, status: { text: status, tone: statusTone }, line,
      readouts: [{ ...big, big: true, tone: big.value ? "change" : "live" }, ...rest, { label: "mode", value: this.mode === "asynchronous" ? "async" : "sync" }],
    });
    for (const n of this.nodes) { n.incoming = undefined; if (n.tone !== "dim") n.tone = "idle"; }
  }

  send(to: string, v: number) { this.node(to).incoming = { text: `x = ${v}`, tone: "live" }; }
  apply(to: string, v: number) { const n = this.node(to); n.log.push(v); n.tone = "done"; }
}

// ---------------------------------------------------------------- 1. leader and followers

function buildLeaderFollowers(): Frame[] {
  const c = new Cluster("one leader takes the writes · followers copy its log", "followers behind");
  c.frame("READY", "idle",
    "One machine can fail, so a database keeps copies on several. The usual arrangement: one node, the leader, takes every write. The others, followers, copy what the leader did, in the same order.",
    "3 NODES · ALL HAVE x = 1", undefined, "idle");

  c.client = { text: "WRITE x = 2", tone: "live", to: "N1" }; c.leader.log.push(2); c.leader.tone = "change";
  c.frame("WRITE", "change", "A client writes x = 2. It goes to the leader, which adds it to its log.", "LEADER HAS x = 2 · FOLLOWERS STILL 1", 0);
  c.client = { text: "OK ✓", tone: "done", to: "N1" }; c.acked++;
  c.frame("CONFIRM EARLY", "done", "In asynchronous mode the leader tells the client \"done\" straight away, before any follower has the change. Fast, but for a moment the new value exists on one machine only.", "CLIENT TOLD OK · 2 FOLLOWERS BEHIND", 1);
  c.client = { text: "idle", tone: "dim" }; c.send("N2", 2); c.send("N3", 2);
  c.frame("SHIP THE LOG", "live", "The leader then sends the new log entry to each follower.", "x = 2 ON ITS WAY", 2);
  c.apply("N2", 2);
  c.frame("FOLLOWER APPLIES", "done", "N2 receives it and applies it. N3 is on a slower link and still shows the old value. The gap is called replication lag.", "N2 CAUGHT UP · N3 STILL BEHIND", 3, "live");
  c.apply("N3", 2);
  c.frame("CAUGHT UP", "done", "N3 catches up. All three agree again.", "ALL HAVE x = 2", 3);

  c.mode = "synchronous";
  c.frame("SWITCH MODE", "idle", "Now the same thing in synchronous mode, where the leader may not confirm a write until a follower has it too.", "SYNCHRONOUS REPLICATION", undefined, "idle");
  c.client = { text: "WRITE x = 3", tone: "live", to: "N1" }; c.leader.log.push(3); c.leader.tone = "change";
  c.frame("WRITE", "change", "The client writes x = 3. The leader logs it, and this time says nothing to the client yet.", "LEADER HAS x = 3 · CLIENT WAITING", 0);
  c.client = { text: "waiting …", tone: "change", to: "N1" }; c.send("N2", 3); c.send("N3", 3);
  c.frame("SHIP AND WAIT", "live", "It sends the entry to the followers and waits. The client is still waiting too.", "WAITING FOR A FOLLOWER", 2);
  c.apply("N2", 3); c.client = { text: "OK ✓", tone: "done", to: "N1" }; c.acked++;
  c.frame("CONFIRM", "done", "N2 has it. Now two machines hold x = 3, so the leader confirms. If the leader died this instant, the write would survive on N2.", "ON 2 NODES · CLIENT TOLD OK", 1);
  c.client = { text: "idle", tone: "dim" }; c.apply("N3", 3);
  c.frame("TRADE-OFF", "done", "N3 catches up afterwards. Synchronous is safer and slower: every write waits for the network, and stalls if no follower answers. Many systems make one follower synchronous and the rest asynchronous.", "ALL HAVE x = 3", 4);
  return c.frames;
}

// ---------------------------------------------------------------- 2. stale reads

function buildStaleRead(): Frame[] {
  const c = new Cluster("writes go to the leader · reads are spread over the followers", "stale reads");
  c.frame("READY", "idle",
    "Followers are not only spares. Most applications send reads to them to share the load. That works well, with one catch.",
    "ASYNCHRONOUS · ALL HAVE x = 1", undefined, "idle");
  c.client = { text: "WRITE x = 2", tone: "live", to: "N1" }; c.leader.log.push(2); c.leader.tone = "change";
  c.frame("WRITE", "change", "You change your profile picture: a write, x = 2, sent to the leader.", "LEADER HAS x = 2", 0);
  c.client = { text: "OK ✓", tone: "done", to: "N1" }; c.acked++;
  c.frame("CONFIRMED", "done", "The leader confirms. As far as you know, the change is saved.", "CLIENT TOLD OK", 0);
  c.client = { text: "READ x → 1", tone: "change", to: "N3" }; c.node("N3").tone = "change"; c.stale++;
  c.frame("STALE READ", "change", "The page reloads and reads from follower N3, which has not received the change yet. It answers x = 1. You see your old picture, moments after being told the new one was saved.", "READ FROM N3 → x = 1 · OUT OF DATE", 1);
  c.client = { text: "idle", tone: "dim" }; c.send("N2", 2); c.send("N3", 2);
  c.frame("REPLICATION", "live", "The change was on its way the whole time.", "x = 2 ON ITS WAY", 2);
  c.apply("N2", 2); c.apply("N3", 2);
  c.frame("CAUGHT UP", "done", "Now the followers have it. Nothing was lost, it was only late. This is what eventual consistency means.", "ALL HAVE x = 2", 2);
  c.client = { text: "READ x → 2", tone: "done", to: "N3" }; c.node("N3").tone = "done";
  c.frame("READ AGAIN", "done", "Reload once more and N3 answers x = 2.", "READ FROM N3 → x = 2", 1);
  c.client = { text: "WRITE x = 3", tone: "live", to: "N1" }; c.leader.log.push(3); c.leader.tone = "change"; c.acked++;
  c.frame("WRITE AGAIN", "change", "The common fix is called read-your-writes. You write again, x = 3.", "LEADER HAS x = 3 · FOLLOWERS 2", 0);
  c.client = { text: "READ x → 3", tone: "done", to: "N1" }; c.leader.tone = "done";
  c.frame("READ YOUR WRITES", "done", "For a short while after you write, your own reads are sent to the leader, which always has the latest. Everyone else can keep reading from followers.", "READ FROM LEADER → x = 3 · UP TO DATE", 3);
  return c.frames;
}

// ---------------------------------------------------------------- 3. failover

function buildFailover(): Frame[] {
  const c = new Cluster("asynchronous replication · the leader fails", "writes lost");
  c.frame("READY", "idle",
    "The reason for having followers at all: when the leader dies, one of them takes over. This is called failover. Watch what it costs in asynchronous mode.",
    "ASYNCHRONOUS · ALL HAVE x = 1", undefined, "idle");
  c.client = { text: "WRITE x = 2", tone: "live", to: "N1" }; c.leader.log.push(2); c.acked++; c.leader.tone = "change";
  c.frame("WRITE", "change", "A write, x = 2, confirmed by the leader.", "LEADER HAS x = 2 · CONFIRMED", 0);
  c.client = { text: "idle", tone: "dim" }; c.apply("N2", 2); c.apply("N3", 2);
  c.frame("REPLICATED", "done", "It reaches both followers. So far so good.", "ALL HAVE x = 2", 0);
  c.client = { text: "WRITE x = 3", tone: "live", to: "N1" }; c.leader.log.push(3); c.leader.tone = "change";
  c.frame("WRITE", "change", "Another write, x = 3.", "LEADER HAS x = 3", 0);
  c.client = { text: "OK ✓", tone: "done", to: "N1" }; c.acked++;
  c.frame("CONFIRMED", "done", "The leader confirms it to the client. It has not been sent to the followers yet.", "CLIENT TOLD OK · FOLLOWERS STILL 2", 0);
  c.client = { text: "idle", tone: "dim" }; c.node("N1").role = "down"; c.node("N1").tone = "dim"; c.node("N1").remark = "holds x = 3, unreachable";
  c.frame("LEADER FAILS", "change", "At that moment the leader loses power. The followers stop hearing from it.", "N1 IS DOWN", 1);
  c.node("N2").role = "leader"; c.node("N2").tone = "live"; c.node("N2").remark = "promoted"; c.lost = 1;
  c.frame("PROMOTE", "live", "After a timeout the followers decide the leader is gone and promote the one with the most complete log, N2. But the best log anyone has ends at x = 2. The confirmed write of x = 3 is gone.", "N2 IS THE NEW LEADER · x = 3 WAS LOST", 2, "change");
  c.client = { text: "WRITE x = 4", tone: "live", to: "N2" }; c.node("N2").log.push(4); c.node("N2").tone = "change"; c.acked++;
  c.frame("CARRY ON", "live", "The service is back within seconds, which is the point. New writes go to N2.", "NEW LEADER HAS x = 4", 0);
  c.client = { text: "idle", tone: "dim" }; c.apply("N3", 4); c.node("N2").remark = undefined;
  c.frame("REPLICATED", "done", "N3 follows the new leader.", "N2 AND N3 HAVE x = 4", 0);
  c.node("N1").role = "follower"; c.node("N1").tone = "change"; c.node("N1").remark = "back, still holding x = 3";
  c.frame("OLD LEADER RETURNS", "change", "N1 comes back, still believing x = 3. Its log disagrees with everyone else's. It must not carry on as a leader: two leaders accepting writes is called split brain, and it corrupts data.", "N1 IS BACK WITH A DIFFERENT HISTORY", 3);
  c.node("N1").log = [...c.node("N2").log]; c.node("N1").tone = "done"; c.node("N1").remark = "discarded x = 3";
  c.frame("REJOIN", "done", "So N1 throws away its unreplicated write and rejoins as a follower. One confirmed write was lost for good. With synchronous replication it would have been on N2 before the client was told OK, and nothing would be missing.", "ALL AGREE ON x = 4 · 1 WRITE LOST", 4, "done");
  return c.frames;
}

export const replicationLessons: Lesson[] = [
  {
    slug: "leader-followers", module: "replication", title: "Leader and followers",
    question: "How does a database keep the same data on several machines?",
    subject: "leader-based replication",
    pseudocode: ["leader: append to its log", "confirm now, or after a copy", "ship the entry to followers", "followers apply it, in order", "sync is safer, async faster"],
    build: buildLeaderFollowers,
  },
  {
    slug: "stale-reads", module: "replication", title: "Replication lag",
    question: "Why might you not see a change you just saved?",
    subject: "reading from a follower",
    pseudocode: ["write → leader", "read  → a follower (maybe old)", "followers catch up, eventually", "fix: read your writes on leader"],
    build: buildStaleRead,
  },
  {
    slug: "failover", module: "replication", title: "Failover",
    question: "What happens to your data when the leader dies?",
    subject: "leader failure · promotion",
    pseudocode: ["write confirmed, not replicated", "leader fails", "promote the freshest follower", "old leader returns, out of step", "it discards extras and follows"],
    build: buildFailover,
  },
];
