// The pure half of scripts/build-geo.mjs: projected geometry to the map's own
// units, and the check of the result against the referential.
import { MIN_EXPECTED_COMMUNES } from '@mon-sinistre/contracts';

/** Longer side of the map, in units; contours are written in tenths of one. */
export const MAP_SIZE = 2000;
const TENTHS = 10;

const ringsOf = (geometry) =>
  geometry.type === 'Polygon'
    ? geometry.coordinates
    : geometry.type === 'MultiPolygon'
      ? geometry.coordinates.flat()
      : [];

/** The box around a set of projected geometries: `[minX, minY, maxX, maxY]`. */
export function boundsOf(geometries) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const geometry of geometries)
    for (const ring of ringsOf(geometry))
      for (const [x, y] of ring) {
        if (x < box[0]) box[0] = x;
        if (y < box[1]) box[1] = y;
        if (x > box[2]) box[2] = x;
        if (y > box[3]) box[3] = y;
      }
  return box;
}

/**
 * Projected metres to tenths of a map unit, for every level alike — the zoom
 * from the country to a commune is one movement only if all of them share
 * the coordinates. The y axis flips: north is up on a map and down on screen.
 *
 * @param {number[]} bounds
 * @returns {{ viewBox: string, toTenths: (position: number[]) => number[] }}
 */
export function frameOf([minX, minY, maxX, maxY]) {
  const scale = MAP_SIZE / Math.max(maxX - minX, maxY - minY);
  return {
    viewBox: `0 0 ${Math.ceil((maxX - minX) * scale)} ${Math.ceil((maxY - minY) * scale)}`,
    toTenths: ([x, y]) => [
      Math.round((x - minX) * scale * TENTHS),
      Math.round((maxY - y) * scale * TENTHS),
    ],
  };
}

/**
 * The rings of one geometry as flat `[x, y, x, y, …]` lists of tenths. Only a
 * point that rounds onto the one before is dropped — a border shared by two
 * neighbours keeps the same points in both; a ring left with fewer than three
 * points is dropped whole.
 *
 * @param {{ type: string, coordinates: number[][][] | number[][][][] }} geometry
 * @param {(position: number[]) => number[]} toTenths
 * @returns {number[][]}
 */
export function toRings(geometry, toTenths) {
  const rings = [];
  for (const ring of ringsOf(geometry)) {
    const flat = [];
    for (const position of ring) {
      const [x, y] = toTenths(position);
      const end = flat.length;
      if (end > 0 && x === flat[end - 2] && y === flat[end - 1]) continue;
      flat.push(x, y);
    }
    const end = flat.length;
    if (end >= 4 && flat[0] === flat[end - 2] && flat[1] === flat[end - 1])
      flat.length = end - 2;
    if (flat.length >= 6) rings.push(flat);
  }
  return rings;
}

/**
 * Where the commune's point stands, in whole map units: the projected point
 * mapshaper places inside the largest part of its contour.
 *
 * @param {{ type: 'Point', coordinates: number[] }} center
 * @param {(position: number[]) => number[]} toTenths
 * @returns {number[]}
 */
export function centerOf(center, toTenths) {
  const [x, y] = toTenths(center.coordinates);
  return [Math.round(x / TENTHS), Math.round(y / TENTHS)];
}

/**
 * The size of a commune's point, 0 to 9, from its population: a town reads
 * as a landmark without a scale that lets Paris cover its neighbours.
 *
 * @param {number} population
 */
export function sizeClass(population) {
  const scaled = Math.round(Math.log10(Math.max(population, 10)) * 2.1 - 3.2);
  return Math.max(0, Math.min(9, scaled));
}

/**
 * The data of the mock-up docs/design/accueil.html on a rebuilt geometry: the
 * geometry is replaced, and the invented arrêtés (`e`, with their state `s`)
 * follow their commune by its code.
 *
 * @param {Record<string, any>} previous
 * @param {{ points: Record<string, any>, names: string[], outlines: Record<string, any> }} geometry
 */
export function toMockup(previous, { points, names, outlines }) {
  const { communes, departements, regions, towns } = points;
  const before = new Map(previous.code.map((code, i) => [code, i]));
  const kept = communes.code.map((code) => before.get(code));
  return {
    ...previous,
    code: communes.code,
    x: communes.x,
    y: communes.y,
    r: communes.departement.map((d) => departements[d].region),
    d: communes.departement,
    s: kept.map((i) => (i === undefined ? '0' : previous.s[i])).join(''),
    z: communes.size,
    top: towns.map((town) => town.commune),
    n: names.join('|'),
    e: kept.map((i) => (i === undefined ? -1 : previous.e[i])),
    regs: regions.map(({ code, name }) => [code, name]),
    deps: departements.map(({ code, name }) => [code, name]),
    out: outlines.departements,
    fr: outlines.country,
  };
}

/**
 * Fails the build unless the contours cover exactly the communes the
 * referential lists for the same départements: a commune without a shape
 * could never be picked on the map, and a shape without a commune would open
 * an answer about nothing.
 *
 * @param {string[]} expected
 * @param {string[]} actual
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
