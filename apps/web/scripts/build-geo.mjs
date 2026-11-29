// Builds the map geometry of the home page (docs/research/home-catnat-map.md):
// commune contours from geo.api.gouv.fr, simplified, dissolved into
// départements and the country, projected, and written to public/geo/ in one
// system of coordinates. Needs the network; the result is committed.
//
//   npm run geo:build [-- --cache <dir>]   (--cache keeps the downloads)
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toIsoDate } from '@mon-sinistre/contracts';
import {
  assertSameCommunes,
  boundsOf,
  centerOf,
  frameOf,
  sizeClass,
  toMockup,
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
const MOCKUP_DATA = 'window.ACCUEIL_DATA = ';
/** How many of the most populated communes carry a name on the map. */
const TOWNS = 1400;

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

/**
 * The communes of one frame as the parallel lists the map reads; `centers`
 * is the layer of their inner points.
 */
function toPoints(features, centers, toTenths, departementOf) {
  const centerByCode = new Map(
    centers.map((center) => [center.properties.code, center.geometry]),
  );
  const communes = { code: [], x: [], y: [], departement: [], size: '' };
  for (const { properties } of features) {
    const [x, y] = centerOf(centerByCode.get(properties.code), toTenths);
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
    rings: toRings(geometry, toTenths),
  }));

const cacheFlag = process.argv.indexOf('--cache');
const work = mkdtempSync(join(tmpdir(), 'geo-build-'));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));
// npm runs the script from the workspace; a relative --cache is meant from
// where the command was typed.
const raw =
  cacheFlag > 0
    ? resolve(
        process.env.INIT_CWD ?? process.cwd(),
        process.argv[cacheFlag + 1],
      )
    : join(work, 'raw');
const staged = join(work, 'geo');
mkdirSync(raw, { recursive: true });
mkdirSync(staged);
const write = (name, data) =>
  writeFileSync(join(staged, name), JSON.stringify(data));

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
  '-points',
  'inner',
  'target=communes',
  '+',
  'name=centers',
  '-o',
  `${target}-communes.json`,
  'target=communes',
  'precision=1',
  '-o',
  `${target}-centers.json`,
  'target=centers',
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

const points = {
  viewBox,
  regions,
  departements,
  communes: toPoints(
    communes,
    readFeatures(`${target}-centers.json`),
    toTenths,
    (p) => departementIndex.get(p.dep),
  ),
  towns: toTowns(communes, TOWNS),
};
write('points.json', points);

const outlineOf = new Map(
  readFeatures(`${target}-departements.json`).map((feature) => [
    feature.properties.dep,
    toRings(feature.geometry, toTenths),
  ]),
);
const outlines = {
  country: readFeatures(`${target}-country.json`).flatMap((feature) =>
    toRings(feature.geometry, toTenths),
  ),
  departements: departements.map((d) => outlineOf.get(d.code)),
};
write('outlines.json', outlines);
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
    '-points',
    'inner',
    'target=communes',
    '+',
    'name=centers',
    '-o',
    `${base}-communes.json`,
    'target=communes',
    'precision=1',
    '-o',
    `${base}-centers.json`,
    'target=centers',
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
    communes: toPoints(
      features,
      readFeatures(`${base}-centers.json`),
      frame.toTenths,
      () => 0,
    ),
    towns: toTowns(features, TOWNS),
    contours: toContours(features, frame.toTenths),
    outline: readFeatures(`${base}-outline.json`).flatMap((feature) =>
      toRings(feature.geometry, frame.toTenths),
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
// With --cache a contour is as fresh as its download, not as this run.
const oldest = new Date(
  Math.min(...[...files.values()].map((file) => statSync(file).mtimeMs)),
);
const twoDigits = (value) => String(value).padStart(2, '0');
write('manifest.json', {
  sourceUrl: communesUrl('<code>'),
  sourceVerifiedAt: toIsoDate(
    `${oldest.getFullYear()}-${twoDigits(oldest.getMonth() + 1)}-${twoDigits(oldest.getDate())}`,
  ),
  communes: codes.length,
});
const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '../public/geo');
rmSync(out, { recursive: true, force: true });
cpSync(staged, out, { recursive: true });

// The mock-up cannot fetch when opened from a file, so it carries its own
// copy of the first screen.
const mockup = join(here, '../../../docs/design/accueil-data.js');
const [header, previous] = readFileSync(mockup, 'utf8').split(MOCKUP_DATA);
const names = communes.map((feature) => feature.properties.nom);
writeFileSync(
  mockup,
  `${header}${MOCKUP_DATA}${JSON.stringify(
    toMockup(JSON.parse(previous.trim().slice(0, -1)), {
      points,
      names,
      outlines,
    }),
  )};\n`,
);
console.log(`${codes.length} communes, ${listed.length} départements`);
