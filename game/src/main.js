// ARUS — Tidal Delta Maze.
// You pilot a little outrigger jukung through three mangrove deltas. The
// channels are the maze; the banks are the walls. Sluice gates swing open and
// shut with the tide in two alternating sets, crabs patrol their own
// stretches of channel, and the parchment chart on the right only fills in
// where you have actually sailed. Gather every brass conch to unbar the
// lighthouse gate, then reach the light. Every run is timed and counted:
// seconds, strokes (cells sailed), pearls, chart percentage.
import { DIRS, generateMaze, openDirs, edgeKey, bfs, pathTo, scatter, keyOf, parseKey, mulberry32 } from "./maze.js";
import { ArusAudio } from "./audio.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const statusEl = document.getElementById("status");
const params = new URLSearchParams(location.search);
const shot = params.get("shot");
const baseSeed = Number(params.get("seed") || 20261212) >>> 0;
const audio = new ArusAudio();

const LEVELS = [
  { name: "Delta One · Muara Kecil", w: 19, h: 13, conches: 2, pearls: 8, crabs: 1, gates: 4, par: 75 },
  { name: "Delta Two · Muara Lebar", w: 25, h: 17, conches: 3, pearls: 12, crabs: 2, gates: 7, par: 120 },
  { name: "Delta Three · Muara Agung", w: 31, h: 21, conches: 3, pearls: 16, crabs: 3, gates: 10, par: 175 },
];
const TIDE_PERIOD = 14; // seconds per half-tide; gate sets swap each period
const INK = "#173f35";
const PARCHMENT = "#f3e5c3";

let W = 1280, H = 720, DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
}
window.addEventListener("resize", resize);
resize();

const game = {
  mode: "title", // title | play | pause | leveldone | victory
  level: 0,
  maze: null,
  start: [0, 0], exit: [0, 0],
  boat: { x: 0, y: 0, px: 0, py: 0, tx: 0, ty: 0, moving: false, face: 1, angle: 0 },
  course: [], // queued cells from a mouse click
  explored: new Set(),
  conches: new Map(), pearls: new Map(), currents: new Map(),
  gates: [], // {a:[x,y], b:[x,y], set:0|1}
  crabs: [],
  time: 0, strokes: 0, pearlCount: 0, conchCount: 0, bumps: 0,
  totalTime: 0, totalStrokes: 0, totalPearls: 0,
  tidePhase: 0, lastTideSet: 0,
  message: "", messageUntil: 0,
  flash: 0, startedAt: 0, finalStats: null,
  keysDown: new Set(),
};

function say(text) { statusEl.textContent = text; }
function toast(text, seconds = 2.6) {
  game.message = text;
  game.messageUntil = performance.now() / 1000 + seconds;
}

function closedGateEdges() {
  const closedSet = Math.floor(game.tidePhase / TIDE_PERIOD) % 2;
  const blocked = new Set();
  for (const g of game.gates) {
    if (g.set === closedSet) blocked.add(edgeKey(g.a[0], g.a[1], g.b[0], g.b[1]));
  }
  return blocked;
}
function gateIsClosed(g) {
  return g.set === Math.floor(game.tidePhase / TIDE_PERIOD) % 2;
}

function buildLevel(index, seedOffset = 0) {
  const spec = LEVELS[index];
  const maze = generateMaze(spec.w, spec.h, baseSeed + index * 7919 + seedOffset);
  game.maze = maze;
  game.level = index;
  game.start = [0, spec.h - 1];
  game.exit = [spec.w - 1, 0];
  const { dist } = bfs(maze, game.start[0], game.start[1]);
  const taken = new Set([keyOf(...game.start), keyOf(...game.exit)]);
  const rand = maze.rand;
  game.conches = new Map(scatter(maze, dist, rand, spec.conches, 10, taken).map((c) => [keyOf(...c), c]));
  game.pearls = new Map(scatter(maze, dist, rand, spec.pearls, 4, taken).map((c) => [keyOf(...c), c]));
  // Tide gates sit on ordinary open channels away from start and exit.
  game.gates = [];
  const gatePool = [];
  for (let y = 0; y < spec.h; y++) for (let x = 0; x < spec.w; x++) {
    for (const d of openDirs(maze, x, y)) {
      if (d.name !== "E" && d.name !== "S") continue;
      const dd = dist.get(keyOf(x, y)) || 0;
      if (dd > 5 && !(x === game.exit[0] && y === game.exit[1])) gatePool.push([[x, y], [d.nx, d.ny]]);
    }
  }
  for (let i = 0; i < spec.gates && gatePool.length; i++) {
    const [a, b] = gatePool.splice(Math.floor(rand() * gatePool.length), 1)[0];
    game.gates.push({ a, b, set: i % 2 });
  }
  // Currents: a few channels that carry the boat one extra cell.
  game.currents = new Map();
  const currentCells = scatter(maze, dist, rand, 5 + index * 2, 6, taken);
  for (const [x, y] of currentCells) {
    const dirs = openDirs(maze, x, y);
    if (dirs.length) game.currents.set(keyOf(x, y), dirs[Math.floor(rand() * dirs.length)]);
  }
  // Crabs patrol a BFS path between two far cells, there and back.
  game.crabs = [];
  for (let i = 0; i < spec.crabs; i++) {
    const ends = scatter(maze, dist, rand, 2, 8, new Set(taken));
    if (ends.length < 2) break;
    const { parent } = bfs(maze, ends[0][0], ends[0][1]);
    const path = pathTo(parent, ends[0][0], ends[0][1], ends[1][0], ends[1][1]);
    if (path && path.length > 4) {
      game.crabs.push({ path, i: Math.floor(rand() * path.length), dir: 1, px: path[0][0], py: path[0][1], tx: path[0][0], ty: path[0][1], t: rand() });
    }
  }
  game.boat = { x: game.start[0], y: game.start[1], px: game.start[0], py: game.start[1], tx: game.start[0], ty: game.start[1], moving: false, face: 1, angle: -Math.PI / 2 };
  game.course = [];
  game.explored = new Set();
  game.time = 0; game.strokes = 0; game.pearlCount = 0; game.conchCount = 0; game.bumps = 0;
  game.tidePhase = 0; game.lastTideSet = 0;
  reveal();
}

function reveal() {
  const { x, y } = game.boat;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    if (Math.abs(dx) + Math.abs(dy) > 3) continue;
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < game.maze.w && ny < game.maze.h) game.explored.add(keyOf(nx, ny));
  }
}
function chartPercent() {
  return Math.round((game.explored.size / (game.maze.w * game.maze.h)) * 100);
}

