import type { Frame, JoinRow, JoinView } from "@/lib/types";
import { StageFrame } from "./StageFrame";

function Table({ name, rows, cursor, testid }: { name: string; rows: JoinRow[]; cursor: number | null; testid: string }) {
  return (
    <div className="jtable" data-testid={testid}>
      <h3>{name}</h3>
      {rows.map((r, i) => (
        <div key={i} className="jrow" data-tone={r.tone} data-cursor={cursor === i || undefined}>
          <span className="halo" data-lit={r.tone === "live" || r.tone === "done"} aria-hidden="true" />
          <i className="jcur" aria-hidden="true">{cursor === i ? "▸" : ""}</i>{r.text}
        </div>
      ))}
    </div>
  );
}

/** A join on the glass: the two tables side by side, the hash table between them when there is one, and the rows produced. */
export function JoinStage({ view, frame, subject, channel }: { view: JoinView; frame: Frame; subject: string; channel: string }) {
  const strip = (
    <>
      <span className="strip-label">how ▸</span>
      <span className="legend">{view.algo === "hash" ? "each table is read once; the hash table does the matching" : "every customer is compared with every order"}</span>
    </>
  );
  return (
    <StageFrame frame={frame} subject={subject} channel={channel} probe={view.probe} strip={strip}>
      <div className="join" data-testid="join-stage" data-algo={view.algo}>
        <Table name={view.outer.name} rows={view.outer.rows} cursor={view.outer.cursor} testid="outer" />
        {view.buckets && (
          <div className="jtable hash" data-testid="hash">
            <h3>hash table</h3>
            {view.buckets.length === 0 && <div className="jempty">empty</div>}
            {view.buckets.map((b) => (
              <div key={b.key} className="jrow bucket" data-tone={b.tone}>
                <span className="halo" data-lit={b.tone === "live" || b.tone === "done"} aria-hidden="true" />
                <b>{b.key}</b><span>→ {b.rows.join(", ")}</span>
              </div>
            ))}
          </div>
        )}
        <Table name={view.inner.name} rows={view.inner.rows} cursor={view.inner.cursor} testid="inner" />
        <div className="jtable out" data-testid="output">
          <h3>result · {view.output.length} rows</h3>
          {view.output.length === 0 && <div className="jempty">nothing yet</div>}
          <div className="jout">{view.output.map((o, i) => <div key={i} className="jrow" data-tone="done">{o}</div>)}</div>
        </div>
      </div>
    </StageFrame>
  );
}
