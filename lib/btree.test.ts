import { describe, expect, it } from "vitest";
import { BPlusTree, snapshot, type BNode } from "./btree";
import { lessons } from "./course";
import type { TreeView } from "./types";

/** Every rule a B+ tree must keep, checked on the whole tree. */
function check(tree: BPlusTree) {
  const depths = new Set<number>();
  const walk = (n: BNode, depth: number, lo: number, hi: number) => {
    expect(n.keys.length).toBeLessThanOrEqual(tree.capacity);
    expect([...n.keys].sort((a, b) => a - b)).toEqual(n.keys);
    for (const k of n.keys) { expect(k).toBeGreaterThanOrEqual(lo); expect(k).toBeLessThan(hi); }
    if (n.leaf) { depths.add(depth); expect(n.children).toEqual([]); return; }
    expect(n.children.length).toBe(n.keys.length + 1);
    n.children.forEach((c, i) => walk(c, depth + 1, i === 0 ? lo : n.keys[i - 1], i === n.keys.length ? hi : n.keys[i]));
  };
  walk(tree.root, 0, -Infinity, Infinity);
  expect(depths.size).toBe(1); // all leaves at the same depth
  const chain = tree.leaves.flatMap((l) => l.keys);
  expect(chain).toEqual([...chain].sort((a, b) => a - b)); // the leaf chain is the keys in order
  return chain;
}

const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

describe("B+ tree", () => {
  it("an empty tree is one empty leaf", () => {
    const t = new BPlusTree();
    expect([t.height, t.size, t.pages]).toEqual([1, 0, 1]);
  });

  it("keeps every invariant while keys arrive in order, reversed and shuffled", () => {
    const asc = Array.from({ length: 60 }, (_, i) => i * 3 + 1);
    const r = rng(7);
    const shuffled = [...asc].sort(() => r() - 0.5);
    for (const keys of [asc, [...asc].reverse(), shuffled]) {
      const t = new BPlusTree(3);
      keys.forEach((k, i) => { t.insert(k); expect(check(t)).toHaveLength(i + 1); });
      expect(check(t)).toEqual(asc);
      for (const k of asc) expect(t.has(k)).toBe(true);
      for (const k of [0, 2, 500]) expect(t.has(k)).toBe(false);
    }
  });

  it.each([2, 3, 4, 7])("holds for capacity %i", (cap) => {
    const r = rng(cap);
    const t = new BPlusTree(cap);
    const keys = Array.from({ length: 80 }, (_, i) => i).sort(() => r() - 0.5);
    for (const k of keys) t.insert(k);
    expect(check(t)).toEqual(Array.from({ length: 80 }, (_, i) => i));
  });

  it("only grows taller by splitting the root", () => {
    const t = new BPlusTree(3);
    let last = 1;
    for (let k = 1; k <= 40; k++) {
      const root = t.root;
      t.insert(k);
      if (t.height !== last) { expect(t.height).toBe(last + 1); expect(t.root).not.toBe(root); last = t.height; }
    }
    expect(last).toBeGreaterThan(2);
  });

  it("a leaf split copies its separator up; an inner split moves it", () => {
    const t = BPlusTree.from([10, 20, 30]);
    const leaf = t.place(40);
    const s = t.split(leaf);
    expect(s.right.keys[0]).toBe(s.separator); // still in the leaf
    expect(s.parent.keys).toContain(s.separator);
    const big = BPlusTree.from(Array.from({ length: 30 }, (_, i) => i));
    const inner = big.root.children[0];
    if (!inner.leaf) for (const k of inner.keys) expect(big.root.keys).not.toContain(k);
  });

  it("a snapshot is a frozen copy with every page placed", () => {
    const t = BPlusTree.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const before = snapshot(t);
    t.insert(9);
    expect(before.nodes.flatMap((n) => (n.leaf ? n.keys : []))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    for (const n of before.nodes) { expect(n.x).toBeGreaterThan(0); expect(n.x).toBeLessThan(1); }
    const leaves = before.nodes.filter((n) => n.leaf);
    expect(leaves.map((l) => l.x)).toEqual([...leaves.map((l) => l.x)].sort((a, b) => a - b));
  });
});

describe("lessons", () => {
  it.each(lessons.map((l) => [l.slug, l] as const))("%s: every frame is complete and explains itself", (_, lesson) => {
    const frames = lesson.build();
    expect(frames.length).toBeGreaterThan(5);
    for (const f of frames) {
      expect(f.note.length).toBeGreaterThan(20);
      expect(f.op).toMatch(/^[A-Z0-9 ,-]+$/);
      expect(f.status.text.length).toBeGreaterThan(3);
      expect(f.readouts.filter((r) => r.big)).toHaveLength(1);
      if (f.line !== undefined) expect(lesson.pseudocode[f.line]).toBeDefined();
      if (f.view.kind !== "tree") continue;
      const v = f.view as TreeView;
      const ids = new Set(v.nodes.map((n) => n.id));
      for (const id of Object.keys(v.nodeTone)) expect(ids.has(Number(id))).toBe(true);
      for (const k of Object.keys(v.keyTone)) {
        const [id, i] = k.split(":").map(Number);
        expect(v.nodes.find((n) => n.id === id)!.keys[i]).toBeDefined();
      }
    }
  });

  it("building a lesson twice gives the same frames", () => {
    for (const l of lessons) expect(JSON.stringify(l.build())).toBe(JSON.stringify(l.build()));
  });

  it("search: a hit and a miss both cost exactly the tree's height in page reads", () => {
    const frames = lessons.find((l) => l.slug === "btree-search")!.build();
    const pages = (op: string) => Number(frames.find((f) => f.op === op)!.readouts.find((r) => r.label === "pages read")!.value);
    const height = (frames[0].view as TreeView).height;
    expect(pages("FOUND")).toBe(height);
    expect(pages("NOT FOUND")).toBe(height);
  });

  it("insert: ends with all eleven keys in order and at least one new root", () => {
    const frames = lessons.find((l) => l.slug === "btree-insert")!.build();
    const last = frames.at(-1)!.view as TreeView;
    expect(last.nodes.filter((n) => n.leaf).flatMap((n) => n.keys)).toEqual([10, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65]);
    expect(frames.filter((f) => f.op === "NEW ROOT").length).toBeGreaterThanOrEqual(1);
    // a page is only ever over capacity mid-insert (never in a READY or DONE frame),
    // and by at most one key
    for (const f of frames) {
      const v = f.view as TreeView;
      const over = v.nodes.filter((n) => n.keys.length > v.capacity);
      if (over.length) expect(["WRITE", "OVERFLOW", "SPLIT", "NEW ROOT"]).toContain(f.op);
      for (const n of over) expect(n.keys.length).toBe(v.capacity + 1);
    }
  });

  it("range: returns exactly the keys between the bounds, in order", () => {
    const frames = lessons.find((l) => l.slug === "btree-range")!.build();
    expect((frames.at(-1)!.view as TreeView).result!.keys).toEqual([21, 26, 30, 34, 39, 43]);
    expect(frames.at(-1)!.op).toBe("STOP");
  });
});
