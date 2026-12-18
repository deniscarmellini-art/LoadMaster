import type { Camion } from "../models/Camion";
import { scanningCounterColors } from "./panelScanningSummary";
import type { SummaryFieldColors } from "../components/shared/CompactOperationalSummary";

const labels = ["Elementi previsti", "Elementi disponibili", "Elementi caricati", "Elementi mancanti"] as const;
const valid = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** Display only: all counts come from one dashboard row, never a mix of async snapshots. */
export function truckLoadingSummaryKpis(row: Pick<Camion, "previsti" | "pronti" | "caricati"> | undefined): Array<[string, string | number]> {
  if (!row || !valid(row.previsti) || !valid(row.pronti) || !valid(row.caricati) || !Number.isSafeInteger(row.pronti + row.caricati))
    return labels.map(label => [label, "—"]);
  const values = [row.previsti, row.pronti + row.caricati, row.caricati, Math.max(0, row.previsti - row.caricati)];
  return labels.map((label, index) => [label, values[index]!]);
}

export function truckLoadingSummaryColors(kpis: ReadonlyArray<readonly [string, string | number]>): Record<string, SummaryFieldColors> {
  const values = new Map(kpis), expected = values.get(labels[0]), available = values.get(labels[1]), loaded = values.get(labels[2]), missing = values.get(labels[3]);
  if (!valid(expected) || !valid(available) || !valid(loaded) || !valid(missing)) return {};
  const colors: Record<string, SummaryFieldColors> = {};
  const progress = (value: number) => value > expected ? scanningCounterColors.error
    : expected > 0 ? (value === expected ? scanningCounterColors.success : scanningCounterColors.warning) : undefined;
  const loadColor = progress(loaded), availableColor = progress(available);
  if (loadColor) { colors[labels[0]] = loadColor; colors[labels[2]] = loadColor; }
  if (availableColor) colors[labels[1]] = availableColor;
  if (missing > 0 || expected > 0) colors[labels[3]] = missing > 0 ? scanningCounterColors.error : scanningCounterColors.success;
  return colors;
}
