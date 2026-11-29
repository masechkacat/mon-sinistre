// Builds the map geometry of the home page (docs/research/home-catnat-map.md):
// commune contours from geo.api.gouv.fr, simplified, dissolved into
// départements and the country, projected, and written to public/geo/ in one
// system of coordinates. Needs the network; the result is committed.
//
//   npm run geo:build [-- --cache <dir>]   (--cache keeps the downloads)
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertSameCommunes,
  boundsOf,
  centerOf,
  frameOf,
  sizeClass,
  toRings,
} from './geo-paths.mjs';

const GEO_API = 'https://geo.api.gouv.fr';
const DEPARTEMENTS_URL = `${GEO_API}/departements?fields=code,nom,codeRegion,region`;
const REFERENTIAL_URL = `${GEO_API}/communes?fields=code,codeDepartement&format=json`;
const communesUrl = (departement) =>
  `${GEO_API}/departements/${departement}/communes?fields=code,nom,population&format=geojson&geometry=contour`;

// Lambert-93 for the mainland; each DOM in its own UTM zone, since no single
// projection shows them all without distortion.
const LAMBERT_93 =
  '+proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m';
const DOM_PROJECTIONS = {
  971: '+proj=utm +zone=20 +ellps=GRS80',
  972: '+proj=utm +zone=20 +ellps=GRS80',
  973: '+proj=utm +zone=22 +ellps=GRS80',
  974: '+proj=utm +zone=40 +south +ellps=GRS80',
  976: '+proj=utm +zone=38 +south +ellps=GRS80',
};
// Not a dependency: the tool is needed by this script alone, a few times a
// year, and the control suite of the harness pins the lockfile
// (docs/research/harness-v2.md, «Совместимость checkout»).
const MAPSHAPER = 'mapshaper@0.8.0';
const mapshaper = (args) =>
  execFileSync('npx', ['--yes', '--package', MAPSHAPER, 'mapshaper', ...args], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });

const COMMUNES_KEPT = '5%';
/** How many of the most populated communes carry a name on the map. */
const TOWNS = 1400;
// Tolerances of `toRings`, in tenths of a map unit: an outline seen from far
// needs fewer points than the contour of a commune seen up close.
const CONTOUR_TOLERANCE = 2;
const OUTLINE_TOLERANCE = 5;

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
}

async function cached(dir, name, url) {
  const file = join(dir, name);
  if (!existsSync(file)) writeFileSync(file, await download(url));
  return file;
}

// A layer without attributes — a dissolved outline — is written as a bare
// GeometryCollection.
function readFeatures(file) {
  const { features, geometries } = JSON.parse(readFileSync(file, 'utf8'));
  return (
    features ?? geometries.map((geometry) => ({ geometry, properties: {} }))
  );
}

/** The communes of one frame as the parallel lists the map reads. */
function toPoints(features, toTenths, departementOf) {
  const communes = { code: [], x: [], y: [], departement: [], size: '' };
  for (const { properties, geometry } of features) {
    const [x, y] = centerOf(geometry, toTenths);
    communes.code.push(properties.code);
    communes.x.push(x);
    communes.y.push(y);
    communes.departement.push(departementOf(properties));
    communes.size += sizeClass(properties.population ?? 0);
  }
  return communes;
}

const toTowns = (features, count) =>
  features
    .map(({ properties }, commune) => ({
      commune,
      name: properties.nom,
      population: properties.population ?? 0,
    }))
    .sort((a, b) => b.population - a.population)
    .slice(0, count)
    .map(({ commune, name }) => ({ commune, name }));

const toContours = (features, toTenths) =>
  features.map(({ properties, geometry }) => ({
    code: properties.code,
    name: properties.nom,
    rings: toRings(geometry, toTenths, CONTOUR_TOLERANCE),
  }));

const cacheFlag = process.argv.indexOf('--cache');
const work = mkdtempSync(join(tmpdir(), 'geo-build-'));
const raw = cacheFlag > 0 ? process.argv[cacheFlag + 1] : join(work, 'raw');
mkdirSync(raw, { recursive: true });
const out = join(dirname(fileURLToPath(import.meta.url)), '../public/geo');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const write = (name, data) =>
  writeFileSync(join(out, name), JSON.stringify(data));

const listed = JSON.parse(await download(DEPARTEMENTS_URL));
const isDom = (code) => code in DOM_PROJECTIONS;
const files = new Map();
for (const { code } of listed)
  files.set(code, await cached(raw, `${code}.json`, communesUrl(code)));