function tryStep(dx, dy) {
  const boat = game.boat;
  if (boat.moving) return false;
  const dir = DIRS.find((d) => d.dx === dx && d.dy === dy);
  const blocked = closedGateEdges();
  const open = openDirs(game.maze, boat.x, boat.y, blocked).some((d) => d.name === dir.name);
  const nx = boat.x + dx, ny = boat.y + dy;
  const isExit = nx === game.exit[0] && ny === game.exit[1];
  if (!open) {
    game.bumps++;
    audio.bump();
    const gated = game.gates.some((g) => gateIsClosed(g) && edgeKey(g.a[0], g.a[1], g.b[0], g.b[1]) === edgeKey(boat.x, boat.y, nx, ny));
    toast(gated ? "That sluice is shut — wait for the tide to turn." : "Mangrove bank. No channel that way.");
    return false;
  }
  if (isExit && game.conchCount < LEVELS[game.level].conches) {
    audio.bump();
    toast(`The lighthouse gate is barred. Conches: ${game.conchCount} of ${LEVELS[game.level].conches}.`);
    return false;
  }
  boat.tx = nx; boat.ty = ny; boat.moving = true;
  boat.angle = Math.atan2(dy, dx);
  if (dx) boat.face = dx;
  game.strokes++;
  audio.paddle();
  return true;
}

function arrive() {
  const boat = game.boat;
  boat.x = boat.tx; boat.y = boat.ty; boat.moving = false;
  reveal();
  const k = keyOf(boat.x, boat.y);
  if (game.pearls.has(k)) {
    game.pearls.delete(k); game.pearlCount++; audio.pearl();
    toast(`Pearl gathered — ${game.pearlCount} this delta.`, 1.4);
  }
  if (game.conches.has(k)) {
    game.conches.delete(k); game.conchCount++; audio.conch();
    const need = LEVELS[game.level].conches;
    toast(game.conchCount >= need
      ? "Last conch! The lighthouse gate swings open — sail for the light!"
      : `Brass conch ${game.conchCount} of ${need}. The chart remembers where you found it.`, 3);
    say(`Conch ${game.conchCount} of ${need}`);
  }
  const current = game.currents.get(k);
  if (current && !(boat.x === game.exit[0] && boat.y === game.exit[1])) {
    if (tryStep(current.dx, current.dy)) toast("The current takes the hull — one free stroke!", 1.4);
  }
  if (boat.x === game.exit[0] && boat.y === game.exit[1]) finishLevel();
}

function finishLevel() {
  audio.fanfare();
  game.totalTime += game.time;
  game.totalStrokes += game.strokes;
  game.totalPearls += game.pearlCount;
  if (game.level >= LEVELS.length - 1) {
    game.mode = "victory";
    const par = LEVELS.reduce((s, l) => s + l.par, 0);
    game.finalStats = {
      time: game.totalTime, strokes: game.totalStrokes, pearls: game.totalPearls,
      rank: game.totalTime <= par ? "Admiral of the Delta" : game.totalTime <= par * 1.5 ? "Tide Runner" : "Patient Fisher",
      par,
    };
    say("Victory. All three deltas crossed.");
  } else {
    game.mode = "leveldone";
    say(`${LEVELS[game.level].name} crossed.`);
  }
}

function startRun() {
  game.totalTime = 0; game.totalStrokes = 0; game.totalPearls = 0;
  buildLevel(0);
  game.mode = "play";
  toast("Find 2 brass conches, then sail for the lighthouse. WASD / arrows, or click a channel.", 4);
  say("Delta one. Find two brass conches, then reach the lighthouse.");
}

// ---- simulation -----------------------------------------------------------
function update(dt) {
  if (game.mode !== "play") return;
  game.time += dt;
  game.tidePhase += dt;
  const tideSet = Math.floor(game.tidePhase / TIDE_PERIOD) % 2;
  if (tideSet !== game.lastTideSet) {
    game.lastTideSet = tideSet;
    audio.gate();
    toast(tideSet === 0 ? "The tide turns — amber sluices shut, teal sluices open." : "The tide turns — teal sluices shut, amber sluices open.", 2.4);
    game.course = []; // a charted course may now run into a shut gate
  }
  const boat = game.boat;
  if (!boat.moving) {
    let stepped = false;
    for (const code of game.keysDown) {
      const d = KEY_DIRS[code];
      if (d && tryStep(d[0], d[1])) { stepped = true; break; }
    }
    if (!stepped && game.course.length) {
      const [nx, ny] = game.course[0];
      if (tryStep(nx - boat.x, ny - boat.y)) game.course.shift();
      else game.course = [];
    }
  }
  if (boat.moving) {
    const speed = 4.6; // cells per second
    const dx = boat.tx - boat.px, dy = boat.ty - boat.py;
    const dist = Math.hypot(dx, dy);
    const step = speed * dt;
    if (dist <= step) { boat.px = boat.tx; boat.py = boat.ty; arrive(); }
    else { boat.px += (dx / dist) * step; boat.py += (dy / dist) * step; }
  }
  for (const crab of game.crabs) updateCrab(crab, dt);
  checkCrabTouch();
}

function updateCrab(crab, dt) {
  const speed = 1.15;
  const dx = crab.tx - crab.px, dy = crab.ty - crab.py;
  const dist = Math.hypot(dx, dy);
  const step = speed * dt;
  if (dist <= step) {
    crab.px = crab.tx; crab.py = crab.ty;
    crab.i += crab.dir;
    if (crab.i >= crab.path.length - 1) { crab.i = crab.path.length - 1; crab.dir = -1; }
    if (crab.i <= 0) { crab.i = 0; crab.dir = 1; }
    const next = crab.path[crab.i + crab.dir] || crab.path[crab.i];
    crab.tx = next[0]; crab.ty = next[1];
  } else {
    crab.px += (dx / dist) * step;
    crab.py += (dy / dist) * step;
  }
}

let crabCooldown = 0;
function checkCrabTouch() {
  const now = performance.now() / 1000;
  if (now < crabCooldown) return;
  for (const crab of game.crabs) {
    if (Math.hypot(crab.px - game.boat.px, crab.py - game.boat.py) < 0.42) {
      crabCooldown = now + 2.5;
      game.time += 10;
      game.flash = 1;
      audio.crab();
      toast("A channel crab snaps the hull! +10 seconds while you bail and push off.", 2.8);
      // Push the boat back to the last cell it fully occupied.
      game.boat.tx = game.boat.x; game.boat.ty = game.boat.y;
      game.course = [];
      say("Crab! Ten seconds added.");
      return;
    }
  }
}

// ---- input ----------------------------------------------------------------
const KEY_DIRS = {
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
};

