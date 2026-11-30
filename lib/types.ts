/**
 * Contracts shared by every lesson.
 *
 * A lesson simulates one database mechanism once and records a list of frames. The screen is
 * a pure function of the current frame, so play, pause, step and scrub need no extra logic.
 */

/** How lit something is. Maps to the style's four states (plus dimmed, for "ruled out"). */
export type Tone = "idle" | "live" | "change" | "done" | "dim";

export type ModuleId = "indexes" | "queries" | "transactions" | "recovery" | "replication";

// ---------------------------------------------------------------- B+ tree picture

export interface TreeNodeView {
  /** page number: a node of the tree is one page on disk */
  id: number;
  leaf: boolean;
  keys: number[];
  /** child page ids, left to right (internal pages only) */
  children: number[];
  /** next leaf in key order (leaf pages only) */
  next: number | null;
  /** 0 = root */
  depth: number;
  /** horizontal centre, 0..1 across the picture */
  x: number;
}

export interface TreeView {
  kind: "tree";
  nodes: TreeNodeView[];
  root: number;
  /** number of levels */
  height: number;
  /** most keys a page holds; one more is an overflow */
  capacity: number;
  nodeTone: Record<number, Tone>;
  /** key cells, addressed "pageId:index" */
  keyTone: Record<string, Tone>;
  /** parent→child pointers, addressed "parentId>childId" */
  edgeTone: Record<string, Tone>;
  /** leaf→next-leaf links, addressed "fromId>toId" */
  chainTone: Record<string, Tone>;
  /** what the operation is looking for or placing, shown above the tree */
  probe?: { label: string; tone: Tone };
  /** rows collected so far (range scans), shown in the strip under the tree */
  result?: { label: string; keys: number[] };
}

// ---------------------------------------------------------------- transactions picture

export type TxnState = "idle" | "active" | "waiting" | "committed" | "aborted";

export interface TxnOp {
  /** which column of the timeline */
  slot: number;
  text: string;
  tone: Tone;
}

export interface TxnLane {
  id: string;
  /** what this transaction is trying to do, in a few words */
  role: string;
  state: TxnState;
  ops: TxnOp[];
  /** what the transaction privately believes (a value it read earlier) */
  holds?: string;
}

export interface LockView {
  holders: { txn: string; mode: "S" | "X" }[];
  waiters: { txn: string; mode: "S" | "X" }[];
}

export interface VersionView {
  value: number;
  /** who wrote it */
  by: string;
  committed: boolean;
  /** replaced by a newer committed version */
  dead: boolean;
  /** transactions whose snapshot shows them this version */
  seenBy: string[];
  tone: Tone;
}

export interface TxnRow {
  key: string;
  label: string;
  value: number;
  tone: Tone;
  lock?: LockView;
  versions?: VersionView[];
}

export interface TxnView {
  kind: "txn";
  /** columns on the timeline */
  slots: number;
  /** the column being executed */
  now: number;
  lanes: TxnLane[];
  rows: TxnRow[];
  /** who waits for whom */
  waits: { from: string; to: string }[];
  /** the waits form a loop */
  cycle: boolean;
  probe?: { label: string; tone: Tone };
}

// ---------------------------------------------------------------- recovery picture

export interface PageBox {
  id: string;
  value: number;
  /** LSN of the last log record applied to this copy of the page */
  lsn: number;
  dirty?: boolean;
  tone: Tone;
}

export interface LogRecView {
  lsn: number;
  txn: string;
  text: string;
  kind: "update" | "commit" | "undo" | "abort";
  /** on disk (survives a crash) or still only in memory */
  durable: boolean;
  tone: Tone;
}

export type RecoveryPhase = "running" | "crashed" | "analysis" | "redo" | "undo" | "recovered";

export interface RecoveryView {
  kind: "recovery";
  /** false after a crash: memory is gone */
  alive: boolean;
  memory: PageBox[];
  disk: PageBox[];
  log: LogRecView[];
  /** the record recovery is looking at */
  cursor: number | null;
  phase: RecoveryPhase;
  txns: { id: string; state: "active" | "committed" | "winner" | "loser" | "rolled back"; tone: Tone }[];
  probe?: { label: string; tone: Tone };
}

// ---------------------------------------------------------------- join picture

export interface JoinRow {
  /** the join key */
  key: number;
  text: string;
  tone: Tone;
}

export interface JoinView {
  kind: "join";
  algo: "nested loop" | "hash";
  /** the table read once (customers) */
  outer: { name: string; rows: JoinRow[]; cursor: number | null };
  /** the table searched for matches (orders) */
  inner: { name: string; rows: JoinRow[]; cursor: number | null };
  /** hash join only: key → the outer rows filed under it */
  buckets?: { key: number; rows: string[]; tone: Tone }[];
  output: string[];
  probe?: { label: string; tone: Tone };
}

// ---------------------------------------------------------------- index scan picture

export interface IndexEntry {
  /** first column of the index */
  a: string;
  /** second column */
  b: number;
  /** which table row it points at */
  row: number;
  tone: Tone;
}

export interface HeapRow {
  row: number;
  text: string;
  tone: Tone;
}

export interface ScanView {
  kind: "scan";
  indexName: string;
  /** entries in index order: sorted by a, then by b */
  entries: IndexEntry[];
  /** table rows in the order they were inserted, two to a page */
  heap: HeapRow[];
  /** where the scan is in the index */
  cursor: number | null;
  /** did this query have to visit the table at all? */
  usesHeap: boolean;
  result: string[];
  probe?: { label: string; tone: Tone };
}

// ---------------------------------------------------------------- replication picture

export interface ReplNode {
  id: string;
  role: "leader" | "follower" | "down";
  /** values of x in the order this node applied them */
  log: number[];
  tone: Tone;
  /** a message on its way to this node */
  incoming?: { text: string; tone: Tone };
  /** a short remark under the node */
  remark?: string;
}

export interface ReplView {
  kind: "repl";
  mode: "asynchronous" | "synchronous";
  nodes: ReplNode[];
  client: { text: string; tone: Tone; to?: string };
  probe?: { label: string; tone: Tone };
}

export type StageView = TreeView | TxnView | RecoveryView | JoinView | ScanView | ReplView;

// ---------------------------------------------------------------- frames and lessons

export interface Readout {
  label: string;
  value: string | number;
  tone?: Tone;
  /** the headline readout is drawn large */
  big?: boolean;
}

export interface Frame {
  view: StageView;
  /** short operation tag: COMPARE, DESCEND, SPLIT… */
  op: string;
  tone: Tone;
  /** one plain sentence for a student: what just happened and why */
  note: string;
  /** one line on the glass summarising where things stand */
  status: { text: string; tone: Tone };
  readouts: Readout[];
  /** index into the lesson's pseudocode, when a line corresponds */
  line?: number;
}

export interface Lesson {
  slug: string;
  module: ModuleId;
  title: string;
  /** the question the lesson answers, in the student's words */
  question: string;
  /** what is on the glass, for its header line */
  subject: string;
  pseudocode: string[];
  build(): Frame[];
}