// One dataset for the whole mainland: a border shared by two communes or two
// départements is simplified once, so no gap opens between neighbours.
const mainland = listed.filter((d) => !isDom(d.code));
const target = join(work, 'mainland');
mapshaper([
  '-i',
  ...mainland.map((d) => files.get(d.code)),
  'combine-files',
  '-merge-layers',
  'name=communes',
  '-each',
  'dep = code.slice(0, 2)',
  '-proj',
  LAMBERT_93,
  '-simplify',
  COMMUNES_KEPT,
  'keep-shapes',
  '-dissolve',
  'dep',
  '+',
  'name=departements',
  '-dissolve',
  'target=departements',
  '+',
  'name=country',
  '-o',
  `${target}-communes.json`,
  'target=communes',
  'precision=1',
  '-o',
  `${target}-departements.json`,
  'target=departements',
  'precision=1',
  '-o',
  `${target}-country.json`,
  'target=country',
  'precision=1',
]);

const communes = readFeatures(`${target}-communes.json`);
const { viewBox, toTenths } = frameOf(
  boundsOf(communes.map((feature) => feature.geometry)),
);
const regions = [
  ...new Map(mainland.map((d) => [d.region.code, d.region.nom])),
].map(([code, name]) => ({ code, name }));
const departements = mainland.map((d) => ({
  code: d.code,
  name: d.nom,
  region: regions.findIndex((region) => region.code === d.codeRegion),
}));
const departementIndex = new Map(departements.map((d, i) => [d.code, i]));

write('points.json', {
  viewBox,
  regions,
  departements,
  communes: toPoints(communes, toTenths, (p) => departementIndex.get(p.dep)),
  towns: toTowns(communes, TOWNS),
});

const outlineOf = new Map(
  readFeatures(`${target}-departements.json`).map((feature) => [
    feature.properties.dep,
    toRings(feature.geometry, toTenths, OUTLINE_TOLERANCE),
  ]),
);
write('outlines.json', {
  country: readFeatures(`${target}-country.json`).flatMap((feature) =>
    toRings(feature.geometry, toTenths, OUTLINE_TOLERANCE),
  ),
  departements: departements.map((d) => outlineOf.get(d.code)),
});
for (const [departement, features] of Map.groupBy(
  communes,
  (feature) => feature.properties.dep,
))
  write(`departement-${departement}.json`, toContours(features, toTenths));

const codes = communes.map((feature) => feature.properties.code);

// A DOM is one département far from the mainland: its own frame, and one
// file that carries all three levels.
for (const dom of listed.filter((d) => isDom(d.code))) {
  const base = join(work, `dom-${dom.code}`);
  mapshaper([
    '-i',
    files.get(dom.code),
    'name=communes',
    '-proj',
    DOM_PROJECTIONS[dom.code],
    '-simplify',
    COMMUNES_KEPT,
    'keep-shapes',
    '-dissolve',
    '+',
    'name=outline',
    '-o',
    `${base}-communes.json`,
    'target=communes',
    'precision=1',
    '-o',
    `${base}-outline.json`,
    'target=outline',
    'precision=1',
  ]);
  const features = readFeatures(`${base}-communes.json`);
  const frame = frameOf(boundsOf(features.map((feature) => feature.geometry)));
  write(`dom-${dom.code}.json`, {
    viewBox: frame.viewBox,
    code: dom.code,
    name: dom.nom,
    communes: toPoints(features, frame.toTenths, () => 0),
    contours: toContours(features, frame.toTenths),
    outline: readFeatures(`${base}-outline.json`).flatMap((feature) =>
      toRings(feature.geometry, frame.toTenths, CONTOUR_TOLERANCE),
    ),
  });
  codes.push(...features.map((feature) => feature.properties.code));
}

const drawn = new Set(listed.map((d) => d.code));
assertSameCommunes(
  JSON.parse(await download(REFERENTIAL_URL))
    .filter((commune) => drawn.has(commune.codeDepartement))
    .map((commune) => commune.code),
  codes,
);
write('manifest.json', {
  sourceUrl: communesUrl('<code>'),
  sourceVerifiedAt: new Date().toISOString().slice(0, 10),
  communes: codes.length,
});
rmSync(work, { recursive: true, force: true });
console.log(`${codes.length} communes, ${listed.length} départements`);
