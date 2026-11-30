import { LockTable, VersionStore } from "../txn";
import type { Frame, Lesson, Readout, Tone, TxnLane, TxnRow, TxnState, TxnView } from "../types";

/** Builds a schedule one operation at a time and records a frame after each. */
class Schedule {
  frames: Frame[] = [];
  slot = 0;
  lanes: TxnLane[];
  rows: TxnRow[];
  waits: { from: string; to: string }[] = [];
  cycle = false;

  constructor(lanes: { id: string; role: string }[], rows: Record<string, number>, private slots: number, private readouts: (s: Schedule) => Readout[], private sql: string) {
    this.lanes = lanes.map((l) => ({ ...l, state: "idle" as TxnState, ops: [] }));
    this.rows = Object.entries(rows).map(([key, value]) => ({ key, label: `accounts.${key}`, value, tone: "idle" as Tone }));
  }

  lane(id: string) { return this.lanes.find((l) => l.id === id)!; }
  row(key: string) { return this.rows.find((r) => r.key === key)!; }

  /** Put an operation on a transaction's timeline, in the current column. */
  op(txn: string, text: string, tone: Tone) {
    const lane = this.lane(txn);
    if (lane.state === "idle") lane.state = "active";
    lane.ops.push({ slot: this.slot, text, tone });
  }

  frame(op: string, tone: Tone, note: string, status: string, line?: number, statusTone: Tone = tone) {
    const view: TxnView = {
      kind: "txn", slots: this.slots, now: this.slot,
      lanes: structuredClone(this.lanes), rows: structuredClone(this.rows), waits: structuredClone(this.waits), cycle: this.cycle,
      probe: { label: this.sql, tone: "idle" },
    };
    this.frames.push({ view, op, tone, note, status: { text: status, tone: statusTone }, readouts: this.readouts(this), line });
  }

  /** Move on: what was lit a moment ago goes back to resting. */
  next() {
    for (const l of this.lanes) for (const o of l.ops) if (o.tone === "live") o.tone = "idle";
    for (const r of this.rows) if (r.tone === "live") r.tone = "idle";
    this.slot++;
  }
}

const money = (n: number) => `$${n}`;

// ---------------------------------------------------------------- 1. lost update

function buildLostUpdate(): Frame[] {
  const s = new Schedule(
    [{ id: "T1", role: "deposit $50 into A" }, { id: "T2", role: "withdraw $30 from A" }],
    { A: 100 }, 6,
    (x) => [
      { label: "balance of A", value: money(x.row("A").value), big: true, tone: x.row("A").tone === "change" ? "change" : "live" },
      { label: "should end at", value: money(120), tone: "done" },
      { label: "T1 adds", value: "+ $50" },
      { label: "T2 takes", value: "− $30" },
    ],
    "T1: UPDATE accounts SET bal = bal + 50   ·   T2: UPDATE accounts SET bal = bal − 30");

  s.frame("READY", "idle",
    "Account A holds $100. Two people use it at the same moment: one deposits $50, one withdraws $30. Whatever order they go in, it should end at $120. Here nothing coordinates them.",
    "NO ISOLATION · A = $100", undefined, "idle");

  s.op("T1", "READ A → 100", "live"); s.lane("T1").holds = "thinks A = 100"; s.row("A").tone = "live";
  s.frame("READ", "live", "T1 reads the balance: $100. It keeps that number in its own memory to work with.", "T1 READS A = 100", 0);
  s.next();
  s.op("T2", "READ A → 100", "live"); s.lane("T2").holds = "thinks A = 100"; s.row("A").tone = "live";
  s.frame("READ", "live", "Before T1 has written anything, T2 reads the balance too. It also sees $100. Both now hold the same starting number.", "T2 READS A = 100", 0);
  s.next();
  s.op("T1", "WRITE A = 150", "change"); s.row("A").value = 150; s.row("A").tone = "change";
  s.frame("WRITE", "change", "T1 adds 50 to the 100 it read and writes $150.", "T1 WRITES A = 150", 1);
  s.next();
  s.op("T1", "COMMIT", "done"); s.lane("T1").state = "committed"; s.row("A").tone = "idle";
  s.frame("COMMIT", "done", "T1 commits. The deposit is saved, and so far everything is right: $150.", "T1 COMMITTED · A = 150", 2);
  s.next();
  s.op("T2", "WRITE A = 70", "change"); s.row("A").value = 70; s.row("A").tone = "change";
  s.frame("WRITE", "change", "T2 never saw the $150. It subtracts 30 from the $100 it read earlier and writes $70, straight over T1's work.", "T2 WRITES A = 70 · FROM A STALE READ", 1);
  s.next();
  s.op("T2", "COMMIT", "change"); s.lane("T2").state = "committed";
  s.frame("LOST UPDATE", "change", "T2 commits. The account says $70 when it should say $120: the $50 deposit has vanished, and no error was raised. This is a lost update, and it is why databases need to control concurrent work.", "LOST UPDATE · A = $70, SHOULD BE $120", 3);
  return s.frames;
}

