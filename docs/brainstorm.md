# Database Visualizer — brainstorm

Status: built so far — Indexes, Queries, Transactions, Recovery, Replication (18 lessons). Decisions: students, simulated, fixed lessons. The rest of this file is the original brainstorm. Style: the `creamy-crt` skill (cream hardware, one CRT glass).
Same engine idea as the Algorithm Visualizer: an operation runs once and emits a trace of steps;
the screen is a pure function of the steps so far, so play, pause, step and scrub come free.

## Where the module list comes from

- CMU 15-445 (Intro to Database Systems): storage, buffer pools, hash tables and tree indexes,
  query processing and optimization, concurrency control (2PL, MVCC), logging and recovery, then
  distributed OLTP/OLAP.
- Berkeley CS 186: SQL and the relational model, disks and files, B+ trees, sorting, buffer
  management, relational algebra, transactions.
- Designing Data-Intensive Applications (1st ed.): storage and retrieval incl. LSM-trees (ch 3),
  replication (5), partitioning (6), transactions (7), consensus (9).

All three agree on the same spine, bottom to top: bytes on disk, pages in memory, indexes,
queries, transactions, recovery, then many machines.

## Modules and what each could look like on the glass

States are the skill's four: resting (amber), live (gold), changing (coral), done (green).

### 01 Storage — how rows become bytes
| Lesson | The picture | What the user watches |
|---|---|---|
| Slotted page | one 8 KB page as a tall rectangle: header, slot array growing down, tuples growing up, free space between | insert a row: a slot lights, the tuple writes in from the bottom; delete leaves a hole; compaction slides tuples together |
| Heap file | a strip of pages, each a small gauge of how full it is | a scan sweeps the strip left to right; an insert hunts for a page with room |
| Row vs column store | the same table drawn twice: rows as horizontal bands, columns as vertical ones | run `SELECT avg(price)`: the row store lights every whole row, the column store lights one column |

### 02 Buffer pool — memory is small, disk is slow
| Lesson | The picture | What the user watches |
|---|---|---|
| Fetch and pin | a fixed set of frames on the glass, the disk as a strip below it | a page request: hit (gold flash) or miss (a page rises from disk into a frame) |
| Eviction: LRU vs Clock | the frames in a ring with a clock hand; each frame has a reference bit lamp | the hand sweeps, clears bits, evicts the first cold frame; a counter shows hit rate |
| Dirty pages | frames carry a coral "dirty" mark | eviction of a dirty frame writes it down to disk first |

### 03 Indexes — finding one row without reading them all
| Lesson | The picture | What the user watches |
|---|---|---|
| B+ tree search | the tree, root at top, leaves chained along the bottom | the lookup path lights top to bottom, key comparisons shown at each node |
| B+ tree insert and split | same | a leaf overflows (coral), splits in two, a key is pushed up; sometimes the root splits and the tree grows a level |
| Range scan | same | descend once, then run along the leaf chain |
| Hash index | buckets as columns; a key drops through the hash into one | collisions stack; extendible hashing doubles the directory |
| LSM tree | memtable at top, levels of sorted files below | writes fill the memtable, it flushes to L0, compaction merges files downward; a read checks top to bottom, with Bloom filters skipping files |

### 04 Query execution — what a SELECT actually does
| Lesson | The picture | What the user watches |
|---|---|---|
| The plan tree | operators as nodes (scan, filter, join, sort, aggregate), rows as dots flowing up the edges | the iterator model: the root pulls, a row climbs through each operator |
| Nested loop join | two tables side by side, a cursor on each | the inner cursor rewinds for every outer row; a counter of comparisons climbs fast |
| Hash join | build phase fills a hash table, probe phase streams the other side through it | comparisons counter stays near linear |
| Sort-merge join | two sorted runs with two cursors | cursors advance like a zipper |
| External sort | runs on disk merged in passes | pass 0 makes sorted runs, each later pass merges them |
| Index scan vs seq scan | the table with an index beside it | the same query both ways, pages touched counted |

