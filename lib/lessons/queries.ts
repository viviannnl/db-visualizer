import type { Frame, HeapRow, IndexEntry, JoinRow, JoinView, Lesson, Readout, ScanView, Tone } from "../types";

// ---------------------------------------------------------------- joins

const CUSTOMERS = [{ id: 1, name: "Ana" }, { id: 2, name: "Ben" }, { id: 3, name: "Cy" }, { id: 4, name: "Dee" }];
const ORDERS = [{ id: 11, cust: 2 }, { id: 12, cust: 4 }, { id: 13, cust: 1 }, { id: 14, cust: 2 }, { id: 15, cust: 3 }, { id: 16, cust: 2 }];
const JOIN_SQL = "SELECT c.name, o.id FROM customers c JOIN orders o ON o.customer_id = c.id";

class JoinRecorder {
  frames: Frame[] = [];
  outer: JoinRow[] = CUSTOMERS.map((c) => ({ key: c.id, text: `${c.id} · ${c.name}`, tone: "idle" as Tone }));
  inner: JoinRow[] = ORDERS.map((o) => ({ key: o.cust, text: `#${o.id} · cust ${o.cust}`, tone: "idle" as Tone }));
  oc: number | null = null;
  ic: number | null = null;
  buckets?: JoinView["buckets"];
  output: string[] = [];
  comparisons = 0;
  constructor(private algo: JoinView["algo"], private extra: () => Readout[]) {}

  frame(op: string, tone: Tone, note: string, status: string, line?: number, statusTone: Tone = tone) {
    const view: JoinView = {
      kind: "join", algo: this.algo,
      outer: { name: "customers", rows: structuredClone(this.outer), cursor: this.oc },
      inner: { name: "orders", rows: structuredClone(this.inner), cursor: this.ic },
      buckets: this.buckets && structuredClone(this.buckets), output: [...this.output],
      probe: { label: JOIN_SQL, tone: "idle" },
    };
    this.frames.push({
      view, op, tone, note, status: { text: status, tone: statusTone }, line,
      readouts: [{ label: "comparisons", value: this.comparisons, big: true, tone: "live" }, { label: "rows joined", value: this.output.length, tone: "done" }, ...this.extra()],
    });
  }
  calm() { for (const r of [...this.outer, ...this.inner]) if (r.tone !== "done") r.tone = "idle"; }
}

function buildNestedLoop(): Frame[] {
  const r = new JoinRecorder("nested loop", () => [{ label: "customers", value: CUSTOMERS.length }, { label: "orders", value: ORDERS.length }]);
  r.frame("READY", "idle",
    "To list each order with its customer's name, the database has to pair up rows from two tables. The simplest way: for every customer, look through every order.",
    "NESTED LOOP JOIN · 4 × 6 ROWS", undefined, "idle");
  CUSTOMERS.forEach((c, i) => {
    r.calm(); r.oc = i; r.ic = null; r.outer[i].tone = "live";
    r.frame("NEXT CUSTOMER", "live", `Take customer ${c.id}, ${c.name}. Now go through the whole orders table looking for theirs.`, `CUSTOMER ${c.id} · SCAN ALL ORDERS`, 0);
    let found = 0;
    ORDERS.forEach((o, j) => {
      r.ic = j; r.comparisons++;
      const hit = o.cust === c.id;
      for (const row of r.inner) if (row.tone !== "done") row.tone = "idle";
      r.inner[j].tone = hit ? "done" : "live";
      if (hit) { found++; r.output.push(`${c.name} · #${o.id}`); r.frame("MATCH", "done", `Order #${o.id} belongs to customer ${o.cust}: a match. Output ${c.name} with order #${o.id}.`, `MATCH · ${c.name} + #${o.id}`, 2); r.inner[j].tone = "idle"; }
      else if (j === ORDERS.length - 1 || j === 0) r.frame("COMPARE", "live", `Order #${o.id} is customer ${o.cust}'s, not ${c.name}'s. Keep going${j === ORDERS.length - 1 ? ": that was the last order" : ""}.`, `COMPARE ${c.id} WITH ${o.cust} · NO`, 1);
    });
    r.outer[i].tone = "idle";
    if (found === 0) r.frame("NO ORDERS", "idle", `${c.name} has no orders. All six were still checked to find that out.`, `${c.name}: NO MATCH`, 1, "idle");
  });
  r.calm(); r.oc = null; r.ic = null;
  r.frame("DONE", "done",
    `Finished: ${r.output.length} rows from ${r.comparisons} comparisons, which is 4 customers times 6 orders. With a million of each it would be a trillion. That is why the database prefers other ways when it can find one.`,
    `${r.output.length} ROWS · ${r.comparisons} COMPARISONS`, 3);
  return r.frames;
}

