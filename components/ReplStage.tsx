import type { Frame, ReplNode, ReplView } from "@/lib/types";
import { StageFrame } from "./StageFrame";

function Node({ n, target }: { n: ReplNode; target: boolean }) {
  return (
    <div className="rnode" data-testid="node" data-id={n.id} data-role={n.role} data-tone={n.tone} data-target={target || undefined}>
      <span className="halo" data-lit={n.tone === "live" || n.tone === "change" || n.tone === "done"} aria-hidden="true" />
      <div className="rn-head"><b>{n.id}</b><span className="rn-role">{n.role === "down" ? "down" : n.role}</span></div>
      <div className="rn-x">x = <b>{n.log.at(-1)}</b></div>
      <div className="rn-log" aria-label={`log of ${n.id}`}>{n.log.map((v, i) => <i key={i}>{v}</i>)}</div>
      {n.remark && <div className="rn-remark">{n.remark}</div>}
    </div>
  );
}

/** Replication on the glass: the client on the left, the leader in the middle, followers on the right, with messages on the wires. */
export function ReplStage({ view, frame, subject, channel }: { view: ReplView; frame: Frame; subject: string; channel: string }) {
  const leader = view.nodes.find((n) => n.role === "leader");
  const others = view.nodes.filter((n) => n !== leader);
  const strip = (
    <>
      <span className="strip-label">each node's log ▸</span>
      {view.nodes.map((n) => <span key={n.id} className="legend phosphor" data-tone={n.role === "down" ? "change" : n.role === "leader" ? "live" : "idle"}>{n.id} [{n.log.join(", ")}]</span>)}
    </>
  );
  return (
    <StageFrame frame={frame} subject={subject} channel={channel} probe={view.probe} strip={strip}>
      <div className="repl" data-testid="repl-stage" data-mode={view.mode}>
        <div className="rcol client-col">
          <div className="rclient" data-tone={view.client.tone} data-testid="client">
            <span className="rc-name">client</span>
            <b>{view.client.text}</b>
            <span className="rc-to">{view.client.to ? `talking to ${view.client.to}` : " "}</span>
          </div>
        </div>
        <div className="rwire" data-on={view.client.to === leader?.id || undefined} data-tone={view.client.tone} aria-hidden="true" />
        <div className="rcol">
          <span className="rcap">{leader ? "leader · takes every write" : "no leader"}</span>
          {leader ? <Node n={leader} target={view.client.to === leader.id} /> : <div className="rnode ghost-node">electing …</div>}
        </div>
        <div className="rcol followers">
          <span className="rcap">followers · copy the leader</span>
          {others.map((n) => (
            <div key={n.id} className="rfollow">
              <div className="rwire" data-on={!!n.incoming || undefined} data-tone={n.incoming?.tone ?? "dim"}>
                {n.incoming && <span className="rmsg" data-testid="message">{n.incoming.text} ▸</span>}
              </div>
              <Node n={n} target={view.client.to === n.id} />
            </div>
          ))}
        </div>
      </div>
    </StageFrame>
  );
}
