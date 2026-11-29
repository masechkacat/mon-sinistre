import {
  COMMUNE_ARRETES_WINDOW_MONTHS,
  type IsoDate,
} from '@mon-sinistre/contracts';
import {
  isoDateToDate,
  resolveDeadline,
} from 'src/deadline-rules/resolve-deadline.js';

/**
 * Oldest publication date still inside the `COMMUNE_ARRETES_WINDOW_MONTHS`
 * window, shaped as the `publishedAt: { gte: … }` bound both public reads of
 * `ArreteEntry` apply — the commune answer (`src/dossier/`) and the map
 * (`src/carte/`). One definition, so the two never disagree about which
 * arrêtés "the last twelve months" covers.
 */
export const arretesWindowStart = (today: IsoDate): Date =>
  isoDateToDate(
    resolveDeadline(today, -COMMUNE_ARRETES_WINDOW_MONTHS, 'MONTHS'),
  );
