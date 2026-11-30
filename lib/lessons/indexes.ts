import { BPlusTree, edge, keyAt, snapshot, type BNode, type Marks } from "../btree";
import type { Frame, Lesson, Readout, Tone } from "../types";

/** Order numbers already in the `orders` table when a lesson starts. */
const ORDERS = [5, 12, 18, 23, 31, 37, 42, 48, 55, 61, 67, 74];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Collects frames; each call freezes the tree as it is at that moment. */
class Recorder {
  frames: Frame[] = [];
  constructor(private tree: BPlusTree, private readouts: () => Readout[]) {}
  add(op: string, tone: Tone, note: string, status: string, marks: Marks = {}, line?: number, statusTone: Tone = tone) {
    this.frames.push({ view: snapshot(this.tree, marks), op, tone, note, status: { text: status, tone: statusTone }, readouts: this.readouts(), line });
  }
}

/** Marks for "everything on this path so far is lit". */
function pathMarks(path: BNode[], upTo: number, tone: Tone = "live"): Required<Pick<Marks, "nodes" | "edges" | "keys">> {
  const nodes: Record<number, Tone> = {}, edges: Record<string, Tone> = {};
  for (let i = 0; i <= upTo; i++) {
    nodes[path[i].id] = tone;
    if (i > 0) edges[edge(path[i - 1], path[i])] = tone;
  }
  return { nodes, edges, keys: {} };
}

/** "37 ≤ 42 < 55", "42 < 12", "42 ≥ 67": where a key falls among a page's separators. */
function bracket(node: BNode, key: number, i: number): string {
  const lo = node.keys[i - 1], hi = node.keys[i];
  if (lo === undefined) return `${key} < ${hi}`;
  if (hi === undefined) return `${key} ≥ ${lo}`;
  return `${lo} ≤ ${key} < ${hi}`;
}

// ---------------------------------------------------------------- 1. search

function buildSearch(): Frame[] {
  const tree = BPlusTree.from(ORDERS);
  let pages = 0, comparisons = 0;
  const rec = new Recorder(tree, () => [
    { label: "pages read", value: pages, big: true, tone: "live" },
    { label: "comparisons", value: comparisons },
    { label: "tree height", value: tree.height },
    { label: "rows indexed", value: tree.size },
  ]);

  rec.add("READY", "idle",
    `The orders table has ${tree.size} rows, indexed by order number. Each box is one page on disk; the bottom row of pages holds every key, in order.`,
    "INDEX ON orders(id) · IDLE", {}, undefined, "idle");

  const search = (key: number) => {
    pages = 0; comparisons = 0;
    const probe = { label: `SELECT * FROM orders WHERE id = ${key}`, tone: "live" as Tone };
    rec.add("QUERY", "live",
      `Find order ${key}. Without an index the database would read every row until it found it. With one, it starts at the top page.`,
      `SEARCH ${key} · START AT ROOT`, { probe }, 0);

    const path = tree.path(key);
    path.forEach((node, depth) => {
      pages++;
      const m = pathMarks(path, depth);
      if (!node.leaf) {
        rec.add("READ PAGE", "live",
          `Read page P${node.id}. An inner page holds no rows, only signposts: keys that say which way to go.`,
          `SEARCH ${key} · READING P${node.id}`, { ...m, probe }, 1);
        const i = BPlusTree.childIndex(node, key);
        comparisons += Math.min(i + 1, node.keys.length);
        const keys: Record<string, Tone> = {};
        node.keys.forEach((_, k) => { keys[keyAt(node, k)] = k === i - 1 || k === i ? "live" : "dim"; });
        rec.add("COMPARE", "live",
          `${bracket(node, key, i)}, so order ${key} can only be under pointer ${i + 1} of this page. Every other branch is ruled out without being read.`,
          `SEARCH ${key} · ${bracket(node, key, i)}`, { ...m, keys, probe }, 2);
        const next = pathMarks(path, depth + 1);
        next.nodes[path[depth + 1].id] = "idle";
        rec.add("DESCEND", "live",
          `Follow that pointer down to page P${path[depth + 1].id}.`,
          `SEARCH ${key} · DOWN TO P${path[depth + 1].id}`, { ...next, probe }, 3);
      } else {
        rec.add("READ PAGE", "live",
          `Read leaf page P${node.id}. Leaves hold the real keys, each pointing at its row in the table.`,
          `SEARCH ${key} · READING LEAF P${node.id}`, { ...m, probe }, 4);
        const at = node.keys.indexOf(key);
        comparisons += at === -1 ? node.keys.length : at + 1;
        const keys: Record<string, Tone> = {};
        node.keys.forEach((_, k) => { keys[keyAt(node, k)] = at === -1 ? "dim" : k === at ? "done" : k < at ? "dim" : "idle"; });
        if (at !== -1) {
          rec.add("FOUND", "done",
            `Found order ${key} after reading ${plural(pages, "page")}. A table of a million rows would need about four: each level multiplies how many rows one page can reach.`,
            `FOUND ${key} · ${plural(pages, "PAGE READ")}`, { ...m, nodes: { ...m.nodes, [node.id]: "done" }, keys, probe: { ...probe, tone: "done" } }, 5);
        } else {
          rec.add("NOT FOUND", "change",
            `Order ${key} would have to be in this leaf, and it is not. So it does not exist, and the database knows that after ${plural(pages, "page read")}, without touching the table.`,
            `${key} NOT FOUND · ${plural(pages, "PAGE READ")}`, { ...m, nodes: { ...m.nodes, [node.id]: "change" }, keys, probe: { ...probe, tone: "change" } }, 6);
        }
      }
    });
  };

  search(42);
  search(50);
  return rec.frames;
}

