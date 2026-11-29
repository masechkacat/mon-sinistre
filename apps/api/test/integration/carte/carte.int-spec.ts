import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  COMMUNE_ARRETES_WINDOW_MONTHS,
  RisqueCatnat,
  type CarteCommune,
  type IsoDate,
} from '@mon-sinistre/contracts';
import { todayInParis } from 'src/common/time/today-in-paris.js';
import { seedDeadlineRules } from 'src/deadline-rules/deadline-rule.seed.js';
import {
  isoDateToDate,
  resolveDeadline,
} from 'src/deadline-rules/resolve-deadline.js';
import type { DurationUnit } from 'src/generated/prisma/enums.js';
import { PrismaService } from 'src/prisma/prisma.service.js';
import { createIntTestApp } from 'test/helpers/app.js';
import { arreteData, arreteEntryData } from 'test/helpers/arrete.js';
import { commune } from 'test/helpers/commune.js';
import { activeDeclarationRule } from 'test/helpers/deadline-rule.js';

// GET /carte, docs/plan/home-catnat-map.md, Фаза 1 (issue #302) — каждая
// коммуна под arrêté за окно, с рисками и признаком идущего срока.
describe('CarteController GET /carte (integration)', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createIntTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  let today: IsoDate;
  let rule: { duration: number; unit: DurationUnit };

  beforeEach(async () => {
    await prisma.$executeRaw`TRUNCATE TABLE "User", "Commune", "DeadlineRule", "StepTemplate", "Sinistre", "Arrete" CASCADE`;
    await prisma.commune.createMany({
      data: [
        commune('30189', 'Nîmes', '30', 'Gard'),
        commune('13055', 'Marseille', '13', 'Bouches-du-Rhône'),
      ],
    });
    await seedDeadlineRules(prisma);
    // Per test, as the service computes it per request: fixed once for the
    // file, the twelve-month edge below would miss across Paris midnight.
    today = todayInParis();
    rule = await activeDeclarationRule(prisma);
  });

  const daysAgo = (days: number): IsoDate =>
    resolveDeadline(today, -days, 'DAYS');

  /** Publication date whose déclaration deadline falls on `deadline`. */
  const publishedFor = (deadline: IsoDate): IsoDate =>
    resolveDeadline(deadline, -rule.duration, rule.unit);

  async function createEntry(overrides: {
    publishedAt: IsoDate;
    codeInsee?: string | null;
    outcome?: 'RECONNU' | 'REFUSE';
    risque?: string;
  }): Promise<void> {
    await prisma.arrete.create({
      data: {
        ...arreteData(),
        publishedAt: isoDateToDate(overrides.publishedAt),
        entries: {
          create: [
            arreteEntryData(
              overrides.codeInsee === undefined ? '30189' : overrides.codeInsee,
              { outcome: overrides.outcome, risque: overrides.risque },
            ),
          ],
        },
      },
    });
  }

  /** No `Authorization` header anywhere in this spec, and no query string —
   * the endpoint is public and takes no parameter; either one here would hide
   * a regression that changed that. */
  async function carte(): Promise<CarteCommune[]> {
    const res = await app.inject({ method: 'GET', url: '/carte' });
    expect(res.statusCode).toBe(200);
    return JSON.parse(res.payload) as CarteCommune[];
  }

  it('answers an empty list while no arrêté names any commune', async () => {
    expect(await carte()).toEqual([]);
  });

  it('marks a commune still inside its déclaration deadline, its risk in both lists', async () => {
    await createEntry({ publishedAt: daysAgo(10) });

    expect(await carte()).toEqual([
      {
        codeInsee: '30189',
        risques: [RisqueCatnat.INONDATION],
        risquesEnCours: [RisqueCatnat.INONDATION],
        enCours: true,
      },
    ]);
  });

  it('folds the lines of one commune into one entry, en cours only the risk whose deadline still runs', async () => {
    await createEntry({
      publishedAt: publishedFor(daysAgo(1)),
      risque: 'Inondations',
    });
    await createEntry({ publishedAt: daysAgo(10), risque: 'Séismes' });

    expect(await carte()).toEqual([
      {
        codeInsee: '30189',
        risques: [RisqueCatnat.INONDATION, RisqueCatnat.SEISME],
        risquesEnCours: [RisqueCatnat.SEISME],
        enCours: true,
      },
    ]);
  });

  it('includes a publication exactly twelve months old and excludes the day before it', async () => {
    const edge = resolveDeadline(
      today,
      -COMMUNE_ARRETES_WINDOW_MONTHS,
      'MONTHS',
    );
    await createEntry({ publishedAt: edge });
    await createEntry({
      publishedAt: resolveDeadline(edge, -1, 'DAYS'),
      codeInsee: '13055',
    });

    expect((await carte()).map((item) => item.codeInsee)).toEqual(['30189']);
  });

  it('counts a deadline falling today as running and one that fell yesterday as over', async () => {
    await createEntry({ publishedAt: publishedFor(today) });
    await createEntry({
      publishedAt: publishedFor(daysAgo(1)),
      codeInsee: '13055',
    });

    expect(await carte()).toEqual([
      {
        codeInsee: '30189',
        risques: [RisqueCatnat.INONDATION],
        risquesEnCours: [RisqueCatnat.INONDATION],
        enCours: true,
      },
      {
        codeInsee: '13055',
        risques: [RisqueCatnat.INONDATION],
        risquesEnCours: [],
        enCours: false,
      },
    ]);
  });

  it('leaves out a refusal and a line the referential matched to no commune', async () => {
    await createEntry({ publishedAt: daysAgo(10), outcome: 'REFUSE' });
    await createEntry({ publishedAt: daysAgo(10), codeInsee: null });

    expect(await carte()).toEqual([]);
  });

  it('marks a commune merged since the arrêté under the code of its successor', async () => {
    await prisma.commune.create({
      data: {
        ...commune('30188', 'Vieux-Nîmes', '30', 'Gard', '2026-01-01'),
        successorCodeInsee: '30189',
      },
    });
    await createEntry({ publishedAt: daysAgo(10), codeInsee: '30188' });

    expect((await carte()).map((item) => item.codeInsee)).toEqual(['30189']);
  });

  it('marks a commune whose JO wording it cannot classify, with no risk to filter on', async () => {
    await createEntry({
      publishedAt: daysAgo(10),
      risque: 'Chocs mécaniques liés à l’action des vagues',
    });

    expect(await carte()).toEqual([
      {
        codeInsee: '30189',
        risques: [],
        risquesEnCours: [],
        enCours: true,
      },
    ]);
  });
});
