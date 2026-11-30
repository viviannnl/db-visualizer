import type { Frame, PageBox, RecoveryView } from "@/lib/types";
import { StageFrame } from "./StageFrame";

function Pages({ pages, where }: { pages: PageBox[]; where: "memory" | "disk" }) {
  return (
    <div className="pages">
      {pages.map((p) => (
        <div key={p.id} className="store-page" data-testid={`${where}-page`} data-tone={p.tone}>
          <span className="halo" data-lit={p.tone === "live" || p.tone === "change" || p.tone === "done"} aria-hidden="true" />
          <span className="sp-name">page {p.id}</span>
          <b className="sp-value">${p.value}</b>
          <span className="sp-meta">{p.lsn === 0 ? "untouched" : `last change: record ${p.lsn}`}</span>
          {p.dirty && <span className="sp-dirty" data-testid="dirty">dirty · not on disk yet</span>}
        </div>
      ))}
    </div>
  );
}

/**
 * Recovery on the glass, as three shelves: memory (fast, erased by a crash), disk (what
 * survives), and the log, drawn as a tape that only ever grows to the right.
 */
export function RecoveryStage({ view, frame, subject, channel }: { view: RecoveryView; frame: Frame; subject: string; channel: string }) {
  const durable = view.log.filter((r) => r.durable).length;
  const strip = (
    <>
      <span className="strip-label">transactions ▸</span>
      {view.txns.length === 0 ? <span className="strip-empty">none yet</span> : view.txns.map((t) => (
        <span key={t.id} className="txn-mark phosphor" data-tone={t.tone} data-testid="txn-mark">● {t.id} {t.state}</span>
      ))}
    </>
  );

  return (
    <StageFrame frame={frame} subject={subject} channel={channel} probe={view.probe} strip={strip}>
      <div className="recovery" data-testid="recovery-stage" data-phase={view.phase}>
        <section className="shelf memory" data-alive={view.alive} data-testid="memory">
          <h3><b>memory</b><span>fast · erased if the power fails</span></h3>
          {view.alive ? <Pages pages={view.memory} where="memory" /> : <div className="lost phosphor" data-tone="change">power lost · everything here is gone</div>}
        </section>
        <section className="shelf disk" data-testid="disk">
          <h3><b>disk</b><span>slow · survives a crash</span></h3>
          <Pages pages={view.disk} where="disk" />
        </section>
        <section className="shelf log" data-testid="log">
          <h3><b>log</b><span>{view.log.length === 0 ? "empty" : `${durable} of ${view.log.length} on disk`}</span></h3>
          <div className="tape">
            {view.log.length === 0 && <span className="tape-empty">no records yet</span>}
            {view.log.map((r) => (
              <div key={r.lsn} className="rec" data-testid="rec" data-tone={r.tone} data-durable={r.durable} data-cursor={view.cursor === r.lsn || undefined}>
                <span className="halo" data-lit={view.cursor === r.lsn || r.tone === "live"} aria-hidden="true" />
                <span className="rec-lsn">{r.lsn}</span>
                <span className="rec-txn">{r.txn}{r.kind === "undo" ? " undo" : ""}</span>
                <b className="rec-text">{r.text}</b>
                <span className="rec-where">{r.durable ? "on disk" : "in memory"}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </StageFrame>
  );
}