// ---------------------------------------------------------------- 2. insert and split

function buildInsert(): Frame[] {
  const tree = new BPlusTree(3);
  const rec = new Recorder(tree, () => [
    { label: "tree height", value: tree.height, big: true, tone: "live" },
    { label: "rows indexed", value: tree.size },
    { label: "pages", value: tree.pages },
    { label: "splits", value: tree.splits, tone: tree.splits ? "change" : "idle" },
  ]);

  rec.add("READY", "idle",
    "An empty index is a single empty leaf page. In this lesson a page holds at most 3 keys, so you can watch it fill up quickly. Real pages hold hundreds.",
    "EMPTY INDEX · 1 PAGE", {}, undefined, "idle");

  for (const key of [10, 20, 30, 40, 25, 35, 50, 60, 45, 55, 65]) {
    const probe = { label: `INSERT INTO orders (id) VALUES (${key})`, tone: "live" as Tone };
    const path = tree.path(key);
    const leaf = path.at(-1)!;
    if (path.length > 1) {
      rec.add("FIND LEAF", "live",
        `Insert order ${key}. First find the leaf it belongs in, exactly as a search would: down from the root to page P${leaf.id}.`,
        `INSERT ${key} · LEAF P${leaf.id}`, { ...pathMarks(path, path.length - 1), probe }, 0);
    }
    tree.place(key);
    const at = leaf.keys.indexOf(key);
    const fits = !tree.overflowing(leaf);
    rec.add("WRITE", fits ? "live" : "change",
      fits
        ? `Order ${key} goes into page P${leaf.id}, kept in sorted order. There was room, so that is the whole insert.`
        : `Order ${key} goes into page P${leaf.id}, but the page now holds ${leaf.keys.length} keys and has room for only ${tree.capacity}. It has to split.`,
      fits ? `INSERT ${key} · WRITTEN TO P${leaf.id}` : `INSERT ${key} · P${leaf.id} OVERFLOWS`,
      { nodes: { [leaf.id]: fits ? "live" : "change" }, keys: { [keyAt(leaf, at)]: fits ? "done" : "change" }, probe }, fits ? 1 : 2);

    let node: BNode | null = leaf;
    while (node && tree.overflowing(node)) {
      const wasLeaf = node.leaf;
      const { left, right, separator, parent, newRoot } = tree.split(node);
      const sepAt = parent.keys.indexOf(separator);
      const what = wasLeaf
        ? `Split the leaf: half its keys move to a new page P${right.id}. The first key on the right, ${separator}, is copied up as the signpost between the two.`
        : `The inner page splits too. Its middle key, ${separator}, moves up, and the keys either side of it become two pages.`;
      const grew = newRoot ? ` There was no page above, so a new root P${parent.id} is created. This is the only way the tree gets taller: from the top, so every leaf stays the same distance from the root.` : "";
      rec.add(newRoot ? "NEW ROOT" : "SPLIT", "change", what + grew,
        newRoot ? `SPLIT · TREE GROWS TO HEIGHT ${tree.height}` : `SPLIT P${left.id} → P${left.id} + P${right.id}`,
        {
          nodes: { [left.id]: "change", [right.id]: "change", [parent.id]: "live" },
          keys: { [keyAt(parent, sepAt)]: "live" },
          edges: { [edge(parent, left)]: "live", [edge(parent, right)]: "live" },
          probe,
        }, wasLeaf ? 3 : 4);
      node = tree.overflowing(parent) ? parent : null;
      if (node) {
        rec.add("OVERFLOW", "change",
          `Taking that signpost pushed page P${parent.id} to ${parent.keys.length} keys, over its limit of ${tree.capacity}. The split carries on upward.`,
          `P${parent.id} OVERFLOWS`, { nodes: { [parent.id]: "change" }, probe }, 4);
      }
    }
    const home = tree.path(key).at(-1)!;
    rec.add("DONE", "done",
      `Order ${key} is in. The index holds ${plural(tree.size, "row")} on ${plural(tree.pages, "page")}, ${tree.height === 1 ? "one level" : `${tree.height} levels`} deep.`,
      `${key} INSERTED · HEIGHT ${tree.height}`, { keys: { [keyAt(home, home.keys.indexOf(key))]: "done" }, probe: { ...probe, tone: "done" } }, 5, "done");
  }
  return rec.frames;
}

