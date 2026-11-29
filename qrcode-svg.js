// Pure offline ISO/IEC 18004 QR Code (Byte mode, ECC Level L, Versions 1..14) -> SVG renderer
// Zero external dependencies; guarantees crisp, scannable QR codes for LAN/Tailscale pairing URLs.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    for (let j = 0; j < ecLen - 1; j++) res[j] = res[j + 1];
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return res;
}

// Level L table for Versions 1..14: [version, totalCodewords, ecPerBlock, [[numBlocks, dataCodewords], ...]]
const VERSION_TABLE_L = [
  null,
  { total: 26, ecPerBlock: 7, groups: [[1, 19]] },
  { total: 44, ecPerBlock: 10, groups: [[1, 34]] },
  { total: 70, ecPerBlock: 15, groups: [[1, 55]] },
  { total: 100, ecPerBlock: 20, groups: [[1, 80]] },
  { total: 134, ecPerBlock: 26, groups: [[1, 108]] },
  { total: 172, ecPerBlock: 18, groups: [[2, 68]] },
  { total: 196, ecPerBlock: 20, groups: [[2, 78]] },
  { total: 242, ecPerBlock: 24, groups: [[2, 97]] },
  { total: 292, ecPerBlock: 30, groups: [[2, 116]] },
  { total: 346, ecPerBlock: 18, groups: [[2, 68], [2, 69]] },
  { total: 404, ecPerBlock: 20, groups: [[4, 81]] },
  { total: 466, ecPerBlock: 24, groups: [[2, 92], [2, 93]] },
  { total: 532, ecPerBlock: 26, groups: [[4, 107]] },
  { total: 581, ecPerBlock: 30, groups: [[3, 115], [1, 116]] }
];

const ALIGNMENT_CENTERS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66]
];

function getDataCapacity(version) {
  const spec = VERSION_TABLE_L[version];
  return spec.groups.reduce((sum, [n, d]) => sum + n * d, 0);
}

function pickVersion(byteLen) {
  for (let v = 1; v < VERSION_TABLE_L.length; v++) {
    const cap = getDataCapacity(v);
    const charCountBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + charCountBits + byteLen * 8;
    if (Math.ceil(neededBits / 8) <= cap) return v;
  }
  throw new Error('QR payload too long');
}

function encodeDataCodewords(bytes, version) {
  const cap = getDataCapacity(version);
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  // Mode indicator: Byte = 0100
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  // Terminator (up to 4 zeros)
  const totalBits = cap * 8;
  const term = Math.min(4, totalBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);
  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
    out.push(byte);
  }
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (out.length < cap) {
    out.push(padBytes[pi++ % 2]);
  }
  return out;
}

function interleaveBlocks(dataCodewords, version) {
  const spec = VERSION_TABLE_L[version];
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const [count, len] of spec.groups) {
    for (let b = 0; b < count; b++) {
      const slice = dataCodewords.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, spec.ecPerBlock));
    }
  }
  const result = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) result.push(blk[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const blk of ecBlocks) {
      result.push(blk[i]);
    }
  }
  return result;
}

function formatBits(eccLevelBits, maskPattern) {
  const data = (eccLevelBits << 3) | maskPattern;
  let rem = data << 10;
  const gen = 0b10100110111;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= gen << (i - 10);
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function versionBits(version) {
  let rem = version << 12;
  const gen = 0b1111100100101;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= gen << (i - 12);
  }
  return (version << 12) | rem;
}

function buildMatrix(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  const version = pickVersion(bytes.length);
  const size = version * 4 + 17;
  const dataCw = encodeDataCodewords(bytes, version);
  const finalCw = interleaveBlocks(dataCw, version);

  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark =
          inOuter &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns (only skip the 3 finder corners; MUST draw over row/col 6 timing patterns for V7+!)
  const centers = ALIGNMENT_CENTERS[version] || [];
  const lastIdx = centers.length - 1;
  for (let ri = 0; ri < centers.length; ri++) {
    for (let ci = 0; ci < centers.length; ci++) {
      if ((ri === 0 && ci === 0) || (ri === 0 && ci === lastIdx) || (ri === lastIdx && ci === 0)) continue;
      const r = centers[ri];
      const c = centers[ci];
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, dark);
        }
      }
    }
  }

  // Reserve format info areas + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = size - 8; i < size; i++) {
    setFunc(8, i, false);
    setFunc(i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Version info for version >= 7
  if (version >= 7) {
    const vb = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = ((vb >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits in zigzag
  const bitStream = [];
  for (const cw of finalCw) {
    for (let i = 7; i >= 0; i--) bitStream.push((cw >>> i) & 1);
  }
  let bi = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let colOff = 0; colOff < 2; colOff++) {
        const c = right - colOff;
        if (!isFunc[r][c]) {
          modules[r][c] = bi < bitStream.length ? bitStream[bi++] : 0;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate masks 0..7 and pick lowest penalty
  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ];

  let bestMask = 0;
  let bestScore = Infinity;
  let bestGrid = null;

  for (let m = 0; m < 8; m++) {
    const grid = modules.map((row) => Uint8Array.from(row));
    const fn = maskFns[m];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && fn(r, c)) grid[r][c] ^= 1;
      }
    }
    // Write format info (ECC L = 01)
    const fb = formatBits(0b01, m);
    for (let i = 0; i < 15; i++) {
      const bit = (fb >>> i) & 1;
      // Vertical strip near top-left & bottom-left
      if (i < 6) grid[i][8] = bit;
      else if (i < 8) grid[i + 1][8] = bit;
      else grid[size - 15 + i][8] = bit;
      // Horizontal strip near top-right & top-left
      if (i < 8) grid[8][size - 1 - i] = bit;
      else if (i < 9) grid[8][15 - i] = bit;
      else grid[8][14 - i] = bit;
    }

    const score = penaltyScore(grid, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = m;
      bestGrid = grid;
    }
  }

  return { size, grid: bestGrid, version, mask: bestMask };
}

function penaltyScore(grid, size) {
  let score = 0;
  // Rule 1: runs of >= 5 same-color modules
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === grid[r][c - 1]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else {
        run = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === grid[r - 1][c]) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else {
        run = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
    }
  }
  return score;
}

function generateQrSvg(text, opts = {}) {
  const quiet = opts.quiet ?? 3;
  const darkColor = opts.darkColor || '#0f172a';
  const lightColor = opts.lightColor || '#ffffff';
  const { size, grid } = buildMatrix(text);
  const full = size + quiet * 2;
  const paths = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="${lightColor}" rx="2"/><path d="${paths.join('')}" fill="${darkColor}"/></svg>`;
}

module.exports = {
  buildMatrix,
  generateQrSvg
};
