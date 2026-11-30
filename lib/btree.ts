import type { Tone, TreeNodeView, TreeView } from "./types";

/**
 * A small B+ tree, the index structure nearly every relational database uses.
 *
 * - Every node is one page. Internal pages hold separator keys and child pointers; leaf pages
 *   hold the keys themselves (each standing for a row) and a link to the next leaf.
 * - A page holds at most `capacity` keys. One more and it splits in two.
 * - All leaves are at the same depth, so every lookup costs the same number of page reads.
 *
 * Kept deliberately tiny (capacity 3) so that splits happen after a handful of inserts.
 */
export interface BNode {
  id: number;
  leaf: boolean;
  keys: number[];
  children: BNode[];
  next: BNode | null;
}

export class BPlusTree {
  root: BNode;
  private nextId = 1;
  splits = 0;

  constructor(readonly capacity = 3) {
    this.root = this.page(true);
  }

  private page(leaf: boolean): BNode {
    return { id: this.nextId++, leaf, keys: [], children: [], next: null };
  }

  /** Which child of an internal page covers `key`: the first separator greater than it. */
  static childIndex(node: BNode, key: number): number {
    let i = 0;
    while (i < node.keys.length && key >= node.keys[i]) i++;
    return i;
  }

  /** Root-to-leaf path for `key`. */
  path(key: number): BNode[] {
    const out = [this.root];
    let n = this.root;
    while (!n.leaf) {
      n = n.children[BPlusTree.childIndex(n, key)];
      out.push(n);
    }
    return out;
  }

  has(key: number): boolean {
    return this.path(key).at(-1)!.keys.includes(key);
  }

  get height(): number {
    let h = 1;
    for (let n = this.root; !n.leaf; n = n.children[0]) h++;
    return h;
  }

  get leaves(): BNode[] {
    let n = this.root;
    while (!n.leaf) n = n.children[0];
    const out: BNode[] = [];
    for (let l: BNode | null = n; l; l = l.next) out.push(l);
    return out;
  }

  get size(): number {
    return this.leaves.reduce((s, l) => s + l.keys.length, 0);
  }

  get pages(): number {
    const walk = (n: BNode): number => 1 + n.children.reduce((s, c) => s + walk(c), 0);
    return walk(this.root);
  }

  /** Put `key` into its leaf in sorted position, without splitting. Returns the leaf. */
  place(key: number): BNode {
    const leaf = this.path(key).at(-1)!;
    const at = leaf.keys.findIndex((k) => k > key);
    leaf.keys.splice(at === -1 ? leaf.keys.length : at, 0, key);
    return leaf;
  }

  overflowing(node: BNode): boolean {
    return node.keys.length > this.capacity;
  }

  parentOf(node: BNode): BNode | null {
    const find = (n: BNode): BNode | null => {
      if (n.leaf) return null;
      if (n.children.includes(node)) return n;
      for (const c of n.children) {
        const hit = find(c);
        if (hit) return hit;
      }
      return null;
    };
    return find(this.root);
  }

  /**
   * Split an overflowing page in two and hand a separator to its parent.
   * A leaf *copies* its first right-hand key up (the key must stay in the leaf, where rows live);
   * an internal page *moves* its middle key up. Splitting the root adds a level.
   */
  split(node: BNode): { left: BNode; right: BNode; separator: number; parent: BNode; newRoot: boolean } {
    const right = this.page(node.leaf);
    let separator: number;
    if (node.leaf) {
      const mid = Math.ceil(node.keys.length / 2);
      right.keys = node.keys.splice(mid);
      separator = right.keys[0];
      right.next = node.next;
      node.next = right;
    } else {
      const mid = Math.floor(node.keys.length / 2);
      separator = node.keys[mid];
      right.keys = node.keys.splice(mid + 1);
      node.keys.pop();
      right.children = node.children.splice(mid + 1);
    }
    let parent = this.parentOf(node);
    let newRoot = false;
    if (!parent) {
      parent = this.page(false);
      parent.children = [node];
      this.root = parent;
      newRoot = true;
    }
    const at = parent.children.indexOf(node);
    parent.keys.splice(at, 0, separator);
    parent.children.splice(at + 1, 0, right);
    this.splits++;
    return { left: node, right, separator, parent, newRoot };
  }

  /** Insert with all the splitting it causes (used to prepare a tree; lessons step through it instead). */
  insert(key: number): void {
    let node: BNode | null = this.place(key);
    while (node && this.overflowing(node)) node = this.split(node).parent;
  }

  static from(keys: number[], capacity = 3): BPlusTree {
    const t = new BPlusTree(capacity);
    for (const k of keys) t.insert(k);
    return t;
  }
}

// ---------------------------------------------------------------- picture

export interface Marks {
  nodes?: Record<number, Tone>;
  keys?: Record<string, Tone>;
  edges?: Record<string, Tone>;
  chain?: Record<string, Tone>;
  probe?: TreeView["probe"];
  result?: TreeView["result"];
}

/** Freeze the tree as a picture: an immutable copy with a position for every page. */
export function snapshot(tree: BPlusTree, marks: Marks = {}): TreeView {
  const nodes: TreeNodeView[] = [];
  const leaves = tree.leaves;
  const xOfLeaf = new Map(leaves.map((l, i) => [l.id, (i + 0.5) / leaves.length]));
  const walk = (n: BNode, depth: number): number => {
    // a parent sits over the middle of its children
    const xs = n.children.map((c) => walk(c, depth + 1));
    const x = n.leaf ? xOfLeaf.get(n.id)! : (xs[0] + xs[xs.length - 1]) / 2;
    nodes.push({ id: n.id, leaf: n.leaf, keys: [...n.keys], children: n.children.map((c) => c.id), next: n.next?.id ?? null, depth, x });
    return x;
  };
  walk(tree.root, 0);
  nodes.sort((a, b) => a.depth - b.depth || a.x - b.x);
  return {
    kind: "tree", nodes, root: tree.root.id, height: tree.height, capacity: tree.capacity,
    nodeTone: marks.nodes ?? {}, keyTone: marks.keys ?? {}, edgeTone: marks.edges ?? {}, chainTone: marks.chain ?? {},
    probe: marks.probe, result: marks.result,
  };
}

export const keyAt = (node: BNode | { id: number }, i: number) => `${node.id}:${i}`;
export const edge = (a: { id: number }, b: { id: number }) => `${a.id}>${b.id}`;
