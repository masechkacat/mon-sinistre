// Builds the map geometry of the home page (docs/research/home-catnat-map.md):
// commune contours from geo.api.gouv.fr, simplified, dissolved into
// départements and régions, projected, and written as ready-made SVG paths to
// public/geo/. Needs the network; the result is committed.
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
import { assertSameCommunes, toViewFile } from './geo-paths.mjs';

const GEO_API = 'https://geo.api.gouv.fr';
const DEPARTEMENTS_URL = `${GEO_API}/departements?fields=code,nom,codeRegion,region`;
const REFERENTIAL_URL = `${GEO_API}/communes?fields=code,codeDepartement&format=json`;
const communesUrl = (departement) =>
  `${GEO_API}/departements/${departement}/communes?fields=code,nom&format=geojson&geometry=contour`;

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
const OUTLINES_KEPT = '0.6%';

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

// A layer without attributes — the dissolved outline of a DOM — is written as
// a bare GeometryCollection.
function readFeatures(file) {
  const { features, geometries } = JSON.parse(readFileSync(file, 'utf8'));
  return (
    features ?? geometries.map((geometry) => ({ geometry, properties: {} }))
  );
}

async function main() {
  const cacheFlag = process.argv.indexOf('--cache');
  const work = mkdtempSync(join(tmpdir(), 'geo-build-'));
  const raw = cacheFlag > 0 ? process.argv[cacheFlag + 1] : join(work, 'raw');
  mkdirSync(raw, { recursive: true });
  const out = join(dirname(fileURLToPath(import.meta.url)), '../public/geo');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const write = (name, data) =>
    writeFileSync(join(out, name), JSON.stringify(data));

  const departements = JSON.parse(await download(DEPARTEMENTS_URL));
  const departementName = new Map(departements.map((d) => [d.code, d.nom]));
  const regionName = new Map(
    departements.map((d) => [d.region.code, d.region.nom]),
  );
  const regionOf = new Map(departements.map((d) => [d.code, d.codeRegion]));
  const isDom = (code) => code in DOM_PROJECTIONS;

  const files = new Map();
  for (const { code } of departements)
    files.set(code, await cached(raw, `${code}.json`, communesUrl(code)));

  const lookup = join(work, 'regions.csv');
  writeFileSync(
    lookup,
    'dep,reg\n' +
      departements.map((d) => `${d.code},${d.codeRegion}\n`).join(''),
  );

  // One dataset for the whole mainland: borders shared by two communes,
  // départements or régions are simplified once, so no gap opens between
  // neighbours on any level. The outlines are simplified further after the
  // communes are written — `-simplify` acts on the arcs all layers share.
  const mainland = join(work, 'mainland');
  mapshaper([
    '-i',
    ...departements.filter((d) => !isDom(d.code)).map((d) => files.get(d.code)),
    'combine-files',
    '-merge-layers',
    'name=communes',
    '-each',
    'dep = code.slice(0, 2)',
    '-join',
    lookup,
    'keys=dep,dep',
    'string-fields=dep,reg',
    '-proj',
    LAMBERT_93,
    '-simplify',
    COMMUNES_KEPT,
    'keep-shapes',
    '-dissolve',
    'dep',
    'copy-fields=reg',
    '+',
    'name=departements',
    '-dissolve',
    'reg',
    'target=departements',
    '+',
    'name=regions',
    '-o',
    `${mainland}-communes.json`,
    'target=communes',
    'precision=1',
    '-simplify',
    OUTLINES_KEPT,
    'keep-shapes',
    '-o',
    `${mainland}-departements.json`,
    'target=departements',
    'precision=1',
    '-o',
    `${mainland}-regions.json`,
    'target=regions',
    'precision=1',
  ]);

  const codes = [];
  const communeName = new Map();
  const writeCommunes = (departement, features) => {
    for (const { properties } of features) {
      codes.push(properties.code);
      communeName.set(properties.code, properties.nom);
    }
    write(
      `departement-${departement}.json`,
      toViewFile(features, (code) => communeName.get(code)),
    );
  };

  const byDepartement = Map.groupBy(
    readFeatures(`${mainland}-communes.json`),
    (feature) => feature.properties.dep,
  );
  for (const [departement, features] of byDepartement)
    writeCommunes(departement, features);

  const outlines = readFeatures(`${mainland}-departements.json`).map((f) => ({
    ...f,
    properties: { code: f.properties.dep, reg: f.properties.reg },
  }));
  for (const [region, features] of Map.groupBy(
    outlines,
    (f) => f.properties.reg,
  ))
    write(
      `region-${region}.json`,
      toViewFile(features, (code) => departementName.get(code)),
    );

  const france = toViewFile(
    readFeatures(`${mainland}-regions.json`).map((f) => ({
      ...f,
      properties: { code: f.properties.reg },
    })),
    (code) => regionName.get(code),
  );

  // A DOM is one département and one région: the same outline serves both
  // levels, and the inset on the first view.
  const insets = [];
  for (const { code } of departements.filter((d) => isDom(d.code))) {
    const target = join(work, `dom-${code}`);
    mapshaper([
      '-i',
      files.get(code),
      'name=communes',
      '-proj',
      DOM_PROJECTIONS[code],
      '-simplify',
      COMMUNES_KEPT,
      'keep-shapes',
      '-dissolve',
      '+',
      'name=outline',
      '-o',
      `${target}-communes.json`,
      'target=communes',
      'precision=1',
      '-simplify',
      '2%',
      'keep-shapes',
      '-o',
      `${target}-outline.json`,
      'target=outline',
      'precision=1',
    ]);
    writeCommunes(code, readFeatures(`${target}-communes.json`));
    const region = regionOf.get(code);
    const [outline] = readFeatures(`${target}-outline.json`);
    write(
      `region-${region}.json`,
      toViewFile([{ ...outline, properties: { code } }], (c) =>
        departementName.get(c),
      ),
    );
    insets.push(
      toViewFile([{ ...outline, properties: { code: region } }], (c) =>
        regionName.get(c),
      ),
    );
  }
  write('france.json', { ...france, insets });

  const drawnDepartements = new Set(departements.map((d) => d.code));
  assertSameCommunes(
    JSON.parse(await download(REFERENTIAL_URL))
      .filter((commune) => drawnDepartements.has(commune.codeDepartement))
      .map((commune) => commune.code),
    codes,
  );
  writeFileSync(
    join(out, 'manifest.json'),
    JSON.stringify({
      sourceUrl: communesUrl('<code>'),
      sourceVerifiedAt: new Date().toISOString().slice(0, 10),
      codes: codes.sort(),
    }),
  );
  rmSync(work, { recursive: true, force: true });
  console.log(`${codes.length} communes, ${departements.length} départements`);
}

await main();