// ---------------------------------------------------------------- 2. two-phase locking

function withLocks(s: Schedule, locks: LockTable) {
  return () => {
    for (const r of s.rows) r.lock = locks.view(r.key);
    s.waits = locks.waitsFor();
    s.cycle = locks.cycle() !== null;
  };
}

function buildLocking(): Frame[] {
  const locks = new LockTable();
  let waits = 0;
  const s = new Schedule(
    [{ id: "T1", role: "deposit $50 into A" }, { id: "T2", role: "withdraw $30 from A" }],
    { A: 100 }, 9,
    (x) => [
      { label: "balance of A", value: money(x.row("A").value), big: true, tone: x.frames.length > 8 ? "done" : "live" },
      { label: "should end at", value: money(120), tone: "done" },
      { label: "locks held", value: locks.holds("T1").length + locks.holds("T2").length },
      { label: "times waited", value: waits, tone: waits ? "change" : "idle" },
    ],
    "the same two transactions, each taking a lock on the row before touching it");
  const sync = withLocks(s, locks);
  sync();

  s.frame("READY", "idle",
    "The same deposit and withdrawal as before. This time the rule is: lock a row before you read or write it, and keep every lock until you commit.",
    "TWO-PHASE LOCKING · A = $100", undefined, "idle");

  locks.acquire("T1", "A", "X"); sync(); s.op("T1", "LOCK A ✓", "live"); s.row("A").tone = "live";
  s.frame("LOCK", "live", "T1 asks for an exclusive lock on A. Nobody holds one, so it is granted. While T1 holds it, no one else may read or write A.", "T1 HOLDS X-LOCK ON A", 0);
  s.next();
  s.op("T1", "READ A → 100", "live"); s.lane("T1").holds = "thinks A = 100";
  s.frame("READ", "live", "T1 reads $100, safely: the lock guarantees the number cannot change underneath it.", "T1 READS A = 100", 1);
  s.next();
  locks.acquire("T2", "A", "X"); sync(); waits++; s.op("T2", "LOCK A … WAIT", "change"); s.lane("T2").state = "waiting";
  s.frame("WAIT", "change", "T2 asks for the same lock. T1 has it, so T2 is put in a queue and stops. This is the moment that went wrong before: T2 is not allowed to read the stale $100.", "T2 WAITS FOR T1", 2);
  s.next();
  s.op("T1", "WRITE A = 150", "change"); s.row("A").value = 150; s.row("A").tone = "change";
  s.frame("WRITE", "change", "T1 writes $150. T2 is still waiting.", "T1 WRITES A = 150", 3);
  s.next();
  s.op("T1", "COMMIT", "done"); s.lane("T1").state = "committed"; s.row("A").tone = "idle";
  s.frame("COMMIT", "done", "T1 commits. Only now, with its work saved, may it let go of the lock. Taking locks while working and dropping them all at the end are the two phases the method is named after.", "T1 COMMITTED · A = 150", 4);
  s.next();
  const woke = locks.releaseAll("T1"); sync();
  s.op(woke[0].txn, "LOCK A ✓", "live"); s.lane("T2").state = "active"; s.row("A").tone = "live";
  s.frame("GRANTED", "live", "T1's lock is released and passes to the head of the queue. T2 wakes up holding it.", "T2 HOLDS X-LOCK ON A", 0);
  s.next();
  s.op("T2", "READ A → 150", "live"); s.lane("T2").holds = "thinks A = 150";
  s.frame("READ", "live", "T2 reads the balance and gets $150: the value T1 committed, not the old one.", "T2 READS A = 150", 1);
  s.next();
  s.op("T2", "WRITE A = 120", "change"); s.row("A").value = 120; s.row("A").tone = "change";
  s.frame("WRITE", "change", "T2 subtracts 30 and writes $120.", "T2 WRITES A = 120", 3);
  s.next();
  s.op("T2", "COMMIT", "done"); s.lane("T2").state = "committed"; s.row("A").tone = "done"; locks.releaseAll("T2"); sync();
  s.frame("CORRECT", "done", "T2 commits. $120, as it should be. The price was that T2 had to wait: locking trades speed for correctness.", "A = $120 · CORRECT", 4);
  return s.frames;
}