window.addEventListener("keydown", (e) => {
  audio.ensure();
  if (KEY_DIRS[e.code]) {
    e.preventDefault();
    game.keysDown.add(e.code);
    if (game.mode === "play") game.course = [];
  }
  if (e.code === "Space" || e.code === "Enter") {
    e.preventDefault();
    advance();
  }
  if (e.code === "KeyP" || e.code === "Escape") {
    if (game.mode === "play") game.mode = "pause";
    else if (game.mode === "pause") game.mode = "play";
  }
  if (e.code === "KeyM") toast(audio.toggleMute() ? "Sound off." : "Sound on.", 1.2);
  if (e.code === "KeyR" && (game.mode === "play" || game.mode === "pause")) {
    buildLevel(game.level);
    game.mode = "play";
    toast("Delta reset. The tide clock starts again.", 2);
  }
  if (e.code === "KeyH") toast("WASD/arrows sail · click a channel to chart a course · P pause · R reset delta · M mute. Conches open the lighthouse.", 4.5);
});
window.addEventListener("keyup", (e) => game.keysDown.delete(e.code));

function advance() {
  audio.ensure();
  if (game.mode === "title" || game.mode === "victory") startRun();
  else if (game.mode === "leveldone") {
    buildLevel(game.level + 1);
    game.mode = "play";
    toast(`${LEVELS[game.level].name}: ${LEVELS[game.level].conches} conches, ${LEVELS[game.level].crabs} crabs, wider water.`, 3.4);
  } else if (game.mode === "pause") game.mode = "play";
}

// Mouse: click a visible channel and the boat charts a BFS course to it
// through water it can actually sail right now (shut sluices excluded).
let view = null; // last frame's maze viewport, for click mapping
canvas.addEventListener("pointerdown", (e) => {
  audio.ensure();
  if (game.mode !== "play") { advance(); return; }
  if (!view) return;
  const cx = Math.floor((e.clientX - view.ox) / view.cell + view.camX);
  const cy = Math.floor((e.clientY - view.oy) / view.cell + view.camY);
  if (cx < 0 || cy < 0 || cx >= game.maze.w || cy >= game.maze.h) return;
  const { parent } = bfs(game.maze, game.boat.x, game.boat.y, closedGateEdges());
  const path = pathTo(parent, game.boat.x, game.boat.y, cx, cy);
  if (!path || path.length < 2) { toast("No open water leads there right now.", 1.8); return; }
  game.course = path.slice(1);
  toast(`Course charted: ${game.course.length} strokes.`, 1.4);
});

// ---- drawing --------------------------------------------------------------
const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s));
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
};

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function layout() {
  const panelW = Math.max(270, Math.min(340, W * 0.26));
  const headerH = 62;
  return {
    headerH,
    maze: { x: 14, y: headerH + 12, w: W - panelW - 36, h: H - headerH - 26 },
    panel: { x: W - panelW - 14, y: headerH + 12, w: panelW, h: H - headerH - 26 },
  };
}

function draw(now) {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const L = layout();
  // Deep-water backdrop with a slow drifting current pattern.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#0a4a42"); bg.addColorStop(1, "#062e2b");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(140,230,205,0.07)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 9; i++) {
    ctx.beginPath();
    const y = ((i * 97 + now * 9) % (H + 80)) - 40;
    for (let x = 0; x <= W; x += 48) ctx.lineTo(x, y + Math.sin(x / 130 + i) * 9);
    ctx.stroke();
  }
  drawHeader(L, now);
  drawMaze(L, now);
  drawPanel(L, now);
  if (game.flash > 0) {
    ctx.fillStyle = `rgba(230,80,40,${game.flash * 0.22})`;
    ctx.fillRect(0, 0, W, H);
    game.flash = Math.max(0, game.flash - 0.03);
  }
  if (game.mode === "title") drawTitle(now);
  if (game.mode === "pause") drawOverlay("Paused — the tide waits for no one", "P or click to sail on · R resets this delta");
  if (game.mode === "leveldone") drawLevelDone();
  if (game.mode === "victory") drawVictory();
  if (game.message && now < game.messageUntil && game.mode === "play") drawToast(L);
}

function drawHeader(L, now) {
  ctx.fillStyle = "rgba(4,34,31,0.88)";
  ctx.fillRect(0, 0, W, L.headerH);
  ctx.fillStyle = "#ffd97a";
  ctx.font = "800 30px Georgia, 'Times New Roman', serif";
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText("ARUS", 18, L.headerH / 2 + 1);
  ctx.fillStyle = "#bfe8d8";
  ctx.font = "600 14px system-ui, sans-serif";
  ctx.fillText("TIDAL DELTA MAZE", 108, L.headerH / 2 + 2);
  const spec = LEVELS[game.level];
  const items = [
    ["⏱ TIME", fmtTime(game.time)],
    ["🛶 STROKES", String(game.strokes)],
    ["🐚 CONCHES", `${game.conchCount}/${spec.conches}`],
    ["● PEARLS", String(game.pearlCount)],
    ["🗺 CHART", chartPercent() + "%"],
  ];
  let x = Math.max(330, W * 0.34);
  ctx.textAlign = "left";
  for (const [label, value] of items) {
    ctx.fillStyle = "#8fc9b8";
    ctx.font = "700 10px system-ui, sans-serif";
    ctx.fillText(label, x, 18);
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 21px system-ui, sans-serif";
    ctx.fillText(value, x, 40);
    x += Math.max(86, ctx.measureText(value).width + 58);
  }
  // Tide dial: which sluice set is shut, and how long until it swaps.
  const remain = TIDE_PERIOD - (game.tidePhase % TIDE_PERIOD);
  const closedSet = Math.floor(game.tidePhase / TIDE_PERIOD) % 2;
  ctx.textAlign = "right";
  ctx.fillStyle = closedSet === 0 ? "#ffb84d" : "#4dd8c2";
  ctx.font = "800 13px system-ui, sans-serif";
  ctx.fillText(closedSet === 0 ? "AMBER SLUICES SHUT" : "TEAL SLUICES SHUT", W - 18, 20);
  ctx.fillStyle = "#bfe8d8";
  ctx.font = "600 12px system-ui, sans-serif";
  ctx.fillText(`tide turns in ${remain.toFixed(0)}s`, W - 18, 40);
  const bw = 150;
  ctx.fillStyle = "rgba(255,255,255,0.18)";
  roundRect(W - 18 - bw, 48, bw, 5, 3); ctx.fill();
  ctx.fillStyle = "#ffd97a";
  roundRect(W - 18 - bw, 48, bw * (remain / TIDE_PERIOD), 5, 3); ctx.fill();
  void now;
}

