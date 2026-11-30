"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { Frame, Tone, TreeNodeView, TreeView } from "@/lib/types";
import { StageFrame } from "./StageFrame";

const CELL = 40;      // width of one key cell
const PAD = 5;        // page padding round its cells
const PAGE_H = 44;

/** Which tones glow (and so leave an afterglow when they stop). */
const lit = (t: Tone | undefined) => t === "live" || t === "change" || t === "done";

const widthOf = (n: TreeNodeView) => Math.max(n.keys.length, 1) * CELL + PAD * 2;

/**
 * A B+ tree on the glass. Each box is one page: inner pages are signposts (dark cells), leaves
 * hold the rows (filled cells) and are chained left to right along the bottom.
 */
export function TreeStage({ view, frame, subject, channel }: { view: TreeView; frame: Frame; subject: string; channel: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 900, h: 360 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // rows are spread over the height; a one-level tree sits a third of the way down
  const levels = view.height;
  const top = 26, bottom = 40;
  const gap = levels > 1 ? Math.min((size.h - top - bottom - PAGE_H) / (levels - 1), 132) : 0;
  const y0 = levels > 1 ? top + (size.h - top - bottom - PAGE_H - gap * (levels - 1)) / 2 : size.h * 0.34;
  const leaves = view.nodes.filter((n) => n.leaf).length;
  // leaves need room for a full page each; if the glass is narrow, shrink the whole tree to fit
  const need = leaves * ((view.capacity + 1) * CELL + PAD * 2 + 14);
  const scale = Math.min(1, size.w / Math.max(need, 1));
  const W = size.w / scale;
  const pos = new Map(view.nodes.map((n) => [n.id, { x: n.x * W, y: y0 / scale + n.depth * (gap / scale) }]));
  const byId = new Map(view.nodes.map((n) => [n.id, n]));
  const strip = view.result ? (
    <>
      <span className="strip-label">{view.result.label} ▸</span>
      {view.result.keys.length === 0 ? <span className="strip-empty">none yet</span> : view.result.keys.map((k) => <span key={k} className="strip-item phosphor" data-tone="done">{k}</span>)}
    </>
  ) : (
    <>
      <span className="strip-label">legend ▸</span>
      <span className="legend"><i className="swatch inner" />signpost page</span>
      <span className="legend"><i className="swatch leaf" />leaf page (rows)</span>
      <span className="legend phosphor" data-tone="live">● being read</span>
      <span className="legend phosphor" data-tone="change">● changing</span>
      <span className="legend phosphor" data-tone="done">● result</span>
    </>
  );

  return (
    <StageFrame frame={frame} subject={subject} channel={channel} probe={view.probe} strip={strip}>
          <div className="tree-box" ref={box}>
            <div className="tree" style={{ width: W, height: size.h / scale, transform: `scale(${scale})` }}>
              <svg className="wires" width={W} height={size.h / scale} aria-hidden="true">
                {view.nodes.flatMap((n) => n.children.map((cid, i) => {
                  const p = pos.get(n.id)!, c = pos.get(cid)!;
                  const tone = view.edgeTone[`${n.id}>${cid}`] ?? "idle";
                  // pointers leave from between the keys: pointer i sits to the left of key i
                  const px = p.x - widthOf(n) / 2 + PAD + i * CELL;
                  return <line key={`${n.id}>${cid}`} data-testid="edge" data-tone={tone} className="wire" x1={px} y1={p.y + PAGE_H} x2={c.x} y2={c.y} />;
                }))}
                {view.nodes.filter((n) => n.leaf && n.next !== null).map((n) => {
                  const a = pos.get(n.id)!, b = pos.get(n.next!)!;
                  const tone = view.chainTone[`${n.id}>${n.next}`] ?? "idle";
                  const x1 = a.x + widthOf(n) / 2 + 3, x2 = b.x - widthOf(byId.get(n.next!)!) / 2 - 3, y = a.y + PAGE_H / 2;
                  return (
                    <g key={`c${n.id}`} data-testid="chain" data-tone={tone} className="chain">
                      <line x1={x1} y1={y} x2={x2} y2={y} />
                      <path d={`M${x2 - 6} ${y - 4} L${x2} ${y} L${x2 - 6} ${y + 4}`} />
                    </g>
                  );
                })}
              </svg>

              {[...view.nodes].sort((a, b) => a.id - b.id).map((n) => {
                const p = pos.get(n.id)!;
                const tone = view.nodeTone[n.id] ?? "idle";
                const over = n.keys.length > view.capacity;
                return (
                  <div key={n.id} className={`page fade-in ${n.leaf ? "leaf" : "inner"}`} data-testid="page" data-id={n.id} data-tone={tone} data-over={over || undefined}
                    style={{ left: p.x - widthOf(n) / 2, top: p.y, width: widthOf(n) }}>
                    <span className="halo" data-lit={lit(tone)} aria-hidden="true" />
                    {n.keys.length === 0 && <span className="cell empty">·</span>}
                    {n.keys.map((k, i) => (
                      <span key={i} className="cell" data-testid="key" data-tone={view.keyTone[`${n.id}:${i}`] ?? (tone === "dim" ? "dim" : "idle")}>{k}</span>
                    ))}
                    <span className="page-id">P{n.id}{n.leaf ? "" : " ·"}</span>
                  </div>
                );
              })}
            </div>
          </div>
    </StageFrame>
  );
}
