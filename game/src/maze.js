// ARUS maze generation: a braided labyrinth of tidal channels.
// Walls are a bitmask per cell: N=1, E=2, S=4, W=8. A set bit is mangrove bank.
export const DIRS = [
  { name: "N", dx: 0, dy: -1, bit: 1, opp: 4 },
  { name: "E", dx: 1, dy: 0, bit: 2, opp: 8 },
  { name: "S", dx: 0, dy: 1, bit: 4, opp: 1 },
  { name: "W", dx: -1, dy: 0, bit: 8, opp: 2 },
];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const keyOf = (x, y) => x + "," + y;
export const parseKey = (k) => k.split(",").map(Number);

export function generateMaze(w, h, seed, braidChance = 0.14) {
  const rand = mulberry32(seed);
  const walls = new Array(w * h).fill(15);
  const seen = new Array(w * h).fill(false);
  const idx = (x, y) => y * w + x;
  const stack = [[0, h - 1]];
  seen[idx(0, h - 1)] = true;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const options = DIRS.filter((d) => {
      const nx = x + d.dx, ny = y + d.dy;
      return nx >= 0 && ny >= 0 && nx < w && ny < h && !seen[idx(nx, ny)];
    });
    if (!options.length) { stack.pop(); continue; }
    const d = options[Math.floor(rand() * options.length)];
    const nx = x + d.dx, ny = y + d.dy;
    walls[idx(x, y)] &= ~d.bit;
    walls[idx(nx, ny)] &= ~d.opp;
    seen[idx(nx, ny)] = true;
    stack.push([nx, ny]);
  }
  // Braiding knocks extra holes in dead ends, so a closed tide gate or a
  // patrolling crab never makes the delta unsolvable — there is always
  // another channel, if you can find it on your half-drawn chart.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (const d of [DIRS[1], DIRS[2]]) {
        const nx = x + d.dx, ny = y + d.dy;
        if (nx >= w || ny >= h) continue;
        if ((walls[idx(x, y)] & d.bit) && rand() < braidChance) {
          walls[idx(x, y)] &= ~d.bit;
          walls[idx(nx, ny)] &= ~d.opp;
        }
      }
    }
  }
  return { w, h, walls, rand };
}

export function openDirs(maze, x, y, blockedEdges = null) {
  const out = [];
  for (const d of DIRS) {
    const nx = x + d.dx, ny = y + d.dy;
    if (nx < 0 || ny < 0 || nx >= maze.w || ny >= maze.h) continue;
    if (maze.walls[y * maze.w + x] & d.bit) continue;
    if (blockedEdges && blockedEdges.has(edgeKey(x, y, nx, ny))) continue;
    out.push({ ...d, nx, ny });
  }
  return out;
}

export function edgeKey(x1, y1, x2, y2) {
  const a = keyOf(x1, y1), b = keyOf(x2, y2);
  return a < b ? a + "|" + b : b + "|" + a;
}

// Breadth-first distances / parent map from a cell, honouring closed gates.
export function bfs(maze, sx, sy, blockedEdges = null) {
  const dist = new Map([[keyOf(sx, sy), 0]]);
  const parent = new Map();
  const queue = [[sx, sy]];
  for (let head = 0; head < queue.length; head++) {
    const [x, y] = queue[head];
    for (const d of openDirs(maze, x, y, blockedEdges)) {
      const k = keyOf(d.nx, d.ny);
      if (dist.has(k)) continue;
      dist.set(k, dist.get(keyOf(x, y)) + 1);
      parent.set(k, keyOf(x, y));
      queue.push([d.nx, d.ny]);
    }
  }
  return { dist, parent };
}

export function pathTo(parent, sx, sy, tx, ty) {
  const path = [];
  let cur = keyOf(tx, ty);
  if (cur !== keyOf(sx, sy) && !parent.has(cur)) return null;
  while (cur) {
    path.push(parseKey(cur));
    if (cur === keyOf(sx, sy)) break;
    cur = parent.get(cur);
  }
  return path.reverse();
}

// Pick spread-out far cells for conch keys, pearls and crab patrol ends:
// far from the start, far from each other, never on the exit itself.
export function scatter(maze, dist, rand, count, minDist, taken) {
  const candidates = [];
  for (const [k, d] of dist) {
    if (d >= minDist && !taken.has(k)) candidates.push([k, d]);
  }
  candidates.sort((a, b) => b[1] - a[1]);
  const picked = [];
  const pool = candidates.slice(0, Math.max(count * 14, 40));
  while (picked.length < count && pool.length) {
    const i = Math.floor(rand() * pool.length);
    const [k] = pool.splice(i, 1)[0];
    const [x, y] = parseKey(k);
    if (picked.some(([px, py]) => Math.abs(px - x) + Math.abs(py - y) < 5)) continue;
    picked.push([x, y]);
    taken.add(k);
  }
  return picked;
}
