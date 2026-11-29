import { expect, test } from '@playwright/test';
import { MIN_EXPECTED_COMMUNES } from '@mon-sinistre/contracts';
import {
  MAP_SIZE,
  assertSameCommunes,
  boundsOf,
  centerOf,
  frameOf,
  sizeClass,
  toMockup,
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

test('a polygon becomes one ring of tenths in the shared frame, north up, and its inner point lands in whole units', () => {
  const country = polygon(square(700_000, 6_300_000, 1000));
  const commune = polygon(square(700_200, 6_300_600, 200));
  const { viewBox, toTenths } = frameOf(boundsOf([country]));

  expect(viewBox).toBe(`0 0 ${MAP_SIZE} ${MAP_SIZE}`);
  // The commune sits in the north-west of the country: near the top once y
  // flips, and its first point — the south-west corner — is its lowest.
  expect(toRings(commune, toTenths)).toEqual([
    [4000, 8000, 8000, 8000, 8000, 4000, 4000, 4000],
  ]);
  expect(
    centerOf({ type: 'Point', coordinates: [700_300, 6_300_700] }, toTenths),
  ).toEqual([600, 600]);
});

test('a multipolygon gives one ring per part, a part that rounds to one point is dropped, and two neighbours keep the same points on their border', () => {
  const { toTenths } = frameOf([0, 0, 1000, 1000]);
  const islands = {
    type: 'MultiPolygon',
    coordinates: [
      [square(0, 0, 400)],
      [square(600, 600, 400)],
      [square(500, 500, 0.01)],
    ],
  };

  expect(toRings(islands, toTenths)).toHaveLength(2);

  // The same border, walked north by one neighbour and south by the other,
  // with points closer together than a tenth.
  const border = [
    [500, 0],
    [500, 300],
    [500, 300.02],
    [500, 1000],
  ];
  const west = polygon([[0, 0], ...border, [0, 1000], [0, 0]]);
  const east = polygon([
    [1000, 0],
    [1000, 1000],
    ...border.toReversed(),
    [1000, 0],
  ]);
  const [westRing] = toRings(west, toTenths);
  const [eastRing] = toRings(east, toTenths);
  const pointsOf = (ring: number[]) =>
    ring.flatMap((x, i) => (i % 2 === 0 ? [`${x},${ring[i + 1]}`] : []));
  const shared = pointsOf(westRing).filter((point) =>
    point.startsWith('10000,'),
  );

  expect(shared).toHaveLength(3);
  expect(
    pointsOf(eastRing).filter((point) => point.startsWith('10000,')),
  ).toEqual(shared.toReversed());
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

test('the mock-up takes the rebuilt geometry, and an invented arrêté follows its commune by code', () => {
  const previous = {
    code: ['01001', '01002'],
    x: [1, 2],
    s: '02',
    e: [-1, 4],
    ev: [['kept']],
  };
  const rebuilt = toMockup(previous, {
    points: {
      regions: [{ code: '84', name: 'Auvergne-Rhône-Alpes' }],
      departements: [{ code: '01', name: 'Ain', region: 0 }],
      communes: {
        code: ['01002', '01003'],
        x: [20, 30],
        y: [21, 31],
        departement: [0, 0],
        size: '35',
      },
      towns: [{ commune: 1, name: 'B' }],
    },
    names: ['A', 'B'],
    outlines: { country: [[0, 0, 1, 1, 2, 0]], departements: [[]] },
  });

  expect(rebuilt).toMatchObject({
    code: ['01002', '01003'],
    x: [20, 30],
    r: [0, 0],
    s: '20',
    e: [4, -1],
    ev: [['kept']],
    z: '35',
    top: [1],
    n: 'A|B',
    deps: [['01', 'Ain']],
    fr: [[0, 0, 1, 1, 2, 0]],
  });
});
