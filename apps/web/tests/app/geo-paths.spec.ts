import { expect, test } from '@playwright/test';
import { MIN_EXPECTED_COMMUNES } from '@mon-sinistre/contracts';
import {
  MAP_SIZE,
  assertSameCommunes,
  boundsOf,
  centerOf,
  frameOf,
  sizeClass,
  toRings,
} from '../../scripts/geo-paths.mjs';

const square = (x: number, y: number, side: number) => [
  [x, y],
  [x + side, y],
  [x + side, y + side],
  [x, y + side],
  [x, y],
];

const polygon = (...rings: number[][][]) => ({
  type: 'Polygon',
  coordinates: rings,
});

const codes = (count: number) =>
  Array.from({ length: count }, (_, i) => String(i).padStart(5, '0'));

test('a polygon becomes one ring of tenths in the shared frame, north up, with its point at the centre', () => {
  const country = polygon(square(700_000, 6_300_000, 1000));
  const commune = polygon(square(700_200, 6_300_600, 200));
  const { viewBox, toTenths } = frameOf(boundsOf([country]));

  expect(viewBox).toBe(`0 0 ${MAP_SIZE} ${MAP_SIZE}`);
  // The commune sits in the north-west of the country: near the top once y
  // flips, and its first point — the south-west corner — is its lowest.
  expect(toRings(commune, toTenths, 1)).toEqual([
    [4000, 8000, 8000, 8000, 8000, 4000, 4000, 4000],
  ]);
  expect(centerOf(commune, toTenths)).toEqual([600, 600]);
});

test('a multipolygon gives one ring per part, and a part too small for the tolerance is dropped', () => {
  const { toTenths } = frameOf([0, 0, 1000, 1000]);
  const islands = {
    type: 'MultiPolygon',
    coordinates: [
      [square(0, 0, 400)],
      [square(600, 600, 400)],
      [square(500, 500, 0.01)],
    ],
  };

  expect(toRings(islands, toTenths, 2)).toHaveLength(2);
});

test('the point of a commune grows with its population between two fixed ends', () => {
  expect(sizeClass(0)).toBe(0);
  expect(sizeClass(2_000_000)).toBe(9);
  expect(sizeClass(50_000)).toBeGreaterThan(sizeClass(500));
});

test('contours covering exactly the listed communes pass', () => {
  const listed = codes(MIN_EXPECTED_COMMUNES);

  expect(() => assertSameCommunes(listed, [...listed].reverse())).not.toThrow();
});

test('a truncated answer, a commune without a contour, an unknown contour and a repeated code each fail the build', () => {
  const listed = codes(MIN_EXPECTED_COMMUNES);

  expect(() => assertSameCommunes(listed, listed.slice(1))).toThrow(
    /expected at least/,
  );
  expect(() => assertSameCommunes([...listed, '97611'], listed)).toThrow(
    /1 without a contour \(97611\)/,
  );
  expect(() => assertSameCommunes(listed, [...listed, '97611'])).toThrow(
    /1 unknown \(97611\)/,
  );
  expect(() =>
    assertSameCommunes(listed, [...listed.slice(1), listed[1]]),
  ).toThrow(/twice/);
});