// ---------------------------------------------------------------- 3. deadlock

function buildDeadlock(): Frame[] {
  const locks = new LockTable();
  let deadlocks = 0, aborted = 0;
  const s = new Schedule(
    [{ id: "T1", role: "move $10 from A to B" }, { id: "T2", role: "move $20 from B to A" }],
    { A: 100, B: 200 }, 9,
    (x) => [
      { label: "waiting", value: x.lanes.filter((l) => l.state === "waiting").length, big: true, tone: x.cycle ? "change" : "live" },
      { label: "locks held", value: locks.holds("T1").length + locks.holds("T2").length },
      { label: "deadlocks", value: deadlocks, tone: deadlocks ? "change" : "idle" },
      { label: "rolled back", value: aborted, tone: aborted ? "change" : "idle" },
    ],
    "T1: A → B   ·   T2: B → A   ·   each locks the row it debits first");
  const sync = withLocks(s, locks);
  sync();

  s.frame("READY", "idle",
    "Two transfers in opposite directions. Each needs both accounts, and each will lock the account it takes money from first.",
    "TWO TRANSFERS · A = $100, B = $200", undefined, "idle");

  locks.acquire("T1", "A", "X"); sync(); s.op("T1", "LOCK A ✓", "live"); s.row("A").tone = "live";
  s.frame("LOCK", "live", "T1 locks A, the account it is taking money from.", "T1 HOLDS A", 0);
  s.next();
  locks.acquire("T2", "B", "X"); sync(); s.op("T2", "LOCK B ✓", "live"); s.row("B").tone = "live";
  s.frame("LOCK", "live", "T2 locks B, the account it is taking money from. So far each holds one lock and nobody is in anybody's way.", "T1 HOLDS A · T2 HOLDS B", 0);
  s.next();
  s.op("T1", "WRITE A = 90", "change"); s.row("A").value = 90; s.row("A").tone = "change";
  s.frame("WRITE", "change", "T1 takes $10 out of A.", "T1 WRITES A = 90", 1);
  s.next();
  s.op("T2", "WRITE B = 180", "change"); s.row("B").value = 180; s.row("B").tone = "change";
  s.frame("WRITE", "change", "T2 takes $20 out of B.", "T2 WRITES B = 180", 1);
  s.next();
  locks.acquire("T1", "B", "X"); sync(); s.op("T1", "LOCK B … WAIT", "change"); s.lane("T1").state = "waiting";
  s.frame("WAIT", "change", "T1 now needs B to put the money in. T2 holds B, so T1 waits. That alone is fine: T2 might finish and let go.", "T1 WAITS FOR T2", 2);
  s.next();
  locks.acquire("T2", "A", "X"); sync(); s.op("T2", "LOCK A … WAIT", "change"); s.lane("T2").state = "waiting"; deadlocks = 1;
  s.frame("DEADLOCK", "change", "T2 needs A, which T1 holds. Now T1 waits for T2 and T2 waits for T1. Neither can ever move: a deadlock. The database spots it as a loop in its who-waits-for-whom graph.", "DEADLOCK · T1 → T2 → T1", 3);
  s.next();
  s.op("T2", "ROLLED BACK", "change"); s.lane("T2").state = "aborted"; s.row("B").value = 200; s.row("B").tone = "idle"; aborted = 1;
  s.frame("ROLL BACK", "change", "There is no clever way out. The database picks a victim, here T2, and undoes its work: B is back to $200. The application will have to run T2 again.", "T2 ROLLED BACK · B = $200", 4);
  s.next();
  const woke = locks.releaseAll("T2"); sync();
  s.op(woke[0].txn, "LOCK B ✓ · B = 210", "live"); s.lane("T1").state = "active"; s.row("B").value = 210; s.row("B").tone = "change";
  s.frame("GRANTED", "live", "T2's locks are released. The loop is broken: T1 gets the lock on B and puts its $10 in.", "T1 HOLDS A AND B · B = 210", 0);
  s.next();
  s.op("T1", "COMMIT", "done"); s.lane("T1").state = "committed"; locks.releaseAll("T1"); sync(); s.row("A").tone = "done"; s.row("B").tone = "done";
  s.frame("DONE", "done", "T1 commits: A $90, B $210, total still $300. One way to avoid deadlocks altogether is for every transaction to lock rows in the same order.", "T1 COMMITTED · A = $90, B = $210", 5);
  return s.frames;
}