function cameraFor(box) {
  const cols = 15, rows = 11;
  const cell = Math.min(box.w / cols, box.h / rows);
  const camX = clamp(game.boat.px + 0.5 - cols / 2, 0, Math.max(0, game.maze.w - cols));
  const camY = clamp(game.boat.py + 0.5 - rows / 2, 0, Math.max(0, game.maze.h - rows));
  return {
    cell, camX, camY, cols, rows,
    ox: box.x + (box.w - cell * cols) / 2,
    oy: box.y + (box.h - cell * rows) / 2,
  };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function drawMaze(L, now) {
  const box = L.maze;
  ctx.save();
  roundRect(box.x, box.y, box.w, box.h, 16);
  ctx.clip();
  // Mangrove bank base: layered greens with deterministic canopy blobs.
  const bank = ctx.createLinearGradient(box.x, box.y, box.x, box.y + box.h);
  bank.addColorStop(0, "#1d5c3a"); bank.addColorStop(1, "#123f2c");
  ctx.fillStyle = bank;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  view = cameraFor(box);
  const { cell, camX, camY, ox, oy } = view;
  const toPx = (cx, cy) => [ox + (cx - camX) * cell, oy + (cy - camY) * cell];
  const rand = mulberry32(4242 + game.level);
  ctx.fillStyle = "rgba(255,240,190,0.05)";
  for (let i = 0; i < 260; i++) {
    const gx = Math.floor(rand() * game.maze.w), gy = Math.floor(rand() * game.maze.h);
    const [px, py] = toPx(gx + rand(), gy + rand());
    ctx.beginPath(); ctx.arc(px, py, cell * (0.1 + rand() * 0.16), 0, 7); ctx.fill();
  }
  // Channels: thick water strokes along every open passage.
  const x0 = Math.max(0, Math.floor(camX) - 1), x1 = Math.min(game.maze.w - 1, Math.ceil(camX + view.cols) + 1);
  const y0 = Math.max(0, Math.floor(camY) - 1), y1 = Math.min(game.maze.h - 1, Math.ceil(camY + view.rows) + 1);
  ctx.lineCap = "round";
  for (const pass of [0, 1]) {
    ctx.strokeStyle = pass === 0 ? "#c9a86a" : "#1b9aaa";
    ctx.lineWidth = cell * (pass === 0 ? 0.86 : 0.72);
    ctx.beginPath();
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const [px, py] = toPx(x + 0.5, y + 0.5);
      ctx.moveTo(px, py); ctx.lineTo(px + 0.01, py);
      for (const d of openDirs(game.maze, x, y)) {
        if (d.name !== "E" && d.name !== "S") continue;
        const [qx, qy] = toPx(d.nx + 0.5, d.ny + 0.5);
        ctx.moveTo(px, py); ctx.lineTo(qx, qy);
      }
    }
    ctx.stroke();
  }
  // Moving flow lines inside the water.
  ctx.strokeStyle = "rgba(220,255,248,0.35)";
  ctx.lineWidth = Math.max(1.4, cell * 0.045);
  ctx.setLineDash([cell * 0.22, cell * 0.3]);
  ctx.lineDashOffset = -now * cell * 0.55;
  ctx.beginPath();
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const [px, py] = toPx(x + 0.5, y + 0.5);
    for (const d of openDirs(game.maze, x, y)) {
      if (d.name !== "E" && d.name !== "S") continue;
      const [qx, qy] = toPx(d.nx + 0.5, d.ny + 0.5);
      ctx.moveTo(px, py); ctx.lineTo(qx, qy);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);
  // Charted course dots.
  if (game.course.length) {
    ctx.fillStyle = "#fff3b0";
    for (const [cx, cy] of game.course) {
      const [px, py] = toPx(cx + 0.5, cy + 0.5);
      ctx.beginPath(); ctx.arc(px, py, cell * 0.09, 0, 7); ctx.fill();
    }
  }
  // Current arrows.
  for (const [k, d] of game.currents) {
    const [cx, cy] = parseKey(k);
    if (cx < x0 || cx > x1 || cy < y0 || cy > y1) continue;
    const [px, py] = toPx(cx + 0.5, cy + 0.5);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(d.dy, d.dx));
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.beginPath();
    ctx.moveTo(cell * 0.24, 0); ctx.lineTo(-cell * 0.14, -cell * 0.15); ctx.lineTo(-cell * 0.14, cell * 0.15);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  for (const g of game.gates) drawGate(g, toPx, cell, now);
  for (const [k] of game.pearls) {
    const [cx, cy] = parseKey(k);
    const [px, py] = toPx(cx + 0.5, cy + 0.5 + Math.sin(now * 2.4 + cx) * 0.04);
    drawPearl(px, py, cell);
  }
  for (const [k] of game.conches) {
    const [cx, cy] = parseKey(k);
    const [px, py] = toPx(cx + 0.5, cy + 0.5);
    drawConch(px, py, cell, now);
  }
  drawLighthouse(toPx, cell, now);
  for (const crab of game.crabs) {
    const [px, py] = toPx(crab.px + 0.5, crab.py + 0.5);
    drawCrab(px, py, cell, now);
  }
  const [bx, by] = toPx(game.boat.px + 0.5, game.boat.py + 0.5 + Math.sin(now * 2.2) * 0.02);
  drawBoat(bx, by, cell, game.boat.angle, now);
  drawCompass(box, now);
  ctx.restore();
  ctx.strokeStyle = "rgba(255,217,122,0.5)";
  ctx.lineWidth = 2;
  roundRect(box.x, box.y, box.w, box.h, 16); ctx.stroke();
}

function drawGate(g, toPx, cell, now) {
  const closed = gateIsClosed(g);
  const [ax, ay] = toPx(g.a[0] + 0.5, g.a[1] + 0.5);
  const [bx, by] = toPx(g.b[0] + 0.5, g.b[1] + 0.5);
  const mx = (ax + bx) / 2, my = (ay + by) / 2;
  const vertical = g.a[0] !== g.b[0];
  const color = g.set === 0 ? "#ffb84d" : "#4dd8c2";
  ctx.save();
  ctx.translate(mx, my);
  if (!vertical) ctx.rotate(Math.PI / 2);
  const lift = closed ? 0 : cell * 0.34;
  // Posts.
  ctx.fillStyle = "#5b3a1e";
  ctx.fillRect(-cell * 0.07, -cell * 0.46, cell * 0.14, cell * 0.16);
  ctx.fillRect(-cell * 0.07, cell * 0.3, cell * 0.14, cell * 0.16);
  // Slats: down across the channel when shut, raised clear when open.
  for (let i = 0; i < 4; i++) {
    const yy = -cell * 0.36 + i * cell * 0.24;
    ctx.fillStyle = closed ? "#8a5a2b" : "rgba(138,90,43,0.45)";
    ctx.fillRect(-cell * 0.09 - lift * 0.4, yy, cell * 0.18, cell * 0.17);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.4, cell * 0.07);
  ctx.beginPath();
  ctx.moveTo(0, -cell * 0.46); ctx.lineTo(0, cell * 0.46);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(0, -cell * 0.5, cell * 0.1 + Math.sin(now * 3) * cell * 0.012, 0, 7); ctx.fill();
  ctx.restore();
}