// ---------------------------------------------------------------- 3. range scan

function buildRange(): Frame[] {
  const tree = BPlusTree.from([3, 8, 12, 17, 21, 26, 30, 34, 39, 43, 47, 52, 58, 63]);
  const lo = 20, hi = 45;
  let pages = 0;
  const found: number[] = [];
  const result = () => ({ label: "rows returned", keys: [...found] });
  const rec = new Recorder(tree, () => [
    { label: "rows returned", value: found.length, big: true, tone: found.length ? "done" : "idle" },
    { label: "pages read", value: pages },
    { label: "leaf pages", value: tree.leaves.length },
    { label: "rows indexed", value: tree.size },
  ]);
  const probe = { label: `SELECT * FROM orders WHERE id BETWEEN ${lo} AND ${hi}`, tone: "live" as Tone };

  rec.add("READY", "idle",
    "Look at the bottom row: each leaf page links to the next one. That chain is what makes a B+ tree good at ranges, not just single lookups.",
    "INDEX ON orders(id) · IDLE", { result: result() }, undefined, "idle");
  rec.add("QUERY", "live",
    `Find every order from ${lo} to ${hi}. The database does not search for each number in turn. It searches once, for the low end.`,
    `RANGE ${lo}–${hi} · FIND ${lo}`, { probe, result: result() }, 0);

  const path = tree.path(lo);
  for (let d = 0; d < path.length - 1; d++) {
    pages++;
    const node = path[d];
    const i = BPlusTree.childIndex(node, lo);
    const keys: Record<string, Tone> = {};
    node.keys.forEach((_, k) => { keys[keyAt(node, k)] = k === i - 1 || k === i ? "live" : "dim"; });
    rec.add("DESCEND", "live",
      `Page P${node.id}: ${bracket(node, lo, i)}, so go down pointer ${i + 1}.`,
      `RANGE · ${bracket(node, lo, i)}`, { ...pathMarks(path, d + 1), keys, probe, result: result() }, 1);
  }

  const visited: Record<number, Tone> = {};
  const chain: Record<string, Tone> = {};
  const keyTone: Record<string, Tone> = {};
  let leaf: BNode | null = path.at(-1)!;
  let stopped = false;
  while (leaf && !stopped) {
    pages++;
    visited[leaf.id] = "live";
    rec.add("READ LEAF", "live",
      `Read leaf page P${leaf.id} and go through its keys in order.`,
      `RANGE · READING LEAF P${leaf.id}`, { nodes: { ...visited }, chain: { ...chain }, keys: { ...keyTone }, probe, result: result() }, 2);
    for (let k = 0; k < leaf.keys.length; k++) {
      const key = leaf.keys[k];
      if (key < lo) { keyTone[keyAt(leaf, k)] = "dim"; continue; }
      if (key > hi) {
        keyTone[keyAt(leaf, k)] = "change";
        stopped = true;
        rec.add("STOP", "done",
          `${key} is past ${hi}. Because the leaves are in order, nothing further along can match, so the scan stops here: ${plural(found.length, "row")} from ${plural(pages, "page read")}.`,
          `${plural(found.length, "ROW")} · ${plural(pages, "PAGE READ")}`, { nodes: { ...visited }, chain: { ...chain }, keys: { ...keyTone }, probe: { ...probe, tone: "done" }, result: result() }, 4);
        break;
      }
      keyTone[keyAt(leaf, k)] = "done";
      found.push(key);
    }
    if (stopped) break;
    visited[leaf.id] = "done";
    const collected = leaf.keys.filter((k) => k >= lo && k <= hi);
    if (leaf.next) {
      chain[edge(leaf, leaf.next)] = "live";
      rec.add("NEXT LEAF", "live",
        `${collected.length ? `Collected ${collected.join(", ")}.` : "Nothing in range here yet."} The last key is still within range, so follow the link to the next leaf. No need to go back up to the root.`,
        `RANGE · ${plural(found.length, "ROW")} SO FAR → P${leaf.next.id}`, { nodes: { ...visited }, chain: { ...chain }, keys: { ...keyTone }, probe, result: result() }, 3);
    }
    leaf = leaf.next;
  }
  return rec.frames;
}