// ---------------------------------------------------------------- 4. MVCC

function buildMvcc(): Frame[] {
  const store = new VersionStore({ A: 100 });
  const seen: Record<string, string> = { T1: "—", T3: "—" };
  const s = new Schedule(
    [{ id: "T1", role: "a long report, reads A three times" }, { id: "T2", role: "deposit $50 into A" }, { id: "T3", role: "a new reader, arrives late" }],
    { A: 100 }, 9,
    () => [
      { label: "versions of A", value: store.versions("A").length, big: true, tone: "live" },
      { label: "T1 sees", value: seen.T1 },
      { label: "T3 sees", value: seen.T3 },
      { label: "times waited", value: 0, tone: "done" },
    ],
    "multi-version concurrency control · writers add a version, readers keep their snapshot");
  const sync = (tones: Record<number, Tone> = {}) => {
    const live = store.running();
    const vs = store.versions("A");
    s.row("A").versions = vs.map((v, i) => ({
      value: v.value, by: v.by, committed: v.begin !== null, dead: v.end !== null,
      seenBy: live.filter((t) => store.visible(t, v) && t !== v.by), tone: tones[i] ?? (v.begin === null ? "change" : v.end !== null ? "dim" : "idle"),
    }));
    s.row("A").value = [...vs].reverse().find((v) => v.begin !== null)!.value;
  };
  sync();

  s.frame("READY", "idle",
    "Locks make readers wait for writers. Most databases avoid that with a different idea: never overwrite a row. Keep the old version and add a new one beside it.",
    "MVCC · A HAS 1 VERSION", undefined, "idle");

  store.begin("T1"); sync(); s.op("T1", "BEGIN · snapshot", "live");
  s.frame("SNAPSHOT", "live", "T1 starts a long report. The database notes the moment: T1 will see the data exactly as it stood right now, for as long as it runs.", "T1 TAKES ITS SNAPSHOT", 0);
  s.next();
  seen.T1 = money(store.read("T1", "A")); sync({ 0: "live" }); s.op("T1", "READ A → 100", "live");
  s.frame("READ", "live", "T1 reads A and gets $100, the only version there is.", "T1 READS A = 100", 1);
  s.next();
  store.begin("T2"); store.write("T2", "A", 150); sync(); s.op("T2", "WRITE A = 150", "change");
  s.frame("NEW VERSION", "change", "T2 deposits $50. It does not touch the $100 version. It writes a second version, $150, marked as not yet committed. T1 was not asked to wait, and neither was T2.", "T2 ADDS VERSION A = 150 (UNCOMMITTED)", 2);
  s.next();
  seen.T1 = money(store.read("T1", "A")); sync({ 0: "live" }); s.op("T1", "READ A → 100", "live");
  s.frame("READ", "live", "T1 reads A again. The new version is not committed and is not in T1's snapshot anyway, so T1 skips it and still gets $100. No lock, no waiting.", "T1 READS A = 100 · NO WAIT", 3);
  s.next();
  store.commit("T2"); s.lane("T2").state = "committed"; sync({ 1: "done" }); s.op("T2", "COMMIT", "done");
  s.frame("COMMIT", "done", "T2 commits. The $150 version is now the current one for anyone who starts from here on. The $100 version is kept, because T1 still needs it.", "T2 COMMITTED · CURRENT A = 150", 4);
  s.next();
  seen.T1 = money(store.read("T1", "A")); sync({ 0: "live" }); s.op("T1", "READ A → 100", "live");
  s.frame("SAME ANSWER", "live", "T1 reads a third time and still gets $100, even though $150 is committed. Its report is consistent from start to finish: every read comes from the same moment in time.", "T1 STILL READS A = 100", 3);
  s.next();
  store.begin("T3"); seen.T3 = money(store.read("T3", "A")); sync({ 1: "live" }); s.op("T3", "BEGIN · READ A → 150", "live");
  s.frame("NEW READER", "live", "T3 starts now, after the commit, so its snapshot includes the deposit. It reads $150. Two transactions are reading the same row at the same time and correctly getting different answers.", "T3 READS A = 150", 1);
  s.next();
  store.commit("T1"); s.lane("T1").state = "committed"; seen.T1 = "done"; sync(); s.op("T1", "COMMIT", "done");
  s.frame("COMMIT", "done", "T1 finishes its report. Nobody is left who can see the $100 version.", "T1 COMMITTED", 4);
  s.next();
  const removed = store.vacuum("A"); sync({ 0: "done" }); s.op("T3", "COMMIT", "done"); s.lane("T3").state = "committed";
  s.frame("CLEAN UP", "done", `A background job removes the ${removed === 1 ? "old version" : "old versions"} no one can see any more (PostgreSQL calls this vacuum). That is the cost of MVCC: old versions take space until they are cleaned up. The gain: nobody waited.`, "OLD VERSION REMOVED · 0 WAITS", 5);
  return s.frames;
}

