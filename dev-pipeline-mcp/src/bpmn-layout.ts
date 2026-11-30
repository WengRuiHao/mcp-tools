// 系統 BPMN 自動排版（批次 1b-d）：AI 只寫流程語意（任務、閘道、事件、泳道、連線），這裡補上圖形座標（DI）。
// 直式（由上往下）：列依流程先後（最長路徑，回頭的連線不算），欄依泳道；畫出泳道直欄（有 collaboration 時再包一層參與者外框，多個參與者左右並排），
// 連線用直角折線，回頭的連線繞到右側。
// 為什麼不用 bpmn-auto-layout：它不畫泳道、也只處理 collaboration 的第一個參與者。
// 限制：沒有 collaboration 時只排第一個流程；子流程當成收合的單一圖形；訊息連線用簡單的直角折線，偶爾會交叉。
import { FLOW_NODE_TYPES, list, refId, type ModdleNode } from "./bpmn-check.js";

interface Moddle {
  fromXML(xml: string): Promise<{ rootElement: ModdleNode }>;
  toXML(root: ModdleNode, opts: { format: boolean }): Promise<{ xml: string }>;
  create(type: string, attrs?: Record<string, unknown>): ModdleNode;
}

const ROW_H = 130;
const CELL_W = 130;
const LANE_MIN_W = 180;
const LANE_LABEL_H = 30;
const POOL_LABEL_H = 30;
const NODE_PAD_Y = 30;
const BLOCK_GAP = 40;
const SIZE: Record<string, { w: number; h: number }> = { event: { w: 36, h: 36 }, gateway: { w: 50, h: 50 }, task: { w: 100, h: 80 } };

const LABEL_H = 14;
const LABEL_CHAR_W = 13;
const labelWidth = (name: string): number => Math.max(40, name.trim().length * LABEL_CHAR_W);
/** 事件與閘道的名稱畫在圖形外面：放在圖形右側，不會被往下的連線穿過。 */
const hasExternalLabel = (type: string): boolean => type.endsWith("Event") || type.endsWith("Gateway");

const sizeOf = (type: string): { w: number; h: number } => (type.endsWith("Event") ? SIZE.event : type.endsWith("Gateway") ? SIZE.gateway : SIZE.task);

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Point = [number, number];
interface Placed {
  shapes: Array<{ el: ModdleNode; rect: Rect; vertical?: boolean; collapsed?: boolean; label?: Rect }>;
  edges: Array<{ el: ModdleNode; points: Point[]; label?: Rect }>;
  rect: Rect;
}

/** 葉節點泳道（有巢狀泳道時只取最底層），依出現順序。 */
function leafLanes(p: ModdleNode): ModdleNode[] {
  const walk = (lanes: ModdleNode[]): ModdleNode[] => lanes.flatMap((l) => (l.childLaneSet ? walk(list((l.childLaneSet as ModdleNode).lanes)) : [l]));
  return walk(list(p.laneSets).flatMap((ls) => list(ls.lanes)));
}

/** 依連線算每個節點的列：最長路徑；DFS 找出回頭的連線並排除，所以迴圈不會讓列數無限增加。 */
function levels(nodes: readonly ModdleNode[], flows: readonly ModdleNode[]): { depth: Map<string, number>; back: Set<string> } {
  const out = new Map<string, ModdleNode[]>();
  const hasIn = new Set<string>();
  for (const f of flows) {
    const s = refId(f.sourceRef);
    const t = refId(f.targetRef);
    if (!s || !t) continue;
    out.set(s, [...(out.get(s) ?? []), f]);
    hasIn.add(t);
  }
  const color = new Map<string, 1 | 2>();
  const back = new Set<string>();
  const finish: string[] = [];
  const visit = (u: string): void => {
    color.set(u, 1);
    for (const f of out.get(u) ?? []) {
      const v = refId(f.targetRef) as string;
      if (color.get(v) === 1) back.add(f.id as string);
      else if (!color.has(v)) visit(v);
    }
    color.set(u, 2);
    finish.push(u);
  };
  const ids = nodes.map((n) => n.id as string);
  for (const id of ids.filter((i) => !hasIn.has(i))) if (!color.has(id)) visit(id);
  for (const id of ids) if (!color.has(id)) visit(id);
  const depth = new Map(ids.map((i) => [i, 0]));
  for (const u of [...finish].reverse()) {
    for (const f of out.get(u) ?? []) {
      if (back.has(f.id as string)) continue;
      const v = refId(f.targetRef) as string;
      depth.set(v, Math.max(depth.get(v) ?? 0, (depth.get(u) ?? 0) + 1));
    }
  }
  return { depth, back };
}

