import type { ReactNode } from "react";
import type { Frame, Tone } from "@/lib/types";

/**
 * What every lesson's glass has in common: a header line, the numbers to watch (one large),
 * a coloured status line, the statement being run, then the lesson's own picture and a strip.
 */
export function StageFrame({ frame, subject, channel, probe, strip, children }: {
  frame: Frame; subject: string; channel: string; probe?: { label: string; tone: Tone }; strip: ReactNode; children: ReactNode;
}) {
  const big = frame.readouts.find((r) => r.big)!;
  const small = frame.readouts.filter((r) => !r.big);
  const long = String(big.value).length > 3;
  return (
    <div className="stage mono">
      <div className="glass-head">
        <span className="phosphor-text head-left"><span className="led led-pulse" data-tone="idle" aria-hidden="true" />{subject}</span>
        <span className="head-right">{channel}</span>
      </div>
      <div className="glass-body">
        <aside className="readouts" data-testid="readouts">
          <div className="readout-label">{big.label}</div>
          <div className={`readout headline ${long ? "long" : ""}`} data-tone={big.tone ?? "live"} data-testid="headline">{big.value}</div>
          <dl className="readout-rows">
            {small.map((r) => (
              <div key={r.label}><dt>{r.label}</dt><dd className="phosphor" data-tone={r.tone ?? "idle"}>{r.value}</dd></div>
            ))}
          </dl>
          <div className="status phosphor" data-tone={frame.status.tone} data-testid="status">● {frame.status.text}</div>
        </aside>
        <div className="picture-col">
          <div className="probe" data-tone={probe?.tone ?? "dim"} data-testid="probe">
            {probe ? <><span className="probe-mark">▸</span>{probe.label}</> : <span className="probe-idle">waiting for a query</span>}
          </div>
          {children}
          <div className="strip" data-testid="strip">{strip}</div>
        </div>
      </div>
    </div>
  );
}
