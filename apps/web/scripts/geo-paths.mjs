// The pure half of scripts/build-geo.mjs: projected geometry to SVG paths, and
// the check of the result against the referential.
import { MIN_EXPECTED_COMMUNES } from '@mon-sinistre/contracts';

/** Longer side of every view, in viewBox units. */
export const VIEW_SIZE = 2000;

const rings = (geometry) =>
  geometry.type === 'Polygon'
    ? geometry.coordinates
    : geometry.type === 'MultiPolygon'
      ? geometry.coordinates.flat()
      : [];

/** The box around a set of projected geometries: `[minX, minY, maxX, maxY]`. */
function boundsOf(geometries) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const geometry of geometries)
    for (const ring of rings(geometry))
      for (const [x, y] of ring) {
        if (x < box[0]) box[0] = x;
        if (y < box[1]) box[1] = y;
        if (x > box[2]) box[2] = x;
        if (y > box[3]) box[3] = y;
      }
  return box;
}

/**
 * Projected metres to viewBox units: the longer side becomes `VIEW_SIZE`, and
 * the y axis flips — north is up on a map and down in SVG.
 */
function viewOf([minX, minY, maxX, maxY]) {
  const scale = VIEW_SIZE / Math.max(maxX - minX, maxY - minY);
  return {
    viewBox: `0 0 ${Math.ceil((maxX - minX) * scale)} ${Math.ceil((maxY - minY) * scale)}`,
    toView: ([x, y]) => [
      Math.round((x - minX) * scale),
      Math.round((maxY - y) * scale),
    ],
  };
}

/**
 * One geometry as an SVG path of integer, relative segments. A ring that
 * rounds down to fewer than three points is dropped — unless nothing else is
 * left of the shape: then it becomes a one-unit square, so that the smallest
 * commune stays on the map and clickable.
 */
function toPath(geometry, toView) {
  const parts = [];
  let fallback = null;
  for (const ring of rings(geometry)) {
    const points = [];
    for (const position of ring) {
      const [x, y] = toView(position);
      const last = points.at(-1);
      if (!last || last[0] !== x || last[1] !== y) points.push([x, y]);
    }
    const [first] = points;
    const last = points.at(-1);
    if (points.length > 1 && first[0] === last[0] && first[1] === last[1])
      points.pop();
    fallback ??= first;
    if (points.length < 3) continue;
    let part = `M${first[0]} ${first[1]}l`;
    for (let i = 1; i < points.length; i += 1)
      part += `${i > 1 ? ' ' : ''}${points[i][0] - points[i - 1][0]} ${points[i][1] - points[i - 1][1]}`;
    parts.push(`${part}z`);
  }
  if (parts.length === 0 && fallback)
    return `M${fallback[0]} ${fallback[1]}l1 0 0 1 -1 0z`;
  return parts.join('');
}

/**
 * A view file: the features of one level inside one viewBox.
 *
 * @param {{ properties: { code: string }, geometry: object }[]} features
 * @param {(code: string) => string} nameOf
 * @returns {{ viewBox: string, shapes: { code: string, name: string, d: string }[] }}
 */
export function toViewFile(features, nameOf) {
  const { viewBox, toView } = viewOf(boundsOf(features.map((f) => f.geometry)));
  return {
    viewBox,
    shapes: features
      .map((feature) => {
        const code = String(feature.properties.code);
        return {
          code,
          name: nameOf(code),
          d: toPath(feature.geometry, toView),
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code)),
  };
}

/**
 * Fails the build unless the contours cover exactly the communes the
 * referential lists for the same départements: a commune without a shape
 * could never be picked on the map, and a shape without a commune would open
 * an answer about nothing.
 */
export function assertSameCommunes(expected, actual) {
  if (actual.length < MIN_EXPECTED_COMMUNES)
    throw new Error(
      `Only ${actual.length} communes with a contour, expected at least ${MIN_EXPECTED_COMMUNES}`,
    );
  const drawn = new Set(actual);
  if (drawn.size !== actual.length)
    throw new Error('A commune code appears twice in the contours');
  const listed = new Set(expected);
  const missing = expected.filter((code) => !drawn.has(code));
  const unknown = actual.filter((code) => !listed.has(code));
  if (missing.length > 0 || unknown.length > 0)
    throw new Error(
      `Contours and referential differ: ${missing.length} without a contour (${missing.slice(0, 5)}), ${unknown.length} unknown (${unknown.slice(0, 5)})`,
    );
}
