// Cube logic: scramble generator + a sticker-based 3x3 simulator for the preview.
'use strict';

const Cube = (() => {
  const FACES = ['U', 'D', 'L', 'R', 'F', 'B'];
  const AXIS = { U: 'y', D: 'y', L: 'x', R: 'x', F: 'z', B: 'z' };
  const COLORS = { U: '#f4f4f4', D: '#ffd500', L: '#ff6a00', R: '#e8112d', F: '#00b04f', B: '#0a5cff' };

  // Random-move scramble, never repeating a face or doing 3 moves on one axis in a row.
  function scramble(len = 20) {
    const moves = [];
    while (moves.length < len) {
      const f = FACES[Math.floor(Math.random() * 6)];
      const prev = moves[moves.length - 1];
      const prev2 = moves[moves.length - 2];
      if (prev && prev[0] === f) continue;
      if (prev && prev2 && AXIS[prev[0]] === AXIS[f] && AXIS[prev2[0]] === AXIS[f]) continue;
      moves.push(f + ['', "'", '2'][Math.floor(Math.random() * 3)]);
    }
    return moves.join(' ');
  }

  // Each sticker: cubie position {x,y,z} in -1..1, outward normal n, color c.
  function solved() {
    const s = [];
    const normals = { U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1] };
    for (const [face, n] of Object.entries(normals))
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++) {
          const p = n.map(v => v);
          const free = [0, 1, 2].filter(i => n[i] === 0);
          p[free[0]] = a; p[free[1]] = b;
          s.push({ p, n: [...n], c: face });
        }
    return s;
  }

  // clockwise quarter turn, looking from the positive end of the axis
  const ROT = {
    x: ([x, y, z]) => [x, z, -y],
    y: ([x, y, z]) => [-z, y, x],
    z: ([x, y, z]) => [y, -x, z],
  };
  const LAYER = { R: [0, 1], L: [0, -1], U: [1, 1], D: [1, -1], F: [2, 1], B: [2, -1] };

  function apply(stickers, alg) {
    for (const mv of alg.trim().split(/\s+/).filter(Boolean)) {
      const f = mv[0];
      const [axisIdx, side] = LAYER[f];
      let turns = mv.includes('2') ? 2 : mv.includes("'") ? 3 : 1;
      if (side < 0) turns = (4 - turns) % 4 || 4; // L/D/B turn the other way round the axis
      const rot = ROT['xyz'[axisIdx]];
      for (const s of stickers) {
        if (s.p[axisIdx] !== side) continue;
        for (let t = 0; t < turns % 4; t++) { s.p = rot(s.p); s.n = rot(s.n); }
      }
    }
    return stickers;
  }

  // Map each sticker to [face, row, col] in the unfolded net.
  function place(s) {
    const [x, y, z] = s.p, [nx, ny, nz] = s.n;
    if (ny === 1) return ['U', z + 1, x + 1];
    if (ny === -1) return ['D', 1 - z, x + 1];
    if (nz === 1) return ['F', 1 - y, x + 1];
    if (nz === -1) return ['B', 1 - y, 1 - x];
    if (nx === 1) return ['R', 1 - y, 1 - z];
    return ['L', 1 - y, z + 1];
  }

  function faceGrid(alg) {
    const grid = {};
    for (const f of FACES) grid[f] = [[], [], []];
    for (const s of apply(solved(), alg)) {
      const [f, r, c] = place(s);
      grid[f][r][c] = s.c;
    }
    return grid;
  }

  // Draw the classic cross-shaped net into a container.
  function renderNet(el, alg) {
    const grid = faceGrid(alg);
    const pos = { U: [1, 2], L: [2, 1], F: [2, 2], R: [2, 3], B: [2, 4], D: [3, 2] };
    el.innerHTML = '';
    for (const f of FACES) {
      const face = document.createElement('div');
      face.className = 'net-face';
      face.style.gridRow = pos[f][0];
      face.style.gridColumn = pos[f][1];
      for (const row of grid[f]) for (const c of row) {
        const st = document.createElement('i');
        st.style.background = COLORS[c];
        face.appendChild(st);
      }
      el.appendChild(face);
    }
  }

  // Build a 3D CSS cube (used as the spinning logo).
  function build3D(el) {
    el.innerHTML = '';
    for (const f of FACES) {
      const face = document.createElement('div');
      face.className = 'cf cf-' + f;
      for (let i = 0; i < 9; i++) {
        const st = document.createElement('i');
        st.style.background = COLORS[f];
        st.style.animationDelay = (Math.random() * 6).toFixed(2) + 's';
        face.appendChild(st);
      }
      el.appendChild(face);
    }
  }

  return { scramble, renderNet, build3D, COLORS };
})();