function buildHashJoin(): Frame[] {
  const r: JoinRecorder = new JoinRecorder("hash", (): Readout[] => [{ label: "hash table", value: `${r.buckets?.length ?? 0} keys` }, { label: "nested loop took", value: 24, tone: "change" }]);
  r.buckets = [];
  r.frame("READY", "idle",
    "The same join, done the way databases usually do it. Instead of rescanning orders for every customer, first file the customers away so any one can be found instantly.",
    "HASH JOIN · BUILD, THEN PROBE", undefined, "idle");
  CUSTOMERS.forEach((c, i) => {
    r.calm(); r.oc = i; r.outer[i].tone = "live";
    r.buckets!.forEach((b) => (b.tone = "idle"));
    r.buckets!.push({ key: c.id, rows: [c.name], tone: "live" });
    r.frame("BUILD", "live", `Build phase: put customer ${c.id} into a hash table under the key ${c.id}. Each customer is read exactly once.`, `BUILD · KEY ${c.id} → ${c.name}`, 0);
  });
  r.calm(); r.oc = null; r.buckets!.forEach((b) => (b.tone = "idle"));
  ORDERS.forEach((o, j) => {
    r.calm(); r.ic = j; r.comparisons++;
    r.buckets!.forEach((b) => (b.tone = b.key === o.cust ? "done" : "idle"));
    const c = CUSTOMERS.find((x) => x.id === o.cust)!;
    r.inner[j].tone = "done"; r.output.push(`${c.name} · #${o.id}`);
    r.frame("PROBE", "done", `Probe phase: order #${o.id} has customer ${o.cust}. Jump straight to key ${o.cust} in the hash table: ${c.name}. One lookup, no scanning.`, `PROBE ${o.cust} → ${c.name} + #${o.id}`, 1);
    r.inner[j].tone = "idle";
  });
  r.calm(); r.ic = null; r.buckets!.forEach((b) => (b.tone = "idle"));
  r.frame("DONE", "done",
    `The same ${r.output.length} rows from ${r.comparisons} lookups, not 24 comparisons: each table was read once. The cost is memory for the hash table, and it only works for equals, not for ranges.`,
    `${r.output.length} ROWS · ${r.comparisons} LOOKUPS`, 2);
  return r.frames;
}

// ---------------------------------------------------------------- composite and covering indexes

const PEOPLE = [
  { name: "Mika", city: "Oslo", age: 35 }, { name: "Raul", city: "Lima", age: 28 }, { name: "Jo", city: "Berlin", age: 31 },
  { name: "Ines", city: "Lima", age: 52 }, { name: "Olaf", city: "Oslo", age: 22 }, { name: "Lena", city: "Berlin", age: 45 },
  { name: "Tess", city: "Oslo", age: 60 }, { name: "Pia", city: "Lima", age: 19 }, { name: "Kai", city: "Berlin", age: 23 }, { name: "Siv", city: "Oslo", age: 41 },
];
/** The index on (city, age): every row's two values and a pointer, sorted by city and then age. */
const ENTRIES = PEOPLE.map((p, row) => ({ a: p.city, b: p.age, row })).sort((x, y) => x.a.localeCompare(y.a) || x.b - y.b);

class ScanRecorder {
  frames: Frame[] = [];
  tones: Tone[] = ENTRIES.map(() => "idle");
  heapTones: Tone[] = PEOPLE.map(() => "idle");
  cursor: number | null = null;
  usesHeap = false;
  result: string[] = [];
  read = 0;
  fetched = 0;
  sql = "";
  constructor(private big: "entries read" | "table rows fetched") {}

  reset(sql: string, usesHeap: boolean) { this.tones = ENTRIES.map(() => "idle"); this.heapTones = PEOPLE.map(() => "idle"); this.cursor = null; this.result = []; this.read = 0; this.fetched = 0; this.sql = sql; this.usesHeap = usesHeap; }

