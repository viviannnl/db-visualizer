import type { Frame, ScanView } from "@/lib/types";
import { StageFrame } from "./StageFrame";

/**
 * An index scan on the glass: the index as one sorted row of entries (city over age), and under
 * it the table, in the order the rows happened to be inserted.
 */
export function ScanStage({ view, frame, subject, channel }: { view: ScanView; frame: Frame; subject: string; channel: string }) {
  const strip = (
    <>
      <span className="strip-label">rows returned ▸</span>
      {view.result.length === 0 ? <span className="strip-empty">none yet</span> : view.result.map((r, i) => <span key={i} className="strip-item phosphor" data-tone="done">{r}</span>)}
    </>
  );
  return (
    <StageFrame frame={frame} subject={subject} channel={channel} probe={view.probe} strip={strip}>
      <div className="scan" data-testid="scan-stage">
        <section className="shelf">
          <h3><b>index</b><span>{view.indexName} · sorted</span></h3>
          <div className="entries" data-testid="entries">
            {view.entries.map((e, i) => (
              <div key={i} className="entry" data-testid="entry" data-tone={e.tone} data-cursor={view.cursor === i || undefined} data-newgroup={i > 0 && view.entries[i - 1].a !== e.a || undefined}>
                <span className="halo" data-lit={e.tone === "live" || e.tone === "done" || e.tone === "change"} aria-hidden="true" />
                <span className="e-a">{e.a}</span><b className="e-b">{e.b}</b><span className="e-row">→ row {e.row + 1}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="shelf" data-used={view.usesHeap}>
          <h3><b>table</b><span>rows in insertion order</span></h3>
          <div className="heap" data-testid="heap">
            {view.heap.map((h) => (
              <div key={h.row} className="heap-row" data-testid="heap-row" data-tone={h.tone}>
                <span className="halo" data-lit={h.tone === "live"} aria-hidden="true" />
                <span className="h-no">{h.row + 1}</span>{h.text}
              </div>
            ))}
          </div>
        </section>
      </div>
    </StageFrame>
  );
}