// ---------------------------------------------------------------- lessons

export const indexLessons: Lesson[] = [
  {
    slug: "btree-search", module: "indexes", title: "Finding one row",
    question: "How does a database find one row among millions without reading them all?",
    subject: "B+ tree · 3 keys per page",
    pseudocode: [
      "page = root",
      "while page is not a leaf:",
      "  i = first separator > key",
      "  page = page.child[i]",
      "scan the leaf for key",
      "  found → return its row",
      "  absent → no such row",
    ],
    build: buildSearch,
  },
  {
    slug: "btree-insert", module: "indexes", title: "Growing the tree",
    question: "What happens to the index when rows are added, and why does it stay balanced?",
    subject: "B+ tree · 3 keys per page",
    pseudocode: [
      "leaf = find leaf for key",
      "put key in leaf, in order",
      "if leaf holds more than 3 keys:",
      "  split leaf, copy middle key up",
      "  parent too full? split it too",
      "done",
    ],
    build: buildInsert,
  },
  {
    slug: "btree-range", module: "indexes", title: "Scanning a range",
    question: "Why is an index also fast for BETWEEN, ORDER BY and >, not just equals?",
    subject: "B+ tree · linked leaves",
    pseudocode: [
      "leaf = find leaf for low end",
      "  (one descent from the root)",
      "for each key in leaf, in order:",
      "  in range → emit, then leaf.next",
      "  past high end → stop",
    ],
    build: buildRange,
  },
];