  frame(op: string, tone: Tone, note: string, status: string, line?: number, statusTone: Tone = tone) {
    const entries: IndexEntry[] = ENTRIES.map((e, i) => ({ ...e, tone: this.tones[i] }));
    const heap: HeapRow[] = PEOPLE.map((p, row) => ({ row, text: `${p.name} · ${p.city} · ${p.age}`, tone: this.heapTones[row] }));
    const view: ScanView = { kind: "scan", indexName: "people(city, age)", entries, heap, cursor: this.cursor, usesHeap: this.usesHeap, result: [...this.result], probe: this.sql ? { label: this.sql, tone: "live" } : undefined };
    const all: Readout[] = [
      { label: "entries read", value: this.read }, { label: "table rows fetched", value: this.fetched, tone: this.fetched ? "change" : "idle" },
      { label: "rows returned", value: this.result.length, tone: "done" }, { label: "index entries", value: ENTRIES.length },
    ];
    const big = all.find((x) => x.label === this.big)!;
    this.frames.push({ view, op, tone, note, status: { text: status, tone: statusTone }, line, readouts: [{ ...big, big: true, tone: "live" }, ...all.filter((x) => x !== big)] });
  }
}

function buildComposite(): Frame[] {
  const r = new ScanRecorder("entries read");
  r.frame("READY", "idle",
    "An index on two columns, (city, age), is one sorted list: by city first, and by age only within each city. Like a phone book sorted by surname, then first name. That ordering decides which questions it can answer quickly.",
    "INDEX ON (city, age) · 10 ENTRIES", undefined, "idle");

  // 1. leading column only
  r.reset("SELECT * FROM people WHERE city = 'Lima'", false);
  r.frame("QUERY", "live", "First question: everyone in Lima. City is the first column of the index, so all the Lima entries sit next to each other.", "WHERE city = 'Lima'", 0);
  let start = ENTRIES.findIndex((e) => e.a === "Lima");
  ENTRIES.forEach((_, i) => { if (i < start) r.tones[i] = "dim"; });
  r.cursor = start;
  r.frame("SEEK", "live", "Jump straight to the first Lima entry. The index is sorted, so this is a quick search, not a walk from the top.", "SEEK TO FIRST 'Lima'", 0);
  for (let i = start; i < ENTRIES.length; i++) {
    r.cursor = i; r.read++;
    if (ENTRIES[i].a !== "Lima") { r.tones[i] = "change"; r.frame("STOP", "done", `The next entry is ${ENTRIES[i].a}. Everything after it is sorted later, so stop: ${r.result.length} rows from ${r.read} entries read.`, `${r.result.length} ROWS · ${r.read} ENTRIES READ`, 1); break; }
    r.tones[i] = "done"; r.result.push(`${PEOPLE[ENTRIES[i].row].name}, ${ENTRIES[i].b}`);
  }

  // 2. leading column + range on the second
  r.reset("SELECT * FROM people WHERE city = 'Oslo' AND age > 30", false);
  r.frame("QUERY", "live", "Second question: people in Oslo older than 30. Within Oslo the entries are sorted by age, so the index can use both columns.", "WHERE city = 'Oslo' AND age > 30", 0);
  start = ENTRIES.findIndex((e) => e.a === "Oslo" && e.b > 30);
  ENTRIES.forEach((_, i) => { if (i < start) r.tones[i] = "dim"; });
  r.cursor = start;
  r.frame("SEEK", "live", "Jump to the first Oslo entry with an age over 30, skipping younger Oslo residents as well as every other city.", "SEEK TO ('Oslo', 30)", 0);
  for (let i = start; i < ENTRIES.length && ENTRIES[i].a === "Oslo"; i++) { r.cursor = i; r.read++; r.tones[i] = "done"; r.result.push(`${PEOPLE[ENTRIES[i].row].name}, ${ENTRIES[i].b}`); }
  r.frame("DONE", "done", `Read ${r.read} entries, returned ${r.result.length}. Not one entry was wasted.`, `${r.result.length} ROWS · ${r.read} ENTRIES READ`, 1);

  // 3. second column only
  r.reset("SELECT * FROM people WHERE age = 31", false);
  r.frame("QUERY", "change", "Third question: everyone aged 31, any city. Age is the second column. Look at the list: the ages are not in order overall, only inside each city. There is nowhere to jump to.", "WHERE age = 31 · NO CITY GIVEN", 2);
  ENTRIES.forEach((e, i) => {
    r.cursor = i; r.read++;
    if (e.b === 31) { r.tones[i] = "done"; r.result.push(`${PEOPLE[e.row].name}, ${e.a}`); } else r.tones[i] = "dim";
    if (i === 3 || i === ENTRIES.length - 1) r.frame(i === ENTRIES.length - 1 ? "FULL SCAN" : "SCAN", "change",
      i === ENTRIES.length - 1
        ? `Every one of the ${ENTRIES.length} entries had to be read to find ${r.result.length}. The index did not help. This is the left-prefix rule: an index on (city, age) serves queries on city, or on city and age, but not on age alone.`
        : "So the database reads the entries one by one from the top, checking each age.",
      `${r.read} OF ${ENTRIES.length} ENTRIES READ`, 3);
  });
  return r.frames;
}