### 05 Query optimization — choosing among plans
| Lesson | The picture | What the user watches |
|---|---|---|
| Predicate pushdown | a plan tree before and after | the filter node slides down below the join; the row counts on the edges shrink |
| Join ordering | three tables, the candidate join orders as small trees with a cost each | the optimizer tries them; the cheapest turns green |
| Cardinality estimation | a histogram of a column, with the predicate as a shaded range | estimated vs actual rows, and what a bad estimate does to the plan |

### 06 Transactions and concurrency — many users at once
| Lesson | The picture | What the user watches |
|---|---|---|
| Anomalies | two transactions as two horizontal timelines, shared rows between them | dirty read, lost update, non-repeatable read, phantom: step through the interleaving and see the wrong value appear |
| Two-phase locking | same timelines plus a lock table | locks acquired (growing), released (shrinking); a blocked transaction waits in coral |
| Deadlock | a waits-for graph | a cycle forms and lights; the victim is aborted |
| MVCC | one row as a chain of versions, each stamped with who created and who deleted it | each transaction's snapshot shows as a line across the chain: it sees the versions below its line |
| Isolation levels | the anomalies lesson with a selector | the same interleaving under each level: which anomalies survive |

### 07 Logging and recovery — surviving a crash
| Lesson | The picture | What the user watches |
|---|---|---|
| Write-ahead log | the log as a tape growing to the right, pages in memory above, disk below | every change appends a record before the page changes; commit flushes the tape |
| Crash | a kill key on the chassis | memory blanks; only the tape and the disk survive |
| ARIES recovery | the tape replayed | analysis (find the losers), redo (replay forward, gold), undo (roll losers back, coral) |
| Checkpoints | markers on the tape | recovery starts from the last marker, not the beginning |

### 08 Distributed — more than one machine
| Lesson | The picture | What the user watches |
|---|---|---|
| Replication | a leader and followers as nodes, writes as pulses along the links | synchronous vs async: where the pulse has to arrive before "ok"; replication lag as a gap |
| Failover | same | the leader goes dark; a follower is promoted; a stale read shows up |
| Partitioning | a ring (consistent hashing) or ranges | keys land on shards; adding a node moves only its neighbours' keys |
| Two-phase commit | a coordinator and participants | prepare, votes, commit; kill the coordinator mid-way and watch everyone block |
| Raft | five nodes with term numbers | election, log replication, a partition and what each side can still do |

## Ideas that could make it more than a slideshow

- **One running example.** A small `orders` / `customers` database used in every module, so the
  row you insert in Storage is the row you look up in Indexes and lock in Transactions.
- **The stack view.** A home screen showing the layers stacked (query, plan, index, buffer pool,
  disk); one query run end to end lights each layer in turn. Each layer is also the door to
  its module.
- **Break it.** A crash key, a "kill the leader" key, a "run these two at once" key. Failure is
  where databases get interesting, and a hardware device with a red key suits it.
- **Counters that teach.** Pages read, comparisons, lock waits: the same task two ways with the
  numbers side by side (nested loop vs hash join; seq scan vs index).
- **Type a query.** A small SQL subset the user can edit, so the plan and the trace change.

## Fit with the creamy-crt skill

- Form: a **console** for the full course (it has navigation and several panels). A single
  lesson could also be embedded as a **unit**.
- New pictures the style does not have yet: a page/byte map, a ring with a clock hand, a tape,
  two parallel timelines, dots flowing through a plan tree. Bars and node graphs it already has.
- Afterglow suits this well: a row that just moved between layers, a lock just released, a log
  record just flushed.
- Headline readouts on the glass per lesson: hit rate, pages read, tree height, LSN.

## Prior art found

- PGSimCity: PostgreSQL internals as a 3D city (MVCC, B-tree page splits).
- ChenDB, QueryForge: from-scratch engines with a browser view of pages, B+ trees, WAL.
- A DEV Community LSM-tree simulator (memtable flush, compaction, Bloom filters).
- None is a step-through course across all the layers in one consistent visual language.

## Open questions

1. Audience: students learning for the first time, or engineers who use databases and want to
   see inside?
2. Scope of version one: which two or three modules first?
3. Real or modelled: simulate each mechanism in TypeScript (like the algorithm traces), or run a
   real engine in the browser (SQLite/PGlite) and visualise what it does?
4. One specific database (PostgreSQL flavoured) or generic textbook concepts?
5. Fixed lessons only, or can the user type SQL?
