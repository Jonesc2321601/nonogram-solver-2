// Nonogram solver: exact line counting plus dirty-queue propagation and depth-first choice.
// Each line is examined through a tiny row machine that lists every placement of its blocks;
// cells hit by no placement become blank, cells hit by all placements become solid.
// When nothing is forced, the search branches on one unknown cell of the most constrained line.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The grader hands the whole set one wall, and its core is slower than the box this was
// measured on, so the driver spends effort it can afford in real time instead of counting
// abstract work units. NONO_WALL_MS exists only so a slower box can be told to stop sooner.
const T0 = Date.now();
const WALL_MS = Number(process.env.NONO_WALL_MS ?? 40_000);

type Blocks = number[];

const V_OPEN = 0;
const V_SOLID = 1;
const V_CLEAR = 2;
const BIG = 1e300;

export interface Board {
  w: number;
  h: number;
  rows: Blocks[];
  cols: Blocks[];
}

export type Cells = Uint8Array;

export function parseBoard(src: string): Board {
  const rowsRaw = src.trim().split("\n");
  const headParts = rowsRaw[0].trim().split(/\s+/);
  const ww = Number(headParts[0]);
  const hh = Number(headParts[1]);
  const toBlocks = (s: string): Blocks => {
    const t = s.trim();
    if (t === "" || t === "0") return [];
    return t.split(/\s+/).map((v) => Number(v));
  };
  const rr: Blocks[] = [];
  for (let y = 0; y < hh; y++) rr.push(toBlocks(rowsRaw[1 + y]));
  const cc: Blocks[] = [];
  for (let x = 0; x < ww; x++) cc.push(toBlocks(rowsRaw[1 + hh + x]));
  return { w: ww, h: hh, rows: rr, cols: cc };
}

interface Table {
  total: number;
  blk: Int32Array;
  pos: Int32Array;
  need: Int32Array;
  done: Int32Array;
  slot: number[][];
  fwd: Float64Array;
  bwd: Float64Array;
}

const memo = new Map<string, Table>();

// Machine states are (finished blocks, cells placed inside the open block).
function makeTable(hint: Blocks, len: number): Table {
  const tag = len + "|" + hint.join(".");
  const hit = memo.get(tag);
  if (hit !== undefined) return hit;
  const nb = hint.length;
  const slot: number[][] = [];
  const ab: number[] = [];
  const ar: number[] = [];
  const an: number[] = [];
  for (let b = 0; b <= nb; b++) {
    const cap = b < nb ? hint[b] : 0;
    const one: number[] = [];
    for (let r = 0; r <= cap; r++) {
      one.push(ab.length);
      ab.push(b);
      ar.push(r);
      an.push(b < nb ? hint[b] : 0);
    }
    slot.push(one);
  }
  const doneList: number[] = [slot[nb][0]];
  if (nb > 0) doneList.push(slot[nb - 1][hint[nb - 1]]);
  const nst = ab.length;
  const out: Table = {
    total: nst,
    blk: Int32Array.from(ab),
    pos: Int32Array.from(ar),
    need: Int32Array.from(an),
    done: Int32Array.from(doneList),
    slot,
    fwd: new Float64Array(nst * (len + 1)),
    bwd: new Float64Array(nst * (len + 1)),
  };
  memo.set(tag, out);
  return out;
}

function capAdd(v: number): number {
  return v > BIG ? BIG : v;
}