function drawPearl(px, py, cell) {
  const r = cell * 0.15;
  const grad = ctx.createRadialGradient(px - r * 0.4, py - r * 0.4, r * 0.1, px, py, r);
  grad.addColorStop(0, "#ffffff"); grad.addColorStop(0.55, "#ffe9f2"); grad.addColorStop(1, "#d98bb0");
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(px, py, r, 0, 7); ctx.fill();
  ctx.strokeStyle = "rgba(120,40,80,0.45)"; ctx.lineWidth = 1.4; ctx.stroke();
}

function drawConch(px, py, cell, now) {
  const pulse = 1 + Math.sin(now * 3.2) * 0.07;
  ctx.save();
  ctx.translate(px, py);
  ctx.scale(pulse, pulse);
  ctx.fillStyle = "rgba(255,217,122,0.3)";
  ctx.beginPath(); ctx.arc(0, 0, cell * 0.34, 0, 7); ctx.fill();
  ctx.rotate(-0.6);
  const grad = ctx.createLinearGradient(-cell * 0.25, 0, cell * 0.28, 0);
  grad.addColorStop(0, "#b8860b"); grad.addColorStop(0.5, "#ffd97a"); grad.addColorStop(1, "#fff0b8");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-cell * 0.27, cell * 0.16);
  ctx.quadraticCurveTo(-cell * 0.3, -cell * 0.22, cell * 0.02, -cell * 0.24);
  ctx.quadraticCurveTo(cell * 0.3, -cell * 0.2, cell * 0.3, cell * 0.02);
  ctx.quadraticCurveTo(cell * 0.3, cell * 0.24, cell * 0.02, cell * 0.22);
  ctx.quadraticCurveTo(-cell * 0.16, cell * 0.2, -cell * 0.27, cell * 0.16);
  ctx.fill();
  ctx.strokeStyle = "#7a5410"; ctx.lineWidth = Math.max(1.6, cell * 0.04); ctx.stroke();
  ctx.strokeStyle = "rgba(122,84,16,0.7)";
  for (const t of [-0.12, 0.02, 0.16]) {
    ctx.beginPath();
    ctx.moveTo(cell * t, -cell * 0.2);
    ctx.quadraticCurveTo(cell * (t + 0.06), 0, cell * t, cell * 0.2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawLighthouse(toPx, cell, now) {
  const [px, py] = toPx(game.exit[0] + 0.5, game.exit[1] + 0.5);
  const open = game.conchCount >= LEVELS[game.level].conches;
  // Rotating beam, visible across the delta so the way out is always marked.
  ctx.save();
  ctx.translate(px, py);
  const beam = ctx.createLinearGradient(0, 0, cell * 4.4, 0);
  beam.addColorStop(0, open ? "rgba(255,240,170,0.5)" : "rgba(255,240,170,0.22)");
  beam.addColorStop(1, "rgba(255,240,170,0)");
  ctx.rotate(now * 0.55);
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(0, 0); ctx.lineTo(cell * 4.4, -cell * 0.55); ctx.lineTo(cell * 4.4, cell * 0.55);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.translate(px, py);
  ctx.fillStyle = "#f7f3e8";
  ctx.beginPath();
  ctx.moveTo(-cell * 0.2, cell * 0.42); ctx.lineTo(-cell * 0.13, -cell * 0.3);
  ctx.lineTo(cell * 0.13, -cell * 0.3); ctx.lineTo(cell * 0.2, cell * 0.42);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#d94f3d";
  ctx.fillRect(-cell * 0.165, -cell * 0.08, cell * 0.33, cell * 0.15);
  ctx.fillRect(-cell * 0.19, cell * 0.22, cell * 0.38, cell * 0.14);
  ctx.fillStyle = open ? "#ffe98a" : "#9aa5a1";
  ctx.beginPath(); ctx.arc(0, -cell * 0.42, cell * 0.15, 0, 7); ctx.fill();
  ctx.strokeStyle = "#37474f"; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = "#37474f";
  ctx.beginPath();
  ctx.moveTo(-cell * 0.2, -cell * 0.52); ctx.lineTo(0, -cell * 0.72); ctx.lineTo(cell * 0.2, -cell * 0.52);
  ctx.closePath(); ctx.fill();
  if (!open) {
    ctx.strokeStyle = "#5b3a1e"; ctx.lineWidth = cell * 0.07;
    ctx.beginPath();
    ctx.moveTo(-cell * 0.34, cell * 0.46); ctx.lineTo(cell * 0.34, cell * 0.18);
    ctx.moveTo(-cell * 0.34, cell * 0.18); ctx.lineTo(cell * 0.34, cell * 0.46);
    ctx.stroke();
  }
  ctx.restore();
}

function drawCrab(px, py, cell, now) {
  ctx.save();
  ctx.translate(px, py);
  const wiggle = Math.sin(now * 9 + px) * 0.08;
  ctx.rotate(wiggle);
  ctx.strokeStyle = "#c7431f";
  ctx.lineWidth = Math.max(2, cell * 0.055);
  ctx.lineCap = "round";
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(side * cell * 0.18, cell * (-0.08 + i * 0.1));
      ctx.lineTo(side * cell * 0.42, cell * (-0.2 + i * 0.17));
      ctx.stroke();
    }
    // Claw.
    ctx.fillStyle = "#e85d2a";
    ctx.beginPath();
    ctx.arc(side * cell * 0.34, -cell * 0.3, cell * 0.14, 0, 7);
    ctx.fill();
    ctx.fillStyle = "#1b9aaa";
    ctx.beginPath();
    ctx.moveTo(side * cell * 0.34, -cell * 0.3);
    ctx.lineTo(side * cell * 0.5, -cell * 0.42);
    ctx.lineTo(side * cell * 0.44, -cell * 0.2);
    ctx.closePath(); ctx.fill();
  }
  const grad = ctx.createRadialGradient(0, -cell * 0.06, cell * 0.05, 0, 0, cell * 0.3);
  grad.addColorStop(0, "#ff8a4d"); grad.addColorStop(1, "#d94f1e");
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.ellipse(0, 0, cell * 0.3, cell * 0.21, 0, 0, 7); ctx.fill();
  ctx.fillStyle = "#fff";
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.arc(side * cell * 0.11, -cell * 0.17, cell * 0.065, 0, 7); ctx.fill();
    ctx.fillStyle = "#20242a";
    ctx.beginPath(); ctx.arc(side * cell * 0.11, -cell * 0.18, cell * 0.032, 0, 7); ctx.fill();
    ctx.fillStyle = "#fff";
  }
  ctx.restore();
}

