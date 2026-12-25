/**
 * Simplified geographic continent outlines in `[lon, lat]` degrees so Courier's
 * globe map places users accurately (e.g. Sonipat in northern India, London in
 * the UK, New York on the US east coast).
 */
export type LonLat = readonly [number, number];

export const CONTINENTS: ReadonlyArray<ReadonlyArray<LonLat>> = [
  // North America
  [
    [-168, 66], [-162, 70], [-141, 70], [-128, 70], [-115, 68], [-98, 68],
    [-82, 64], [-78, 56], [-64, 60], [-56, 52], [-66, 44], [-70, 42],
    [-75, 36], [-80, 32], [-81, 25], [-84, 29], [-90, 29], [-97, 26],
    [-96, 19], [-88, 21], [-83, 15], [-79, 9], [-82, 8], [-87, 13],
    [-93, 16], [-105, 20], [-110, 24], [-114, 31], [-118, 34], [-123, 38],
    [-124, 48], [-131, 55], [-140, 60], [-152, 60], [-162, 56], [-166, 60],
  ],
  // Greenland
  [
    [-44, 60], [-36, 66], [-22, 72], [-18, 80], [-36, 83], [-58, 81],
    [-70, 76], [-56, 68], [-50, 62],
  ],
  // South America
  [
    [-79, 9], [-72, 11], [-62, 10], [-51, 2], [-35, -6], [-38, -14],
    [-42, -23], [-52, -33], [-60, -38], [-65, -45], [-68, -55], [-74, -52],
    [-73, -38], [-71, -24], [-77, -12], [-81, -4], [-79, 2],
  ],
  // Europe
  [
    [-9, 37], [-9, 43], [-2, 43], [-4, 48], [2, 51], [8, 54], [10, 58],
    [5, 61], [12, 66], [24, 70], [32, 70], [42, 67], [58, 68], [60, 56],
    [48, 48], [40, 44], [28, 41], [23, 37], [18, 40], [12, 44], [6, 43],
    [0, 39], [-5, 36],
  ],
  // UK & Ireland
  [
    [-6, 50], [-5, 55], [-2, 58], [1, 53], [1, 51], [-4, 50],
  ],
  // Africa
  [
    [-17, 15], [-16, 21], [-10, 30], [-6, 35], [2, 36], [11, 37], [15, 32],
    [25, 31], [32, 31], [38, 22], [43, 12], [51, 11], [44, 0], [40, -10],
    [35, -24], [28, -33], [18, -34], [14, -22], [12, -10], [9, 4], [1, 6],
    [-8, 5], [-15, 11],
  ],
  // Madagascar
  [
    [44, -25], [47, -14], [50, -13], [49, -20], [46, -25],
  ],
  // Asia (including India accurately!)
  [
    [28, 41], [35, 36], [42, 32], [48, 30], [56, 26], [60, 22], [52, 16],
    [43, 12], [38, 22], [35, 31], [40, 38], [52, 42], [60, 56], [58, 68],
    [76, 72], [104, 76], [134, 72], [168, 68], [174, 62], [158, 54],
    [142, 54], [136, 44], [128, 38], [126, 35], [122, 32], [118, 24],
    [110, 20], [106, 12], [102, 4], [100, 12], [96, 16], [92, 22],
    [88, 22], [85, 19], [80, 13], [77, 8], [74, 15], [72, 21], [68, 24],
    [60, 25], [56, 26],
  ],
  // Sri Lanka
  [
    [80, 9], [81.8, 7], [80.4, 5.9], [79.8, 7.5],
  ],
  // Japan
  [
    [130, 31], [134, 34], [140, 36], [142, 42], [145, 44], [140, 42],
    [136, 36], [131, 33],
  ],
  // Indonesia / SE Asia islands
  [
    [95, 5], [103, -2], [106, -6], [116, -8], [115, -7], [104, -5], [96, 2],
  ],
  [
    [109, 1], [116, 6], [119, 1], [114, -3], [110, -2],
  ],
  // Australia
  [
    [114, -22], [122, -17], [132, -12], [142, -11], [146, -18], [153, -26],
    [151, -34], [146, -38], [138, -35], [129, -32], [115, -34], [113, -26],
  ],
  // New Zealand
  [
    [167, -46], [174, -41], [178, -37], [174, -35], [171, -41], [166, -45],
  ],
];

/** Haversine distance in kilometers between two `(lat, lon)` points. */
export function distanceKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

export function formatDistance(km: number): string {
  if (km < 10) return `${Math.max(1, Math.round(km))} km`;
  if (km < 1000) return `${Math.round(km / 10) * 10} km`;
  return `${(km / 1000).toFixed(1)}k km`;
}

/** Projects `(lat, lon)` onto a camera centered at `(centerLat, centerLon)` with `zoom`. */
export function projectCamera(
  lat: number,
  lon: number,
  center: { lat: number; lon: number },
  zoom: number,
  width: number,
  height: number,
): { x: number; y: number } {
  // Shortest longitude wrap relative to the camera center so arcs never jump wildly.
  let dLon = lon - center.lon;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  const dLat = lat - center.lat;
  const pxPerDegX = (width / 360) * zoom;
  const pxPerDegY = (height / 150) * zoom;
  return {
    x: width / 2 + dLon * pxPerDegX,
    y: height / 2 - dLat * pxPerDegY,
  };
}

/** Returns a cardinal arrow glyph for a screen-space vector `(dx, dy)`. */
export function cardinalArrow(dx: number, dy: number): string {
  const angle = Math.atan2(dy, dx); // radians, +x right, +y down
  const octant = Math.round((angle * 8) / (2 * Math.PI));
  switch (octant) {
    case 0:
      return '→';
    case 1:
      return '↘';
    case 2:
      return '↓';
    case 3:
      return '↙';
    case 4:
    case -4:
      return '←';
    case -3:
      return '↖';
    case -2:
      return '↑';
    case -1:
      return '↗';
    default:
      return '→';
  }
}

/** Clamps an off-screen point to the inner edge of the map along the ray from center. */
export function clampToEdge(
  pt: { x: number; y: number },
  width: number,
  height: number,
  margin = 44,
): { x: number; y: number; arrow: string } {
  const cx = width / 2;
  const cy = height / 2;
  const dx = pt.x - cx;
  const dy = pt.y - cy;
  const halfW = Math.max(1, width / 2 - margin);
  const halfH = Math.max(1, height / 2 - margin);
  const tx = dx !== 0 ? halfW / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? halfH / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty, 1);
  return {
    x: cx + dx * t,
    y: cy + dy * t,
    arrow: cardinalArrow(dx, dy),
  };
}