function layoutProcess(p: ModdleNode, originX: number, originY: number, pooled: boolean): Placed {
  const elements = list(p.flowElements);
  const nodes = elements.filter((e) => FLOW_NODE_TYPES.includes(e.$type));
  const flows = elements.filter((e) => e.$type === "bpmn:SequenceFlow");
  const lanes = leafLanes(p);
  const laneOf = new Map<string, number>();
  lanes.forEach((l, i) => list(l.flowNodeRef).forEach((r) => laneOf.set(refId(r) as string, i)));
  const colCount = lanes.length === 0 ? 1 : lanes.length + (nodes.some((n) => !laneOf.has(n.id as string)) ? 1 : 0);
  const colOf = (n: ModdleNode): number => (lanes.length === 0 ? 0 : (laneOf.get(n.id as string) ?? lanes.length));
  const { depth, back } = levels(nodes, flows);
  const cellCount = new Map<string, number>();
  for (const n of nodes) {
    const key = `${colOf(n)}:${depth.get(n.id as string)}`;
    cellCount.set(key, (cellCount.get(key) ?? 0) + 1);
  }
  const maxInCell = new Array<number>(colCount).fill(1);
  for (const [key, count] of cellCount) {
    const c = Number(key.split(":")[0]);
    maxInCell[c] = Math.max(maxInCell[c], count);
  }
  const colW = maxInCell.map((m) => Math.max(LANE_MIN_W, m * CELL_W + 40));
  const colX: number[] = [];
  colW.reduce((acc, w, i) => ((colX[i] = acc), acc + w), originX);
  const maxDepth = Math.max(0, ...[...depth.values()]);
  const poolH = pooled ? POOL_LABEL_H : 0;
  const width = colW.reduce((a, b) => a + b, 0);
  const height = poolH + LANE_LABEL_H + NODE_PAD_Y * 2 + (maxDepth + 1) * ROW_H;
  const placed: Placed = { shapes: [], edges: [], rect: { x: originX, y: originY, w: width, h: height } };
  if (lanes.length > 0) lanes.forEach((l, i) => placed.shapes.push({ el: l, rect: { x: colX[i], y: originY + poolH, w: colW[i], h: height - poolH }, vertical: true }));
  const rects = new Map<string, Rect>();
  const seen = new Map<string, number>();
  for (const n of nodes) {
    const key = `${colOf(n)}:${depth.get(n.id as string)}`;
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    const count = cellCount.get(key) ?? 1;
    const { w, h } = sizeOf(n.$type);
    const cx = colX[colOf(n)] + colW[colOf(n)] / 2 + (k - (count - 1) / 2) * CELL_W;
    const cy = originY + poolH + LANE_LABEL_H + NODE_PAD_Y + (depth.get(n.id as string) ?? 0) * ROW_H + 40;
    const rect = { x: cx - w / 2, y: cy - h / 2, w, h };
    rects.set(n.id as string, rect);
    const label = hasExternalLabel(n.$type) && n.name && n.name.trim() !== "" ? { x: rect.x + rect.w + 6, y: rect.y + rect.h / 2 - LABEL_H / 2, w: labelWidth(n.name), h: LABEL_H } : undefined;
    placed.shapes.push({ el: n, rect, collapsed: n.$type === "bpmn:SubProcess", ...(label ? { label } : {}) });
  }
  const rightEdge = originX + width;
  let backIndex = 0;
  for (const f of flows) {
    const s = rects.get(refId(f.sourceRef) as string);
    const t = rects.get(refId(f.targetRef) as string);
    if (!s || !t) continue;
    const scx = s.x + s.w / 2;
    const tcx = t.x + t.w / 2;
    let points: Point[];
    let label: Rect | undefined;
    if (!back.has(f.id as string) && t.y > s.y) {
      const p0: Point = [scx, s.y + s.h];
      const p3: Point = [tcx, t.y];
      const midY = t.y - 25;
      points = Math.abs(scx - tcx) < 1 ? [p0, p3] : [p0, [scx, midY], [tcx, midY], p3];
    } else {
      const xr = rightEdge - 10 - 5 * backIndex++;
      const scy = s.y + s.h / 2;
      const tcy = t.y + t.h / 2;
      points = [[s.x + s.w, scy], [xr, scy], [xr, tcy], [t.x + t.w, tcy]];
      if (f.name && f.name.trim() !== "") label = { x: xr + 6, y: (scy + tcy) / 2 - LABEL_H / 2, w: labelWidth(f.name), h: LABEL_H };
    }
    placed.edges.push({ el: f, points, ...(label ? { label } : {}) });
  }
  return placed;
}

