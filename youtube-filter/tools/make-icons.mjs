// Generates the extension icons (icons/icon-{16,32,48,128}.png) with no dependencies.
// Run from the extension folder:  node tools/make-icons.mjs
//
// Design: YouTube-red rounded square, white play triangle, and a white "block" sign
// (ring + diagonal slash) over it. Each shape is a signed-distance function; every pixel
// is supersampled for smooth edges.

import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const SIZES = [16, 32, 48, 128];
const SAMPLES = 8; // per axis

const RED = [230, 33, 23];
const WHITE = [255, 255, 255];

// --- Signed distance functions in unit space (0..1), negative = inside -------------

function roundedRect(x, y, inset, radius) {
  const half = 0.5 - inset - radius;
  const qx = Math.abs(x - 0.5) - half;
  const qy = Math.abs(y - 0.5) - half;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - radius;
}

function ring(x, y, cx, cy, r, thickness) {
  return Math.abs(Math.hypot(x - cx, y - cy) - r) - thickness / 2;
}

function segment(x, y, ax, ay, bx, by, thickness) {
  const px = x - ax, py = y - ay, dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - dx * t, py - dy * t) - thickness / 2;
}

function triangle(x, y, pts) {
  // Inside if on the same side of all three edges; distance is approximate (fine for AA).
  let d = -Infinity;
  for (let i = 0; i < 3; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % 3];
    const ex = bx - ax, ey = by - ay;
    const len = Math.hypot(ex, ey);
    d = Math.max(d, ((x - ax) * ey - (y - ay) * ex) / len);
  }
  return d;
}

// --- Icon -----------------------------------------------------------------------------

function shade(x, y, size) {
  // Thicker strokes at small sizes so the sign stays readable.
  const small = size <= 16;
  const stroke = small ? 0.12 : size <= 32 ? 0.1 : 0.085;
  const c = 0.5;
  const r = small ? 0.3 : 0.31;
  const k = r / Math.SQRT2;

  let color = null;
  let alpha = 0;
  const layer = (d, rgb) => {
    if (d <= 0) {
      color = rgb;
      alpha = 1;
    }
  };

  layer(roundedRect(x, y, 0.03, 0.22), RED);
  if (!small) {
    // Play triangle, then a red gap around the slash so it reads as crossing over it.
    layer(triangle(x, y, [[0.66, 0.5], [0.41, 0.645], [0.41, 0.355]]), WHITE);
    layer(segment(x, y, c - k, c + k, c + k, c - k, stroke * 1.7), RED);
  }
  layer(ring(x, y, c, c, r, stroke), WHITE);
  layer(segment(x, y, c - k, c + k, c + k, c - k, stroke), WHITE);
  return { color, alpha };
}

function render(size) {
  const pixels = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = (px + (sx + 0.5) / SAMPLES) / size;
          const y = (py + (sy + 0.5) / SAMPLES) / size;
          const { color, alpha } = shade(x, y, size);
          if (!alpha) continue;
          r += color[0]; g += color[1]; b += color[2]; a += 1;
        }
      }
      const i = (py * size + px) * 4;
      if (a) {
        pixels[i] = Math.round(r / a);
        pixels[i + 1] = Math.round(g / a);
        pixels[i + 2] = Math.round(b / a);
        pixels[i + 3] = Math.round((255 * a) / (SAMPLES * SAMPLES));
      }
    }
  }
  return pixels;
}

// --- Minimal PNG encoder (RGBA, 8-bit) --------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    rows[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('icons', { recursive: true });
for (const size of SIZES) {
  writeFileSync(`icons/icon-${size}.png`, encodePng(size, render(size)));
  console.log(`icons/icon-${size}.png`);
}