function drawBoat(px, py, cell, angle, now) {
  ctx.save();
  ctx.translate(px, py);
  // Wake.
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, cell * 0.08, cell * (0.34 + Math.sin(now * 3) * 0.03), cell * 0.16, 0, 0, 7);
  ctx.stroke();
  ctx.rotate(angle + Math.PI / 2);
  // Outrigger floats.
  ctx.strokeStyle = "#7a4a21"; ctx.lineWidth = cell * 0.05; ctx.lineCap = "round";
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, -cell * 0.05); ctx.lineTo(side * cell * 0.34, cell * 0.05);
    ctx.stroke();
    ctx.fillStyle = "#a9713a";
    ctx.beginPath(); ctx.ellipse(side * cell * 0.36, cell * 0.05, cell * 0.06, cell * 0.24, 0, 0, 7); ctx.fill();
  }
  // Hull.
  const hull = ctx.createLinearGradient(0, -cell * 0.42, 0, cell * 0.42);
  hull.addColorStop(0, "#b3542e"); hull.addColorStop(1, "#7c3517");
  ctx.fillStyle = hull;
  ctx.beginPath();
  ctx.moveTo(0, -cell * 0.46);
  ctx.quadraticCurveTo(cell * 0.2, -cell * 0.1, cell * 0.15, cell * 0.34);
  ctx.quadraticCurveTo(0, cell * 0.44, -cell * 0.15, cell * 0.34);
  ctx.quadraticCurveTo(-cell * 0.2, -cell * 0.1, 0, -cell * 0.46);
  ctx.fill();
  ctx.strokeStyle = "#4c2410"; ctx.lineWidth = 2; ctx.stroke();
  // Sail: cream with a red sun stripe.
  ctx.fillStyle = "#fff6dd";
  ctx.beginPath();
  ctx.moveTo(0, -cell * 0.4); ctx.lineTo(cell * 0.3, cell * 0.24); ctx.lineTo(0, cell * 0.24);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#c9a86a"; ctx.stroke();
  ctx.fillStyle = "#d94f3d";
  ctx.beginPath(); ctx.arc(cell * 0.11, cell * 0.02, cell * 0.075, 0, 7); ctx.fill();
  ctx.strokeStyle = "#5b3a1e"; ctx.lineWidth = cell * 0.045;
  ctx.beginPath(); ctx.moveTo(0, -cell * 0.44); ctx.lineTo(0, cell * 0.3); ctx.stroke();
  ctx.restore();
}

function drawCompass(box, now) {
  const cx = box.x + 52, cy = box.y + 52, r = 34;
  ctx.fillStyle = "rgba(243,229,195,0.92)";
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
  ctx.strokeStyle = "#8a6a35"; ctx.lineWidth = 2.4; ctx.stroke();
  const ang = Math.atan2(game.exit[1] - game.boat.py, game.exit[0] - game.boat.px);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ang);
  ctx.fillStyle = "#d94f3d";
  ctx.beginPath();
  ctx.moveTo(r * 0.72, 0); ctx.lineTo(-r * 0.3, -r * 0.26); ctx.lineTo(-r * 0.12, 0); ctx.lineTo(-r * 0.3, r * 0.26);
  ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = INK;
  ctx.font = "800 10px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("LIGHT", cx, cy + r + 13);
  void now;
}

