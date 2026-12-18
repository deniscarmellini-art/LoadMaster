import type { Camion } from "../models/Camion";
import type { Commessa } from "../types/excel";

export interface PanelScanningSummaryData {
  target: Pick<Camion, "cliente" | "commessa" | "camion">;
  commessa: Pick<Commessa, "riferimento">;
  expected: number | null | undefined;
  available: number | null | undefined;
  missing: number | null | undefined;
  packages: number | null | undefined;
}

export function panelScanningSummaryFields(data: PanelScanningSummaryData): [string, string | number][] {
  const count = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? value : "—";
  const display = (value: string | undefined) => value?.trim() || "—";
  return [
    ["Cliente", display(data.target.cliente)],
    ["Riferimento ordine", display(data.commessa.riferimento)],
    ["Commessa", display(data.target.commessa)],
    ["Camion", display(data.target.camion)],
    ["Previsti", count(data.expected)],
    ["Disponibili", count(data.available)],
    ["Mancanti", count(data.missing)],
    ["Pacchi creati", count(data.packages)],
  ];
}

/** Scanning-only presentation. Unknown/empty counters never imply completion. */
export const scanningCounterColors = {
  warning: { background: "#facc15", color: "#111827" },
  success: { background: "#166534", color: "#ffffff" },
  error: { background: "#991b1b", color: "#ffffff" },
  packages: { background: "#1e40af", color: "#ffffff" },
} as const;

export function panelScanningSummaryColors(data: PanelScanningSummaryData) {
  const valid = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  const colors: Record<string, { background: string; color: string }> = { "Pacchi creati": scanningCounterColors.packages };
  if (valid(data.expected) && valid(data.available)) {
    const material = data.available > data.expected ? scanningCounterColors.error
      : data.expected > 0 ? (data.available === data.expected ? scanningCounterColors.success : scanningCounterColors.warning) : undefined;
    if (material) { colors.Previsti = material; colors.Disponibili = material; }
    if (valid(data.missing) && (data.missing > 0 || data.expected > 0))
      colors.Mancanti = data.missing > 0 ? scanningCounterColors.error : scanningCounterColors.success;
  }
  return colors;
}
