# Database Visualizer

Role: direct

A step-through visualizer of database internals for students. Next.js (App Router) + TypeScript,
plain CSS on the `creamy-crt` token contract (`app/tokens.css`, `app/crt.css` are the skill's
files, copied unchanged; `app/app.css` is this app's layout and names tokens only).

- Every lesson is simulated: `build()` runs the mechanism once and returns a list of frames.
  The screen is a pure function of the current frame, so play, step and scrub come free.
- Lessons are fixed (no user-typed SQL). Audience: students meeting this for the first time,
  so every frame carries one plain sentence saying what just happened and why.
- Version one: Indexes, Transactions, Recovery. Plan and ideas: `docs/brainstorm.md`.

Commands: `npm run dev`, `npm test`, `npm run build`.
After any colour change: `python3 ~/.claude/skills/creamy-crt/scripts/palette.py audit app/tokens.css`.
