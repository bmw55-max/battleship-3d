// Computer opponent using a probability-density search.
// Cell states: 0 unknown, 1 miss, 2 hit (ship not yet sunk), 3 sunk
export class AI {
  constructor(shipLens) {
    this.grid = Array.from({ length: 10 }, () => Array(10).fill(0));
    this.remaining = [...shipLens];
  }

  next() {
    const score = Array.from({ length: 10 }, () => Array(10).fill(0));
    const hasOpenHits = this.grid.some((row) => row.includes(2));
    for (const len of this.remaining) {
      for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) for (const horiz of [true, false]) {
        const cells = [];
        let ok = true, hits = 0;
        for (let i = 0; i < len; i++) {
          const rr = horiz ? r : r + i, cc = horiz ? c + i : c;
          if (rr > 9 || cc > 9) { ok = false; break; }
          const s = this.grid[rr][cc];
          if (s === 1 || s === 3) { ok = false; break; }
          if (s === 2) hits++;
          cells.push([rr, cc]);
        }
        if (!ok) continue;
        if (hasOpenHits && hits === 0) continue;
        const w = hasOpenHits ? hits * hits * 10 : 1;
        for (const [rr, cc] of cells) if (this.grid[rr][cc] === 0) score[rr][cc] += w;
      }
    }
    let best = -1, picks = [];
    for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) {
      if (this.grid[r][c] !== 0) continue;
      const s = score[r][c] + Math.random() * 0.5;
      if (s > best + 1e-9) { best = s; picks = [[r, c]]; }
    }
    if (!picks.length || best <= 0.5) {
      // fallback: any unknown cell
      for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) if (this.grid[r][c] === 0) picks.push([r, c]);
    }
    return picks[Math.floor(Math.random() * picks.length)];
  }

  report(r, c, hit, sunk) {
    this.grid[r][c] = hit ? 2 : 1;
    if (sunk) {
      for (const [rr, cc] of sunk.cells) this.grid[rr][cc] = 3;
      const i = this.remaining.indexOf(sunk.len);
      if (i >= 0) this.remaining.splice(i, 1);
    }
  }
}
