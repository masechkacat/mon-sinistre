import { DECLARATION_ASSUREUR_CODE } from 'src/deadline-rules/deadline-rule.seed.js';
import type { StepAnchor } from 'src/generated/prisma/enums.js';
import type { PrismaService } from 'src/prisma/prisma.service.js';

/** The seeded `DECLARATION_ASSUREUR` row as the database holds it — every spec
 * asserting a déclaration date reads its `duration`, `unit` and source off
 * this instead of restating the seed's numbers. */
export const activeDeclarationRule = (
  prisma: Pick<PrismaService, 'deadlineRule'>,
) =>
  prisma.deadlineRule.findFirstOrThrow({
    where: { code: DECLARATION_ASSUREUR_CODE },
  });

/** `DECLARATION_ASSUREUR`'s real seed values — the default every override in the test suite starts from, so a schema-only test doesn't have to restate them. */
export function deadlineRuleData(
  overrides: Partial<{
    code: string;
    anchor: StepAnchor;
    duration: number;
    effectiveFrom: Date;
    effectiveTo: Date | null;
  }> = {},
) {
  return {
    code: overrides.code ?? 'DECLARATION_ASSUREUR',
    duration: overrides.duration ?? 30,
    unit: 'DAYS' as const,
    anchor: overrides.anchor ?? 'DATE_PUBLICATION_ARRETE',
    effectiveFrom: overrides.effectiveFrom ?? new Date('2023-01-01'),
    effectiveTo:
      overrides.effectiveTo === undefined ? null : overrides.effectiveTo,
    sourceUrl:
      'https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006792617/',
    sourceVerifiedAt: new Date('2026-08-18'),
  };
}
