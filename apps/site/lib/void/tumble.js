// A still of the Void cube that tumbles once and settles back into itself, as the brand's terminal and braille cubes do
// (brand/void-logo/ascii/ascii-core.js: its iso camera and poseAt's tumble). The still is painted on the three faces it
// shows and, mirrored, on the three across from them; each pixel is traced into the turning cube and takes the still's
// pixel where that point of its face is at rest, so at rest the drawing is the still, pixel for pixel.

const SQ2 = Math.SQRT2;
const SQ3 = Math.sqrt(3);
const SQ6 = Math.sqrt(6);
/** The iso camera: it looks along F; R is screen right and U screen up (the cube's own axes, at rest). */
const F = [-1 / SQ3, -1 / SQ3, -1 / SQ3];
const R = [1 / SQ2, 0, -1 / SQ2];
const U = [-1 / SQ6, 2 / SQ6, -1 / SQ6];

function rotAxis([x, y, z], a) {
  const l = Math.hypot(x, y, z) || 1;
  x /= l;
  y /= l;
  z /= l;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}

function mul(a, b) {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return o;
}

/** A world direction in the cube's own coordinates (the rotation's transpose). */
const local = (m, [x, y, z]) => [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z];
const smoothstep = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const smootherstep = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10));

/** The tumble at s, 0 to 1: a full turn about the vertical while the cube bows toward you and back (poseAt's). */
export function pose(s) {
  const e = smootherstep(s);
  const spin = rotAxis([0, 1, 0], -2 * Math.PI * e);
  const bow = rotAxis(R, 0.42 * Math.sin(Math.PI * e) * Math.sin(Math.PI * smoothstep(s)));
  const roll = rotAxis(F, 0.2 * Math.sin(2 * Math.PI * e));
  return mul(roll, mul(bow, spin));
}

/**
 * Draws the cube turned by m into out (ImageData) from the still tex (ImageData). Each is placed by where the cube's
 * middle is in it and how many of its pixels make one unit (the cube spans -1 to 1): o = { cx, cy, scale }, t likewise.
 */
export function paint(out, o, tex, t, m) {
  const W = out.width;
  const H = out.height;
  const od = out.data;
  const td = tex.data;
  const TW = tex.width;
  const TH = tex.height;
  od.fill(0);
  const d = local(m, F);
  const r = local(m, R);
  const u = local(m, U);
  const inv = d.map((c) => (Math.abs(c) < 1e-12 ? 1e12 : 1 / c));
  const p = [0, 0, 0];
  for (let y = 0; y < H; y++) {
    const sy = (y + 0.5 - o.cy) / o.scale;
    for (let x = 0; x < W; x++) {
      const sx = (x + 0.5 - o.cx) / o.scale;
      // the ray, from in front of the cube along the view, in the cube's coordinates
      for (let k = 0; k < 3; k++) p[k] = sx * r[k] - sy * u[k] - 4 * d[k];
      let tmin = -1e9;
      let tmax = 1e9;
      let axis = -1;
      for (let k = 0; k < 3; k++) {
        const t1 = (-1 - p[k]) * inv[k];
        const t2 = (1 - p[k]) * inv[k];
        const lo = t1 < t2 ? t1 : t2;
        const hi = t1 < t2 ? t2 : t1;
        if (lo > tmin) {
          tmin = lo;
          axis = k;
        }
        if (hi < tmax) tmax = hi;
      }
      if (tmax < tmin || axis < 0) continue;
      const hx = p[0] + tmin * d[0];
      const hy = p[1] + tmin * d[1];
      const hz = p[2] + tmin * d[2];
      // a face of the far three takes the one across from it, mirrored: the point's coordinate on that axis is +1
      const qx = axis === 0 ? 1 : hx;
      const qy = axis === 1 ? 1 : hy;
      const qz = axis === 2 ? 1 : hz;
      // where that point of the face is in the still, seen at rest
      const X = qx * R[0] + qy * R[1] + qz * R[2];
      const Y = -(qx * U[0] + qy * U[1] + qz * U[2]);
      const tx = Math.floor(t.cx + X * t.scale);
      const ty = Math.floor(t.cy + Y * t.scale);
      if (tx < 0 || ty < 0 || tx >= TW || ty >= TH) continue;
      const i = (ty * TW + tx) * 4;
      const j = (y * W + x) * 4;
      od[j] = td[i];
      od[j + 1] = td[i + 1];
      od[j + 2] = td[i + 2];
      od[j + 3] = td[i + 3];
    }
  }
}