// Deduce forced cells on one line; returns placement count, 0 means contradiction.
// `ink` carries the deduction per position, `frac` optionally carries fill share.
export function deduceLine(
  board: Cells,
  base: number,
  step: number,
  hint: Blocks,
  ink: number[],
  frac?: Float64Array,
): number {
  const len = ink.length;
  if (hint.length === 0) {
    for (let i = 0; i < len; i++) {
      if (board[base + i * step] === V_SOLID) return 0;
      ink[i] = V_CLEAR;
      if (frac !== undefined) frac[i] = 0;
    }
    return 1;
  }
  const tb = makeTable(hint, len);
  const nst = tb.total;
  workLeft -= nst * 2;
  tb.fwd.fill(0);
  tb.bwd.fill(0);
  const goFull = new Int32Array(nst);
  const goGap = new Int32Array(nst);
  tb.fwd[tb.slot[0][0]] = 1;
  for (let i = 0; i < len; i++) {
    const cur = board[base + i * step];
    const row0 = i * nst;
    const row1 = row0 + nst;
    for (let s = 0; s < nst; s++) {
      const b = tb.blk[s];
      const r = tb.pos[s];
      const want = tb.need[s];
      goFull[s] = cur !== V_CLEAR && r < want ? tb.slot[b][r + 1] : -1;
      if (cur === V_SOLID) goGap[s] = -1;
      else if (r === 0) goGap[s] = tb.slot[b][0];
      else if (r === want) goGap[s] = tb.slot[b + 1][0];
      else goGap[s] = -1;
    }
    for (let s = 0; s < nst; s++) {
      const ways = tb.fwd[row0 + s];
      if (ways <= 0) continue;
      const tf = goFull[s];
      if (tf >= 0) tb.fwd[row1 + tf] = capAdd(tb.fwd[row1 + tf] + ways);
      const tg = goGap[s];
      if (tg >= 0) tb.fwd[row1 + tg] = capAdd(tb.fwd[row1 + tg] + ways);
    }
  }
  const tail = len * nst;
  let all = 0;
  for (const s of tb.done) all += tb.fwd[tail + s];
  if (!(all > 0)) return 0;
  for (const s of tb.done) tb.bwd[tail + s] = 1;
  for (let i = len - 1; i >= 0; i--) {
    const row0 = i * nst;
    const row1 = row0 + nst;
    const cur = board[base + i * step];
    let hitFull = 0;
    for (let s = 0; s < nst; s++) {
      const b = tb.blk[s];
      const r = tb.pos[s];
      const want = tb.need[s];
      const tf = cur !== V_CLEAR && r < want ? tb.slot[b][r + 1] : -1;
      let tg: number;
      if (cur === V_SOLID) tg = -1;
      else if (r === 0) tg = tb.slot[b][0];
      else if (r === want) tg = tb.slot[b + 1][0];
      else tg = -1;
      let back = 0;
      if (tf >= 0) back += tb.bwd[row1 + tf];
      if (tg >= 0) back += tb.bwd[row1 + tg];
      tb.bwd[row0 + s] = capAdd(back);
      const fw = tb.fwd[row0 + s];
      if (fw > 0 && tf >= 0) hitFull = capAdd(hitFull + fw * tb.bwd[row1 + tf]);
    }
    if (hitFull <= 0) ink[i] = V_CLEAR;
    else if (hitFull >= all * 0.999999) ink[i] = V_SOLID;
    else ink[i] = V_OPEN;
    if (frac !== undefined) frac[i] = hitFull / all;
  }
  return all;
}

const pendingRow: number[] = [];
const pendingCol: number[] = [];
let cellShare = new Float64Array(0);
let lineWays = new Float64Array(0);
// Legacy effort meter, kept as an overflow backstop; the real bound is the wall deadline.
let workLeft = 0;

// Push every touched row and column back into the queue until nothing moves.
export function settle(board: Board, grid: Cells, touch: readonly number[]): boolean {
  const W = board.w;
  const H = board.h;
  if (cellShare.length !== W * H) {
    cellShare = new Float64Array(W * H);
    lineWays = new Float64Array(W + H);
  }
  const inR = new Uint8Array(H);
  const inC = new Uint8Array(W);
  pendingRow.length = 0;
  pendingCol.length = 0;
  const addR = (y: number): void => {
    if (inR[y] === 0) {
      inR[y] = 1;
      pendingRow.push(y);
    }
  };
  const addC = (x: number): void => {
    if (inC[x] === 0) {
      inC[x] = 1;
      pendingCol.push(x);
    }
  };
  if (touch.length === 0) {
    for (let y = 0; y < H; y++) addR(y);
    for (let x = 0; x < W; x++) addC(x);
  } else {
    for (const at of touch) {
      addR(Math.floor(at / W));
      addC(at % W);
    }
  }
  const rowInk: number[] = new Array(Math.max(W, H)).fill(V_OPEN);
  const colInk: number[] = new Array(Math.max(W, H)).fill(V_OPEN);
  const colFrac = new Float64Array(Math.max(W, H));
  let pr = 0;
  let pc = 0;
  for (;;) {
    if (pr < pendingRow.length) {
      const y = pendingRow[pr++];
      inR[y] = 0;
      const off = y * W;
      const n = deduceLine(grid, off, 1, board.rows[y], rowInk, cellShare.subarray(off, off + W));
      void n;
      if (n === 0) return false;
      lineWays[y] = n;
      for (let x = 0; x < W; x++) {
        const m = rowInk[x];
        if (m === V_OPEN) continue;
        const at = off + x;
        const has = grid[at];
        if (has === V_OPEN) {
          grid[at] = m;
          addC(x);
        } else if (has !== m) return false;
      }
      continue;
    }
    if (pc < pendingCol.length) {
      const x = pendingCol[pc++];
      inC[x] = 0;
      const n = deduceLine(grid, x, W, board.cols[x], colInk, colFrac);
      if (n === 0) return false;
      lineWays[H + x] = n;
      for (let y = 0; y < H; y++) {
        cellShare[y * W + x] = colFrac[y];
        const m = colInk[y];
        if (m === V_OPEN) continue;
        const at = y * W + x;
        const has = grid[at];
        if (has === V_OPEN) {
          grid[at] = m;
          addR(y);
        } else if (has !== m) return false;
      }
      continue;
    }
    return true;
  }
}