function buildCovering(): Frame[] {
  const r = new ScanRecorder("table rows fetched");
  r.frame("READY", "idle",
    "An index entry holds only the indexed columns and a pointer. The rest of the row lives in the table, in no particular order. Following a pointer there costs a separate read each time.",
    "INDEX ON (city, age) · TABLE BELOW", undefined, "idle");

  const scan = (sql: string, covering: boolean) => {
    r.reset(sql, !covering);
    r.frame("QUERY", "live", covering
      ? "Now ask only for ages in Lima. City and age are both in the index itself."
      : "Everyone's name in Lima. The index can find the Lima entries, but names are not in the index.", sql.replace("SELECT ", "").toUpperCase().slice(0, 44), 0);
    const start = ENTRIES.findIndex((e) => e.a === "Lima");
    ENTRIES.forEach((_, i) => { if (i < start) r.tones[i] = "dim"; });
    for (let i = start; i < ENTRIES.length && ENTRIES[i].a === "Lima"; i++) {
      const e = ENTRIES[i];
      r.cursor = i; r.read++; r.tones[i] = "live";
      if (covering) {
        r.tones[i] = "done"; r.result.push(String(e.b));
        r.frame("INDEX ONLY", "done", `Entry (Lima, ${e.b}): the answer, ${e.b}, is right here. No need to visit the table.`, `AGE ${e.b} · FROM THE INDEX`, 2);
      } else {
        r.fetched++; r.heapTones = r.heapTones.map((t) => (t === "live" ? "idle" : t)); r.heapTones[e.row] = "live";
        r.result.push(PEOPLE[e.row].name);
        r.frame("FETCH ROW", "change", `Entry (Lima, ${e.b}) points at row ${e.row + 1} of the table. Go and read that row to get the name: ${PEOPLE[e.row].name}. The rows are scattered, so each one is its own trip.`, `FETCH ROW ${e.row + 1} → ${PEOPLE[e.row].name}`, 1);
        r.tones[i] = "done";
      }
    }
    r.cursor = null;
    r.frame(covering ? "COVERED" : "DONE", covering ? "done" : "live", covering
      ? `${r.result.length} answers with no table reads at all. When an index contains every column a query needs it is called a covering index, and the query an index-only scan. It is one of the cheapest big speed-ups there is.`
      : `${r.result.length} names, at the cost of ${r.fetched} extra reads into the table. With thousands of matches those trips dominate the query.`,
      covering ? `${r.result.length} ROWS · 0 TABLE READS` : `${r.result.length} ROWS · ${r.fetched} TABLE READS`, covering ? 3 : 1);
  };
  scan("SELECT name FROM people WHERE city = 'Lima'", false);
  scan("SELECT age FROM people WHERE city = 'Lima'", true);
  return r.frames;
}

export const queryLessons: Lesson[] = [
  {
    slug: "nested-loop-join", module: "queries", title: "Nested loop join",
    question: "How does a database match up rows from two tables?",
    subject: "nested loop join",
    pseudocode: ["for each customer:", "  for each order:", "    same customer? → output", "cost: customers × orders"],
    build: buildNestedLoop,
  },
  {
    slug: "hash-join", module: "queries", title: "Hash join",
    question: "How can the same join be done without comparing everything with everything?",
    subject: "hash join · build, then probe",
    pseudocode: ["build: file customers by id", "probe: look up each order's id", "cost: customers + orders"],
    build: buildHashJoin,
  },
  {
    slug: "composite-index", module: "queries", title: "Two-column index",
    question: "Why does an index on (city, age) help some queries and not others?",
    subject: "composite index · sorted by city, then age",
    pseudocode: ["WHERE city = …  → seek, scan", "  stop at the next city", "WHERE age = …   → cannot seek", "  read every entry"],
    build: buildComposite,
  },
  {
    slug: "covering-index", module: "queries", title: "Covering index",
    question: "When can a query be answered from the index alone?",
    subject: "index scan · index-only scan",
    pseudocode: ["seek to the first match", "column not in index? fetch row", "all columns in index? done", "→ index-only scan"],
    build: buildCovering,
  },
];
