import { expect, test } from '@playwright/test';
import { MIN_EXPECTED_COMMUNES } from '@mon-sinistre/contracts';
import {
  VIEW_SIZE,
  assertSameCommunes,
  toViewFile,
} from '../../scripts/geo-paths.mjs';

const square = (x: number, y: number, side: number) => [
  [x, y],
  [x + side, y],
  [x + side, y + side],
  [x, y + side],
  [x, y],
];

const feature = (code: string, coordinates: number[][][] | number[][][][]) => ({
  properties: { code },
  geometry: {
    type: Array.isArray(coordinates[0][0][0]) ? 'MultiPolygon' : 'Polygon',
    coordinates,
  },
});

const codes = (count: number) =>
  Array.from({ length: count }, (_, i) => String(i).padStart(5, '0'));

test('a polygon becomes one closed path of integers inside the viewBox, north up', () => {
  const view = toViewFile(
    [feature('34001', [square(700_000, 6_300_000, 1000)])],
    () => 'Abeilhan',
  );

  expect(view.viewBox).toBe(`0 0 ${VIEW_SIZE} ${VIEW_SIZE}`);
  expect(view.shapes).toEqual([
    {
      code: '34001',
      name: 'Abeilhan',
      // The first point is the south-west corner: bottom left once y flips.
      d: `M0 ${VIEW_SIZE}l${VIEW_SIZE} 0 0 -${VIEW_SIZE} -${VIEW_SIZE} 0z`,
    },
  ]);
});

test('a multipolygon becomes one subpath per part, and shapes come sorted by code', () => {
  const view = toViewFile(
    [
      feature('2B', [[square(0, 0, 100)]]),
      feature('2A', [[square(0, 0, 100)], [square(300, 300, 100)]]),
    ],
    (code) => code,
  );

  expect(view.shapes.map((shape) => shape.code)).toEqual(['2A', '2B']);
  expect(view.shapes[0].d.match(/M/g)).toHaveLength(2);
});

test('a commune too small for the scale stays on the map as a one-unit square', () => {
  const view = toViewFile(
    [
      feature('big', [square(0, 0, 1_000_000)]),
      feature('tiny', [square(500_000, 500_000, 10)]),
    ],
    (code) => code,
  );

  expect(view.shapes[1].d).toBe('M1000 1000l1 0 0 1 -1 0z');
});

test('contours covering exactly the listed communes pass', () => {
  const listed = codes(MIN_EXPECTED_COMMUNES);

  expect(() => assertSameCommunes(listed, [...listed].reverse())).not.toThrow();
});

test('a truncated answer, a commune without a contour and an unknown contour each fail the build', () => {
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
