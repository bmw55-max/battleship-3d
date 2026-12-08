// Computer opponent using a probability-density search over every piece that could still be hidden.
// Cell states: 0 unknown, 1 miss / known empty, 2 hit (piece not yet destroyed), 3 destroyed, 5 spotted by recon
export class AI {
  constructor(pieces, terrain) {
    this.grid = Array.from({ length: 10 }, () => Array(10).fill(0));
    this.terrain = terrain || this.grid.map((row) => row.map(() => 0));
    this.remaining = pieces.map((p) => ({ key: p.key, kind: p.kind, placements: this._placements(p) }));
  }

  _placements(p) {
    const out = [];
    const land = p.kind === 'land';
    const ok = (cells) => cells.every(([r, c]) => r <= 9 && c <= 9 && (this.terrain[r][c] === 1) === land);
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      if (p.shape === 'square') { const cells = [[r, c], [r, c + 1], [r + 1, c], [r + 1, c + 1]]; if (ok(cells)) out.push(cells); continue; }
      for (const horiz of p.len > 1 ? [true, false] : [true]) {
        const cells = [];
        for (let i = 0; i < p.len; i++) cells.push(horiz ? [r, c + i] : [r + i, c]);
        if (ok(cells)) out.push(cells);
      }
    }
    return out;
  }

  hasOpenHits() { return this.grid.some((row) => row.includes(2) || row.includes(5)); }

  scores() {
    const score = Array.from({ length: 10 }, () => Array(10).fill(0));
    const open = this.hasOpenHits();
    for (const p of this.remaining) {
      for (const cells of p.placements) {
        let blocked = false, hits = 0;
        for (const [r, c] of cells) {
          const s = this.grid[r][c];
          if (s === 1 || s === 3) { blocked = true; break; }
          if (s === 2 || s === 5) hits++;
        }
        if (blocked || (open && hits === 0)) continue;
        const w = open ? hits * hits * 10 : 1;
        for (const [r, c] of cells) if (this.grid[r][c] === 0) score[r][c] += w;
      }
    }
    return score;
  }

  next() {
    const spotted = [];
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) if (this.grid[r][c] === 5) spotted.push([r, c]);
    if (spotted.length) return spotted[Math.floor(Math.random() * spotted.length)];
    const score = this.scores();
    let best = -1, picks = [];
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      if (this.grid[r][c] !== 0) continue;
      const s = score[r][c] + Math.random() * 0.5;
      if (s > best + 1e-9) { best = s; picks = [[r, c]]; }
    }
    if (!picks.length || best <= 0.5) {
      picks = [];
      for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) if (this.grid[r][c] === 0) picks.push([r, c]);
    }
    return picks[Math.floor(Math.random() * picks.length)];
  }

  // Top-left corner of the n×n window most likely to contain targets.
  bestArea(n) {
    const score = this.scores();
    let best = -1, at = [0, 0];
    for (let r = 0; r <= 10 - n; r++) for (let c = 0; c <= 10 - n; c++) {
      let s = Math.random() * 0.5;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const g = this.grid[r + i][c + j];
        s += g === 5 ? 50 : g === 0 ? score[r + i][c + j] : 0;
      }
      if (s > best) { best = s; at = [r, c]; }
    }
    return at;
  }

  report(r, c, hit, sunk) {
    this.grid[r][c] = hit ? 2 : 1;
    if (sunk) {
      for (const [rr, cc] of sunk.cells) this.grid[rr][cc] = 3;
      const i = this.remaining.findIndex((p) => p.key === sunk.key);
      if (i >= 0) this.remaining.splice(i, 1);
    }
  }

  scan(cells, occupied) {
    const occ = new Set(occupied.map(([r, c]) => r * 10 + c));
    for (const [r, c] of cells) if (this.grid[r][c] === 0) this.grid[r][c] = occ.has(r * 10 + c) ? 5 : 1;
  }
}
