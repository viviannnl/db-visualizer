import type { Frame, Tone, TxnState, TxnView } from "@/lib/types";
import { StageFrame } from "./StageFrame";

const STATE_TONE: Record<TxnState, Tone> = { idle: "dim", active: "idle", waiting: "change", committed: "done", aborted: "change" };
const STATE_WORD: Record<TxnState, string> = { idle: "not started", active: "running", waiting: "waiting", committed: "committed", aborted: "rolled back" };

/**
 * Transactions on the glass: each one is a horizontal timeline, time runs left to right in
 * columns, and under them sits the data they share, with its lock or its chain of versions.
 */
export function TxnStage({ view, frame, subject, channel }: { view: TxnView; frame: Frame; subject: string; channel: string }) {
  const cols = { gridTemplateColumns: `repeat(${view.slots}, minmax(0, 1fr))` };
  const strip = (
    <>
      <span className="strip-label">who waits for whom ▸</span>
      {view.waits.length === 0 ? <span className="strip-empty">nobody is waiting</span> : (
        <>
          {view.waits.map((w) => <span key={`${w.from}${w.to}`} className="wait-edge phosphor" data-tone="change" data-testid="wait-edge">{w.from} → {w.to}</span>)}
          {view.cycle && <span className="loop" data-testid="loop">↻ a loop: deadlock</span>}
        </>
      )}
    </>
  );

  return (
    <StageFrame frame={frame} subject={subject} channel={channel} probe={view.probe} strip={strip}>
      <div className="txn" data-testid="txn-stage">
        <div className="lanes">
          {view.lanes.map((lane) => (
            <div key={lane.id} className="lane" data-testid="lane" data-state={lane.state} data-tone={STATE_TONE[lane.state]}>
              <div className="lane-id">
                <b className="phosphor" data-tone={STATE_TONE[lane.state]}>{lane.id}</b>
                <span className="lane-role">{lane.role}</span>
                <span className="lane-state phosphor" data-tone={STATE_TONE[lane.state]}>● {STATE_WORD[lane.state]}{lane.holds && lane.state !== "committed" ? ` · ${lane.holds}` : ""}</span>
              </div>
              <div className="track" style={cols}>
                <i className="now" style={{ gridColumn: view.now + 1 }} aria-hidden="true" />
                {lane.ops.map((op) => (
                  <span key={op.slot} className="op-cell" data-testid="op" data-tone={op.tone} style={{ gridColumn: op.slot + 1 }}>
                    <span className="halo" data-lit={op.slot === view.now} aria-hidden="true" />{op.text}
                  </span>
                ))}
              </div>
            </div>
          ))}
          <div className="lane axis" aria-hidden="true">
            <div className="lane-id"><span className="lane-role">time →</span></div>
            <div className="track" style={cols}>{Array.from({ length: view.slots }, (_, i) => <span key={i} className="tick" data-now={i === view.now || undefined}>{i + 1}</span>)}</div>
          </div>
        </div>

        <div className="table" data-testid="rows">
          {view.rows.map((row) => (
            <div key={row.key} className="data-row" data-testid="row" data-tone={row.tone}>
              <div className="row-name"><span>{row.label}</span><b className="readout row-value" data-tone={row.tone === "idle" ? "idle" : row.tone}>${row.value}</b></div>
              {row.versions ? (
                <div className="versions" data-testid="versions">
                  {row.versions.map((v, i) => (
                    <div key={i} className="version" data-tone={v.tone} data-dead={v.dead || undefined}>
                      <span className="halo" data-lit={v.tone === "live" || v.tone === "change" || v.tone === "done"} aria-hidden="true" />
                      <b>${v.value}</b>
                      <span className="v-by">{v.by === "T0" ? "original" : `written by ${v.by}`}{v.committed ? "" : " · not committed"}</span>
                      <span className="v-seen">{v.seenBy.length ? `seen by ${v.seenBy.join(", ")}` : v.dead ? "nobody sees it" : v.committed ? "for new readers" : "invisible to others"}</span>
                    </div>
                  ))}
                </div>
              ) : row.lock ? (
                <div className="lock" data-testid="lock">
                  {row.lock.holders.length === 0 ? <span className="lock-free">unlocked</span> : row.lock.holders.map((h) => (
                    <span key={h.txn} className="lock-held" data-tone="live">{h.mode === "X" ? "exclusive" : "shared"} lock · {h.txn}</span>
                  ))}
                  {row.lock.waiters.map((w) => <span key={w.txn} className="lock-wait phosphor" data-tone="change">⧖ {w.txn} queued</span>)}
                </div>
              ) : (
                <div className="lock"><span className="lock-free">no locks in use</span></div>
              )}
            </div>
          ))}
        </div>
      </div>
    </StageFrame>
  );
}