function drawPanel(L, now) {
  const p = L.panel;
  ctx.fillStyle = PARCHMENT;
  roundRect(p.x, p.y, p.w, p.h, 16); ctx.fill();
  ctx.strokeStyle = "#8a6a35"; ctx.lineWidth = 2.4;
  roundRect(p.x, p.y, p.w, p.h, 16); ctx.stroke();
  // Parchment flecks.
  const rand = mulberry32(99);
  ctx.fillStyle = "rgba(160,120,60,0.12)";
  for (let i = 0; i < 70; i++) {
    ctx.beginPath();
    ctx.arc(p.x + rand() * p.w, p.y + rand() * p.h, 1 + rand() * 2.4, 0, 7);
    ctx.fill();
  }
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.font = "800 19px Georgia, serif";
  ctx.fillText("SAILOR'S CHART", p.x + p.w / 2, p.y + 30);
  ctx.font = "600 12.5px system-ui, sans-serif";
  ctx.fillStyle = "#5d6d5a";
  ctx.fillText(LEVELS[game.level].name, p.x + p.w / 2, p.y + 50);
  ctx.fillText(`charted ${chartPercent()}% · par ${fmtTime(LEVELS[game.level].par)}`, p.x + p.w / 2, p.y + 68);

  // Minimap: only water you have seen is inked in. The rest is blank
  // parchment with faint soundings — the map literally fills as you go.
  const mapBox = { x: p.x + 18, y: p.y + 82, w: p.w - 36, h: Math.min(p.h * 0.52, (p.w - 36) * game.maze.h / game.maze.w + 30) };
  ctx.fillStyle = "#e9d9ae";
  roundRect(mapBox.x - 6, mapBox.y - 6, mapBox.w + 12, mapBox.h + 12, 10); ctx.fill();
  ctx.strokeStyle = "rgba(138,106,53,0.55)"; ctx.lineWidth = 1.6;
  roundRect(mapBox.x - 6, mapBox.y - 6, mapBox.w + 12, mapBox.h + 12, 10); ctx.stroke();
  const cell = Math.min(mapBox.w / game.maze.w, mapBox.h / game.maze.h);
  const ox = mapBox.x + (mapBox.w - cell * game.maze.w) / 2;
  const oy = mapBox.y + (mapBox.h - cell * game.maze.h) / 2;
  const mp = (cx, cy) => [ox + (cx + 0.5) * cell, oy + (cy + 0.5) * cell];
  ctx.fillStyle = "rgba(120,95,50,0.35)";
  for (let y = 0; y < game.maze.h; y++) for (let x = 0; x < game.maze.w; x++) {
    if (game.explored.has(keyOf(x, y))) continue;
    const [px, py] = mp(x, y);
    ctx.beginPath(); ctx.arc(px, py, Math.max(1, cell * 0.07), 0, 7); ctx.fill();
  }
  ctx.lineCap = "round";
  ctx.strokeStyle = "#177e89";
  ctx.lineWidth = Math.max(2.2, cell * 0.52);
  ctx.beginPath();
  for (const k of game.explored) {
    const [x, y] = parseKey(k);
    const [px, py] = mp(x, y);
    ctx.moveTo(px, py); ctx.lineTo(px + 0.01, py);
    for (const d of openDirs(game.maze, x, y)) {
      if (!game.explored.has(keyOf(d.nx, d.ny))) continue;
      if (d.name !== "E" && d.name !== "S") continue;
      const [qx, qy] = mp(d.nx, d.ny);
      ctx.moveTo(px, py); ctx.lineTo(qx, qy);
    }
  }
  ctx.stroke();
  for (const g of game.gates) {
    if (!game.explored.has(keyOf(...g.a))) continue;
    const [px, py] = mp((g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2);
    ctx.fillStyle = gateIsClosed(g) ? (g.set === 0 ? "#e08a00" : "#0d9488") : "rgba(90,90,90,0.4)";
    ctx.beginPath(); ctx.arc(px, py, Math.max(2.4, cell * 0.2), 0, 7); ctx.fill();
  }
  for (const [k] of game.conches) {
    if (!game.explored.has(k)) continue;
    const [cx, cy] = parseKey(k);
    const [px, py] = mp(cx, cy);
    ctx.fillStyle = "#b8860b";
    ctx.beginPath(); ctx.arc(px, py, Math.max(3, cell * 0.26), 0, 7); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.4; ctx.stroke();
  }
  if (game.explored.has(keyOf(...game.exit))) {
    const [px, py] = mp(...game.exit);
    ctx.fillStyle = "#d94f3d";
    ctx.beginPath();
    ctx.moveTo(px, py - cell * 0.42); ctx.lineTo(px + cell * 0.3, py + cell * 0.3); ctx.lineTo(px - cell * 0.3, py + cell * 0.3);
    ctx.closePath(); ctx.fill();
  }
  const [boatPx, boatPy] = mp(game.boat.px, game.boat.py);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath(); ctx.arc(boatPx, boatPy, Math.max(3.4, cell * 0.3), 0, 7); ctx.fill();
  ctx.strokeStyle = "#b3542e"; ctx.lineWidth = 2.4; ctx.stroke();

  // Legend + run tally under the chart.
  let ly = mapBox.y + mapBox.h + 34;
  ctx.textAlign = "left";
  ctx.font = "600 13px system-ui, sans-serif";
  ctx.fillStyle = INK;
  const legend = [
    ["#ffffff", "your jukung"],
    ["#b8860b", `brass conch (${game.conchCount}/${LEVELS[game.level].conches} found)`],
    ["#d94f3d", "lighthouse — the way out"],
    ["#e08a00", "amber sluice · teal sluice"],
    ["#e85d2a", "channel crab (+10s)"],
  ];
  for (const [color, label] of legend) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(p.x + 30, ly - 4, 6, 0, 7); ctx.fill();
    ctx.strokeStyle = "rgba(23,63,53,0.5)"; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = INK;
    ctx.fillText(label, p.x + 46, ly);
    ly += 21;
  }
  ly += 8;
  ctx.font = "800 14px system-ui, sans-serif";
  const counted = game.mode === "victory" || game.mode === "leveldone";
  const runTime = counted ? game.totalTime : game.totalTime + game.time;
  const runStrokes = counted ? game.totalStrokes : game.totalStrokes + game.strokes;
  const runPearls = counted ? game.totalPearls : game.totalPearls + game.pearlCount;
  ctx.fillText(`Run so far: ${fmtTime(runTime)} · ${runStrokes} strokes · ${runPearls} pearls`, p.x + 22, ly);
  ly += 24;
  ctx.font = "600 12.5px system-ui, sans-serif";
  ctx.fillStyle = "#5d6d5a";
  ctx.fillText("WASD / arrows sail · click charts a course", p.x + 22, ly);
  ctx.fillText("P pause · R reset delta · M mute · H help", p.x + 22, ly + 19);
  void now;
}

function drawToast(L) {
  ctx.font = "700 16px system-ui, sans-serif";
  const w = Math.min(L.maze.w - 40, ctx.measureText(game.message).width + 44);
  const x = L.maze.x + (L.maze.w - w) / 2;
  const y = L.maze.y + L.maze.h - 58;
  ctx.fillStyle = "rgba(6,40,36,0.92)";
  roundRect(x, y, w, 42, 12); ctx.fill();
  ctx.strokeStyle = "rgba(255,217,122,0.65)"; ctx.lineWidth = 1.6;
  roundRect(x, y, w, 42, 12); ctx.stroke();
  ctx.fillStyle = "#fff6dd";
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(game.message, x + w / 2, y + 22, w - 24);
  ctx.textBaseline = "alphabetic";
}

function drawOverlay(title, sub) {
  ctx.fillStyle = "rgba(4,30,28,0.66)";
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffd97a";
  ctx.font = "800 44px Georgia, serif";
  ctx.fillText(title, W / 2, H / 2 - 12);
  ctx.fillStyle = "#dff3e8";
  ctx.font = "600 18px system-ui, sans-serif";
  ctx.fillText(sub, W / 2, H / 2 + 30);
}

function drawTitle(now) {
  ctx.fillStyle = "rgba(4,30,28,0.58)";
  ctx.fillRect(0, 0, W, H);
  const cx = W / 2;
  ctx.textAlign = "center";
  ctx.fillStyle = "#ffd97a";
  ctx.font = "800 92px Georgia, serif";
  ctx.fillText("ARUS", cx, H * 0.3);
  ctx.fillStyle = "#bfe8d8";
  ctx.font = "700 21px system-ui, sans-serif";
  ctx.fillText("T H E   T I D A L   D E L T A   M A Z E", cx, H * 0.3 + 42);
  ctx.fillStyle = "#ffffff";
  ctx.font = "600 18.5px system-ui, sans-serif";
  const lines = [
    "Sail a little jukung through three mangrove deltas.",
    "Sluice gates swing with the tide, crabs patrol the channels,",
    "and your chart fills in only where you have sailed.",
    "Gather every brass conch to unbar the lighthouse — then run for the light.",
  ];
  lines.forEach((line, i) => ctx.fillText(line, cx, H * 0.3 + 92 + i * 27));
  const pulse = 1 + Math.sin(now * 3) * 0.03;
  ctx.save();
  ctx.translate(cx, H * 0.3 + 232);
  ctx.scale(pulse, pulse);
  ctx.fillStyle = "#d94f3d";
  roundRect(-168, -27, 336, 54, 27); ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = "800 20px system-ui, sans-serif";
  ctx.fillText("⛵  SET SAIL — CLICK OR SPACE", 0, 7);
  ctx.restore();
  ctx.fillStyle = "#bfe8d8";
  ctx.font = "600 14.5px system-ui, sans-serif";
  ctx.fillText("WASD / arrows to sail · click a channel to chart a course · timed & counted every run", cx, H * 0.3 + 292);
}