// ---------------------------------------------------------------- 5. isolation levels

function buildIsolation(): Frame[] {
  const frames: Frame[] = [];
  let dirty = 0, changed = 0;

  const run = (level: string, steps: (s: Schedule, read: (v: number) => void) => void) => {
    let last = "—";
    const s = new Schedule(
      [{ id: "T1", role: "reads the balance of A, more than once" }, { id: "T2", role: "deposits $50 into A" }],
      { A: 100 }, 5,
      () => [
        { label: "T1 last read", value: last, big: true, tone: "live" },
        { label: "level", value: level },
        { label: "dirty reads", value: dirty, tone: dirty ? "change" : "idle" },
        { label: "changed mid-way", value: changed, tone: changed ? "change" : "idle" },
      ],
      `SET TRANSACTION ISOLATION LEVEL ${level}`);
    steps(s, (v) => { last = money(v); });
    frames.push(...s.frames);
  };

  run("READ UNCOMMITTED", (s, read) => {
    s.frame("LEVEL", "idle", "How much one transaction may see of another's unfinished work is a setting, the isolation level. Start with the weakest, read uncommitted: anything goes.", "READ UNCOMMITTED · A = $100", undefined, "idle");
    s.op("T1", "READ A → 100", "live"); read(100);
    s.frame("READ", "live", "T1 reads the balance: $100.", "T1 READS A = 100", 0);
    s.next();
    s.op("T2", "WRITE A = 150", "change"); s.row("A").value = 150; s.row("A").tone = "change";
    s.frame("WRITE", "change", "T2 writes $150 but has not committed. It may still change its mind.", "T2 WRITES A = 150 · NOT COMMITTED", 1);
    s.next();
    s.op("T1", "READ A → 150", "change"); read(150); dirty++;
    s.frame("DIRTY READ", "change", "T1 reads again and sees $150: another transaction's unfinished work. This is a dirty read.", "T1 READS A = 150 · UNCOMMITTED DATA", 2);
    s.next();
    s.op("T2", "ROLL BACK", "change"); s.lane("T2").state = "aborted"; s.row("A").value = 100; s.row("A").tone = "idle";
    s.frame("ROLL BACK", "change", "T2 rolls back. The balance was never really $150, yet T1 has already acted on that number. Almost no application can live with this, which is why most databases do not even offer it.", "T2 ROLLED BACK · T1 SAW A VALUE THAT NEVER EXISTED", 2);
  });

  run("READ COMMITTED", (s, read) => {
    s.frame("LEVEL", "idle", "Read committed, the default in PostgreSQL, Oracle and SQL Server: a transaction only ever sees data that has been committed.", "READ COMMITTED · A = $100", undefined, "idle");
    s.op("T1", "READ A → 100", "live"); read(100);
    s.frame("READ", "live", "T1 reads the balance and gets $100.", "T1 READS A = 100", 0);
    s.next();
    s.op("T2", "WRITE A = 150", "change"); s.row("A").tone = "change";
    s.frame("WRITE", "change", "T2 writes $150, uncommitted. The committed balance is still $100.", "T2 WRITES A = 150 · NOT COMMITTED", 1);
    s.next();
    s.op("T1", "READ A → 100", "done"); read(100);
    s.frame("NO DIRTY READ", "done", "T1 reads again and still gets $100. The unfinished write is hidden from it: no dirty read.", "T1 READS A = 100 · UNCOMMITTED WRITE HIDDEN", 3);
    s.next();
    s.op("T2", "COMMIT", "done"); s.lane("T2").state = "committed"; s.row("A").value = 150; s.row("A").tone = "idle";
    s.frame("COMMIT", "done", "T2 commits. $150 is now the committed balance.", "T2 COMMITTED · A = 150", 3);
    s.next();
    s.op("T1", "READ A → 150", "change"); read(150); changed++;
    s.frame("CHANGED MID-WAY", "change", "T1 reads a third time and gets $150. Nothing dirty about it, but T1 has now seen two different balances inside one transaction. A report adding things up could be inconsistent. This is a non-repeatable read.", "T1 READS A = 150 · DIFFERENT FROM BEFORE", 4);
  });

  run("REPEATABLE READ", (s, read) => {
    s.frame("LEVEL", "idle", "Repeatable read: the transaction works from a snapshot taken when it began, as in the previous lesson. The default in MySQL.", "REPEATABLE READ · A = $100", undefined, "idle");
    s.op("T1", "READ A → 100", "live"); read(100);
    s.frame("READ", "live", "T1 reads the balance and gets $100.", "T1 READS A = 100", 0);
    s.next();
    s.op("T2", "WRITE A = 150", "change"); s.row("A").tone = "change";
    s.frame("WRITE", "change", "T2 writes $150 and has not committed yet.", "T2 WRITES A = 150", 1);
    s.next();
    s.op("T2", "COMMIT", "done"); s.lane("T2").state = "committed"; s.row("A").value = 150; s.row("A").tone = "idle";
    s.frame("COMMIT", "done", "T2 commits. New transactions will see $150.", "T2 COMMITTED · A = 150", 3);
    s.next();
    s.op("T1", "READ A → 100", "done"); read(100);
    s.frame("SAME ANSWER", "done", "T1 reads again and still gets $100, the balance as of when it started. Every read agrees.", "T1 READS A = 100 · SAME AS BEFORE", 4);
    s.next();
    s.op("T1", "COMMIT", "done"); s.lane("T1").state = "committed";
    s.frame("SUMMARY", "done", "Stronger levels prevent more surprises and cost more: more versions kept, or more waiting and retries. Above this sits serializable, which also guarantees the result is the same as running the transactions one after another.", "1 DIRTY READ · 1 CHANGED READ · THEN NONE", 4);
  });
  return frames;
}