/** 訊息連線：兩端圖形左右相對，從左邊那個的右側接到右邊那個的左側。 */
function messageEdge(a: Rect, b: Rect): Point[] {
  const [left, right, flip] = a.x <= b.x ? [a, b, false] : [b, a, true];
  const mid = (left.x + left.w + right.x) / 2;
  const ly = left.y + left.h / 2;
  const ry = right.y + right.h / 2;
  const pts: Point[] = [[left.x + left.w, ly], [mid, ly], [mid, ry], [right.x, ry]];
  return flip ? pts.reverse() : pts;
}

/** 回傳補好圖形座標（BPMN DI）的 XML；無法解析就丟錯。 */
export async function layoutBpmn(xml: string): Promise<string> {
  const mod = (await import("bpmn-moddle")) as unknown as { BpmnModdle: new () => Moddle };
  const moddle = new mod.BpmnModdle();
  let root: ModdleNode;
  try {
    root = (await moddle.fromXML(xml)).rootElement;
  } catch (e) {
    throw new Error(`BPMN 無法解析，不能排版：${(e instanceof Error ? e.message : String(e)).split("\n")[0]}`);
  }
  const rootElements = list(root.rootElements);
  const collaboration = rootElements.find((e) => e.$type === "bpmn:Collaboration");
  const processes = rootElements.filter((e) => e.$type === "bpmn:Process");
  const participants = collaboration ? list(collaboration.participants) : [];
  const blocks = collaboration
    ? participants.flatMap((pt) => {
        const proc = processes.find((p) => p.id === refId(pt.processRef));
        return proc ? [{ participant: pt, proc }] : [];
      })
    : processes.slice(0, 1).map((proc) => ({ participant: undefined as ModdleNode | undefined, proc }));
  const planeElements: ModdleNode[] = [];
  const rectById = new Map<string, Rect>();
  let x = 0;
  const makeLabel = (r: Rect): ModdleNode => moddle.create("bpmndi:BPMNLabel", { bounds: moddle.create("dc:Bounds", { x: r.x, y: r.y, width: r.w, height: r.h }) });
  const addShape = (el: ModdleNode, rect: Rect, extra: Record<string, unknown> = {}, label?: Rect): void => {
    rectById.set(el.id as string, rect);
    planeElements.push(moddle.create("bpmndi:BPMNShape", { id: `${el.id}_di`, bpmnElement: el, bounds: moddle.create("dc:Bounds", { x: rect.x, y: rect.y, width: rect.w, height: rect.h }), ...extra, ...(label ? { label: makeLabel(label) } : {}) }));
  };
  const addEdge = (el: ModdleNode, points: Point[], label?: Rect): void => {
    planeElements.push(moddle.create("bpmndi:BPMNEdge", { id: `${el.id}_di`, bpmnElement: el, waypoint: points.map(([px, py]) => moddle.create("dc:Point", { x: px, y: py })), ...(label ? { label: makeLabel(label) } : {}) }));
  };
  const edgeJobs: Array<() => void> = [];
  for (const { participant, proc } of blocks) {
    const placed = layoutProcess(proc, x, 0, participant !== undefined);
    if (participant) addShape(participant, placed.rect, { isHorizontal: false });
    for (const s of placed.shapes) addShape(s.el, s.rect, { ...(s.vertical ? { isHorizontal: false } : {}), ...(s.collapsed ? { isExpanded: false } : {}) }, s.label);
    for (const e of placed.edges) edgeJobs.push(() => addEdge(e.el, e.points, e.label));
    x += placed.rect.w + BLOCK_GAP;
  }
  edgeJobs.forEach((j) => j());
  for (const mf of collaboration ? list(collaboration.messageFlows) : []) {
    const a = rectById.get(refId(mf.sourceRef) as string);
    const b = rectById.get(refId(mf.targetRef) as string);
    if (a && b) addEdge(mf, messageEdge(a, b));
  }
  const planeTarget = collaboration ?? blocks[0]?.proc;
  if (!planeTarget) throw new Error("BPMN 裡沒有任何流程，不能排版");
  const plane = moddle.create("bpmndi:BPMNPlane", { id: "BPMNPlane_1", bpmnElement: planeTarget, planeElement: planeElements });
  root.diagrams = [moddle.create("bpmndi:BPMNDiagram", { id: "BPMNDiagram_1", plane })] as unknown as never;
  return (await moddle.toXML(root, { format: true })).xml;
}
