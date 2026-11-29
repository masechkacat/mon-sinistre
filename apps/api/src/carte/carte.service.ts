import { Injectable, Logger } from '@nestjs/common';
import type { CarteCommune, RisqueCatnat } from '@mon-sinistre/contracts';
import { arretesWindowStart } from 'src/common/time/arretes-window.js';
import { todayInParis } from 'src/common/time/today-in-paris.js';
import { loadSuccessorMap } from 'src/communes/load-successor-map.js';
import { DeadlineRuleService } from 'src/deadline-rules/deadline-rule.service.js';
import { dateToIsoDate } from 'src/deadline-rules/resolve-deadline.js';
import { classifyRisques } from 'src/jorf/parse/classify-risques.js';
import { resolveCurrentCode } from 'src/jorf/recipients/resolve-recipients.js';
import { PrismaService } from 'src/prisma/prisma.service.js';
import { legalStepDate } from 'src/sinistres/build-step-snapshot.js';

/** One commune's lines while they are being folded into a {@link CarteCommune}. */
interface CarteRow {
  risques: Set<RisqueCatnat>;
  risquesEnCours: Set<RisqueCatnat>;
  enCours: boolean;
}

@Injectable()
export class CarteService {
  private readonly logger = new Logger(CarteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly deadlineRules: DeadlineRuleService,
  ) {}

  /** Every commune a recognising arrêté named inside the window, one row each
   * — docs/research/home-catnat-map.md, «API карты» owns the shape. */
  async communes(): Promise<CarteCommune[]> {
    const today = todayInParis();
    const [entries, successorOf] = await Promise.all([
      this.prisma.arreteEntry.findMany({
        where: {
          outcome: 'RECONNU',
          arrete: { publishedAt: { gte: arretesWindowStart(today) } },
        },
        select: {
          codeInsee: true,
          risque: true,
          outcome: true,
          arrete: { select: { publishedAt: true } },
        },
        // What makes the answer stable: the order communes appear in it, and
        // the order of `risques` inside each one.
        orderBy: { id: 'asc' },
      }),
      loadSuccessorMap(this.prisma),
    ]);

    const ruleFor = await this.deadlineRules.declarationRulesFor(
      entries,
      this.logger,
      'the communes of that date are marked on the map without a running deadline',
    );

    const rows = new Map<string, CarteRow>();
    for (const entry of entries) {
      const code = resolveCurrentCode(entry.codeInsee, successorOf);
      if (code === null) {
        continue;
      }
      const rule = ruleFor(entry);
      const enCours =
        rule !== null &&
        legalStepDate(dateToIsoDate(entry.arrete.publishedAt), rule) >= today;
      const row = rows.get(code) ?? {
        risques: new Set<RisqueCatnat>(),
        risquesEnCours: new Set<RisqueCatnat>(),
        enCours: false,
      };
      rows.set(code, row);
      row.enCours ||= enCours;
      for (const risque of classifyRisques(entry.risque)) {
        row.risques.add(risque);
        if (enCours) {
          row.risquesEnCours.add(risque);
        }
      }
    }

    return [...rows].map(([codeInsee, row]) => ({
      codeInsee,
      risques: [...row.risques],
      risquesEnCours: [...row.risquesEnCours],
      enCours: row.enCours,
    }));
  }
}