// ---------------------------------------------------------------- lessons

export const transactionLessons: Lesson[] = [
  {
    slug: "lost-update", module: "transactions", title: "A lost update",
    question: "What goes wrong when two people change the same row at the same time?",
    subject: "two transactions · no isolation",
    pseudocode: ["x = read(A)", "write(A, x ± amount)", "commit", "→ the later write wins, silently"],
    build: buildLostUpdate,
  },
  {
    slug: "two-phase-locking", module: "transactions", title: "Locking",
    question: "How does a lock stop one transaction from trampling another?",
    subject: "strict two-phase locking",
    pseudocode: ["lock(A)  ← wait if taken", "x = read(A)", "(others queue for A)", "write(A, x ± amount)", "commit, release all locks"],
    build: buildLocking,
  },
  {
    slug: "deadlock", module: "transactions", title: "Deadlock",
    question: "What if two transactions each hold a lock the other one needs?",
    subject: "locks · waits-for graph",
    pseudocode: ["lock(first row) ✓", "write(first row)", "lock(second row) ← taken", "loop in waits-for → deadlock", "roll back a victim", "survivor carries on"],
    build: buildDeadlock,
  },
  {
    slug: "mvcc", module: "transactions", title: "Snapshots",
    question: "How can readers and writers work on the same row without waiting for each other?",
    subject: "MVCC · version chain",
    pseudocode: ["begin → note this moment", "read → newest version before it", "write → add a version", "read again → same answer", "commit → new readers see it", "clean up unseen versions"],
    build: buildMvcc,
  },
  {
    slug: "isolation-levels", module: "transactions", title: "Isolation levels",
    question: "How much of another transaction's work should yours be allowed to see?",
    subject: "the same schedule under three isolation levels",
    pseudocode: ["T1: read A", "T2: write A (not committed)", "T1: read A  ← dirty read?", "T2: commit or roll back", "T1: read A  ← same as before?"],
    build: buildIsolation,
  },
];