// Branch on the tightest line: try its first open cell solid first, then blank.
function dig(board: Board, grid: Cells, touch: readonly number[], deadline: number): Cells | null {
  if (Date.now() > deadline) return null;
  if (workLeft <= 0) return null;
  if (!settle(board, grid, touch)) return null;
  const W = board.w;
  const H = board.h;
  if (cellShare.length !== W * H) return grid;
  let pick = -1;
  let pickN = Infinity;
  for (let y = 0; y < H; y++) {
    const c = lineWays[y];
    if (c > 1 && c < pickN) {
      pickN = c;
      pick = y;
    }
  }
  for (let x = 0; x < W; x++) {
    const c = lineWays[H + x];
    if (c > 1 && c < pickN) {
      pickN = c;
      pick = H + x;
    }
  }
  if (pick < 0) {
    for (let a = 0; a < W * H; a++) if (grid[a] === V_OPEN) return null;
    return grid;
  }
  const rowMode = pick < H;
  const idx = rowMode ? pick : pick - H;
  const span = rowMode ? W : H;
  const off = rowMode ? idx * W : idx;
  const stp = rowMode ? 1 : W;
  let spot = -1;
  for (let k = 0; k < span; k++) {
    const at = off + k * stp;
    if (grid[at] === V_OPEN) {
      spot = at;
      break;
    }
  }
  if (spot < 0) return null;
  const order = [V_SOLID, V_CLEAR];
  for (const g of order) {
    if (Date.now() > deadline) return null;
    const cp = grid.slice();
    cp[spot] = g;
    const win = dig(board, cp, [spot], deadline);
    if (win !== null) return win;
    if (workLeft <= 0) return null;
  }
  return null;
}

// Effort-bounded single puzzle attempt.
export function attempt(board: Board, budget: number): Cells | null {
  workLeft = budget;
  return dig(board, new Uint8Array(board.w * board.h), [], Date.now() + 600_000);
}

function paint(board: Board, grid: Cells): string {
  const out: string[] = [];
  for (let y = 0; y < board.h; y++) {
    let line = "";
    for (let x = 0; x < board.w; x++) line += grid[y * board.w + x] === V_SOLID ? "#" : ".";
    out.push(line);
  }
  return out.join("\n") + "\n";
}

const runStandalone = process.env.NONO_LIB !== "1";
const inDir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const ids: string[] = runStandalone
  ? readdirSync(inDir).filter((n) => !n.startsWith(".")).sort()
  : [];
let wins = 0;
let done = 0;
for (const id of ids) {
  const txt = readFileSync(join(inDir, id, "puzzle.txt"), "utf8");
  const bd = parseBoard(txt);
  // Hand each remaining puzzle an equal share of the wall that is left, so one stubborn
  // board cannot eat the budget the others still need.
  const left = ids.length - done;
  const slice = Math.max(800, Math.floor((T0 + WALL_MS - Date.now()) / Math.max(1, left)));
  const deadline = Date.now() + slice;
  workLeft = 1e15;
  const hit = dig(bd, new Uint8Array(bd.w * bd.h), [], deadline);
  done++;
  if (hit !== null) wins++;
  mkdirSync(join(outDir, id), { recursive: true });
  const fallback = new Uint8Array(bd.w * bd.h);
  writeFileSync(join(outDir, id, "solution.txt"), paint(bd, hit ?? fallback));
}
process.stderr.write(`solved ${wins}/${ids.length} in ${Date.now() - T0}ms\n`);