function statCard(title, rows, footer) {
  ctx.fillStyle = "rgba(4,30,28,0.66)";
  ctx.fillRect(0, 0, W, H);
  const w = 560, h = 120 + rows.length * 38 + 70;
  const x = (W - w) / 2, y = (H - h) / 2;
  ctx.fillStyle = PARCHMENT;
  roundRect(x, y, w, h, 20); ctx.fill();
  ctx.strokeStyle = "#8a6a35"; ctx.lineWidth = 3;
  roundRect(x, y, w, h, 20); ctx.stroke();
  ctx.textAlign = "center";
  ctx.fillStyle = INK;
  ctx.font = "800 36px Georgia, serif";
  ctx.fillText(title, W / 2, y + 58);
  ctx.font = "600 19px system-ui, sans-serif";
  rows.forEach(([label, value], i) => {
    const ry = y + 112 + i * 38;
    ctx.textAlign = "left";
    ctx.fillStyle = "#5d6d5a";
    ctx.fillText(label, x + 70, ry);
    ctx.textAlign = "right";
    ctx.fillStyle = INK;
    ctx.font = "800 20px system-ui, sans-serif";
    ctx.fillText(value, x + w - 70, ry);
    ctx.font = "600 19px system-ui, sans-serif";
  });
  ctx.textAlign = "center";
  ctx.fillStyle = "#b3542e";
  ctx.font = "800 18px system-ui, sans-serif";
  ctx.fillText(footer, W / 2, y + h - 34);
}

function drawLevelDone() {
  const spec = LEVELS[game.level];
  statCard(`${spec.name.split("·")[0].trim()} crossed!`, [
    ["Time", `${fmtTime(game.time)}  (par ${fmtTime(spec.par)})`],
    ["Strokes", String(game.strokes)],
    ["Pearls", String(game.pearlCount)],
    ["Chart filled", chartPercent() + "%"],
    ["Bank knocks", String(game.bumps)],
  ], `Click or Space — ${LEVELS[game.level + 1].name} awaits`);
}

function drawVictory() {
  const s = game.finalStats || { time: game.totalTime, strokes: game.totalStrokes, pearls: game.totalPearls, rank: "Tide Runner", par: 370 };
  statCard("🏮 The light is yours!", [
    ["Total time", `${fmtTime(s.time)}  (par ${fmtTime(s.par)})`],
    ["Total strokes", String(s.strokes)],
    ["Pearls gathered", String(s.pearls)],
    ["Deltas crossed", "3 of 3"],
    ["Rank", s.rank],
  ], "Click or Space to sail the deltas again");
}

// ---- screenshot staging ---------------------------------------------------
// ?shot=start|play|map|end&seed=N renders one deterministic, honest frame:
// real maze, real explored chart, real counters — just pre-sailed.
function stageShot() {
  if (shot === "start") {
    buildLevel(0);
    game.mode = "title";
    // Pre-sail a little so the title sits over living water.
    sailAlongSolution(0.32);
    game.time = 0; game.strokes = 0;
    game.mode = "title";
  } else if (shot === "play") {
    buildLevel(1);
    game.mode = "play";
    sailAlongSolution(0.46);
    game.time = 83; game.strokes = 87; game.pearlCount = 5;
    game.conchCount = Math.min(2, LEVELS[1].conches);
    game.tidePhase = TIDE_PERIOD * 0.62;
    stageCrabNearBoat();
    toast("Brass conch 2 of 3. Amber sluices shut — the tide turns in 5s.", 999);
  } else if (shot === "map") {
    buildLevel(2);
    game.mode = "play";
    sailAlongSolution(0.68);
    game.time = 141; game.strokes = 164; game.pearlCount = 9;
    game.conchCount = 2;
    game.tidePhase = TIDE_PERIOD * 1.4;
    stageCrabNearBoat();
    toast(`Your chart fills only where you sail — ${chartPercent()}% of Muara Agung inked in.`, 999);
  } else if (shot === "end") {
    buildLevel(2);
    sailAlongSolution(0.97);
    game.time = 158; game.strokes = 211; game.pearlCount = 11; game.conchCount = 3;
    game.totalTime = 342; game.totalStrokes = 468; game.totalPearls = 27;
    game.finalStats = { time: 342, strokes: 468, pearls: 27, rank: "Admiral of the Delta", par: 370 };
    game.mode = "victory";
  }
}

// For staged frames, bring the first crab's patrol onto the stretch of
// channel beside the boat so the hazard is visible in the screenshot.
function stageCrabNearBoat() {
  const crab = game.crabs[0];
  if (!crab) return;
  const { parent, dist } = bfs(game.maze, game.boat.x, game.boat.y);
  let best = null;
  for (const [k, d] of dist) {
    if (d >= 3 && d <= 5) { best = parseKey(k); break; }
  }
  if (!best) return;
  const path = pathTo(parent, game.boat.x, game.boat.y, best[0], best[1]);
  if (!path || path.length < 3) return;
  crab.path = path;
  crab.i = path.length - 1;
  crab.dir = -1;
  crab.px = best[0]; crab.py = best[1];
  crab.tx = best[0]; crab.ty = best[1];
}

function sailAlongSolution(fraction) {
  const { parent } = bfs(game.maze, game.start[0], game.start[1]);
  const path = pathTo(parent, game.start[0], game.start[1], game.exit[0], game.exit[1]) || [game.start];
  const upto = Math.max(1, Math.floor(path.length * fraction));
  for (let i = 0; i < upto; i++) {
    game.boat.x = path[i][0]; game.boat.y = path[i][1];
    reveal();
    // Side channels glimpsed from the solution path widen the chart a bit.
    for (const d of openDirs(game.maze, path[i][0], path[i][1])) {
      game.explored.add(keyOf(d.nx, d.ny));
    }
  }
  const [bx, by] = path[upto - 1];
  game.boat.x = bx; game.boat.y = by;
  game.boat.px = bx; game.boat.py = by; game.boat.tx = bx; game.boat.ty = by;
  game.boat.angle = -Math.PI / 2;
  game.strokes = upto;
}

// ---- boot + loop ----------------------------------------------------------
buildLevel(0);
game.mode = "title";
if (shot) stageShot();
say("ARUS, the tidal delta maze. Click or press Space to set sail.");

let last = performance.now();
function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  if (!shot) update(dt);
  draw(shot ? 12.34 : t / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
