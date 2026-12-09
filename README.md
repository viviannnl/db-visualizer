# Database Visualizer

Watch a database work, one step at a time. Eighteen short lessons for students, each a
simulated mechanism you can play, pause, step and scrub, with one plain sentence under the
screen saying what just happened and why.

| Module | Lessons |
|---|---|
| 01 Indexes | Finding one row · Growing the tree · Scanning a range |
| 02 Queries | Nested loop join · Hash join · Two-column index · Covering index |
| 03 Transactions | A lost update · Locking · Deadlock · Snapshots (MVCC) · Isolation levels |
| 04 Recovery | The log comes first · Crash · Redo and undo |
| 05 Replication | Leader and followers · Replication lag · Failover |

## How it works

Every lesson runs its mechanism once and records a list of frames; the screen is a pure
function of the current frame. The mechanisms are small but real:

- `lib/btree.ts`: a B+ tree with splits that carry upward.
- `lib/txn.ts`: a strict two-phase lock table with deadlock detection, and a version store for MVCC.
- `lib/wal.ts`: a write-ahead log with crash and ARIES-style recovery (analysis, redo, undo).
- `lib/lessons/`: the lessons, which drive those and narrate each step.

Lessons are fixed (no typed SQL), so each one can be checked: 101 unit tests assert things like
"every leaf is at the same depth", "locking ends at the right balance", "a crash after any step
recovers to all of every committed transfer and nothing else".

## Look

Built with the [creamy-crt](https://github.com/viviannnl/creamy-crt) skill: a cream hardware
bench with one CRT screen. `app/tokens.css` and `app/crt.css` are the skill's files, unchanged;
`app/app.css` is this app's layout. On a desktop the whole bench scales to fit the window so
nothing scrolls; narrow windows and phones scroll.

## Run

```bash
npm install
npm run dev     # http://localhost:3000
npm test
```

Next.js 15 (App Router), TypeScript, plain CSS. Ideas and the original plan: `docs/brainstorm.md`.

## Rebuild it yourself

`docs/rebuild/` has a project brief and step-by-step prompts (in Chinese) for building this app
from an empty folder with any AI coding assistant and any model.
