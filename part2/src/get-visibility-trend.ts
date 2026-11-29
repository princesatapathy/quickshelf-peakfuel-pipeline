import { openReportData, formatShare, formatShareDelta, type ValueDisplay } from "./report-data.ts";
import { describeDataset } from "./describe-dataset.ts";
import type { CitationRegistry, CitedRow, CitedValue, MetricKey, EntityFields } from "./row-citation-registry.ts";

export type GetVisibilityTrendParams = { store?: string; city?: string; keyword: string; days: string[]; trackedBrand: string };

export type MintedRow = CitedRow & { rowId: string };

function mint(registry: CitationRegistry, label: string, display: string, value: CitedValue, metricKey: MetricKey, entityFields: EntityFields): MintedRow {
  const row: CitedRow = { label, display, metricKey, value, entityFields };
  const rowId = registry.mint(row);
  return { ...row, rowId };
}

function toCitedValue(vd: ValueDisplay): CitedValue {
  return vd.value === null ? { kind: "not_measured" } : { kind: "number", value: vd.value };
}

function mintPair(
  registry: CitationRegistry,
  day: string,
  owned: ValueDisplay,
  rented: ValueDisplay,
  entityFields: EntityFields,
): MintedRow[] {
  return [
    mint(registry, "Owned visibility", owned.display, toCitedValue(owned), { metric: "owned_visibility", day, ...entityFields }, entityFields),
    mint(registry, "Rented visibility", rented.display, toCitedValue(rented), { metric: "rented_visibility", day, ...entityFields }, entityFields),
  ];
}

export function getVisibilityTrend(dbPath: string, params: GetVisibilityTrendParams, registry: CitationRegistry) {
  const reportData = openReportData(dbPath);
  const dataset = describeDataset(dbPath);
  const rows: MintedRow[] = [];

  if (params.store) {
    const { canonicalStore, requestedAs } = reportData.resolveStore(params.store);
    for (const day of params.days) {
      const visibility = reportData.getCellVisibility(canonicalStore, params.keyword, day, params.trackedBrand);
      rows.push(...mintPair(registry, day, visibility.ownedVisibility, visibility.rentedVisibility, { storeId: canonicalStore, keyword: params.keyword }));
    }
    reportData.close();
    return { rows, periodSummary: undefined };
  }

  const city = params.city;
  const cityStoreIds = city ? dataset.stores.filter((s) => s.city === city).map((s) => s.storeId) : dataset.stores.map((s) => s.storeId);

  const ownedByDay: (number | null)[] = [];
  const rentedByDay: (number | null)[] = [];
  const contributingStoresSet = new Set<string>();
  const notMeasuredStoresSet = new Set<string>(cityStoreIds);

  for (const day of params.days) {
    const rollup = reportData.getRollup(day, params.trackedBrand, city, params.keyword);
    const ownedDisplay: ValueDisplay = { value: rollup.ownedVisibility, display: formatShare(rollup.ownedVisibility), label: rollup.ownedVisibility === null ? "not yet measured" : "Live", sourceDay: rollup.ownedVisibility === null ? null : day };
    const rentedDisplay: ValueDisplay = { value: rollup.rentedVisibility, display: formatShare(rollup.rentedVisibility), label: rollup.rentedVisibility === null ? "not yet measured" : "Live", sourceDay: rollup.rentedVisibility === null ? null : day };
    const measuredDisplay: ValueDisplay = { value: rollup.measuredWeightFraction, display: formatShare(rollup.measuredWeightFraction), label: "Live", sourceDay: day };

    const entityFields: EntityFields = city ? { city, keyword: params.keyword } : { keyword: params.keyword };
    rows.push(...mintPair(registry, day, ownedDisplay, rentedDisplay, entityFields));
    rows.push(mint(registry, "Measured weight fraction", measuredDisplay.display, toCitedValue(measuredDisplay), { metric: "measured_weight_fraction", day, ...entityFields }, entityFields));

    ownedByDay.push(rollup.ownedVisibility);
    rentedByDay.push(rollup.rentedVisibility);

    for (const storeId of cityStoreIds) {
      const cellVisibility = reportData.getCellVisibility(storeId, params.keyword, day, params.trackedBrand);
      if (cellVisibility.ownedVisibility.value !== null || cellVisibility.rentedVisibility.value !== null) {
        contributingStoresSet.add(storeId);
        notMeasuredStoresSet.delete(storeId);
      }
    }
  }

  const firstOwned = ownedByDay.find((v) => v !== null) ?? null;
  const lastOwned = [...ownedByDay].reverse().find((v) => v !== null) ?? null;
  const firstRented = rentedByDay.find((v) => v !== null) ?? null;
  const lastRented = [...rentedByDay].reverse().find((v) => v !== null) ?? null;

  const ownedDelta = firstOwned !== null && lastOwned !== null ? lastOwned - firstOwned : null;
  const rentedDelta = firstRented !== null && lastRented !== null ? lastRented - firstRented : null;
  const entityFields: EntityFields = city ? { city, keyword: params.keyword } : { keyword: params.keyword };

  const periodSummaryRows: MintedRow[] = [
    mint(registry, "Owned visibility period delta", formatShareDelta(ownedDelta), ownedDelta === null ? { kind: "not_measured" } : { kind: "number", value: ownedDelta }, { metric: "owned_visibility_period_delta", ...entityFields }, entityFields),
    mint(registry, "Rented visibility period delta", formatShareDelta(rentedDelta), rentedDelta === null ? { kind: "not_measured" } : { kind: "number", value: rentedDelta }, { metric: "rented_visibility_period_delta", ...entityFields }, entityFields),
  ];

  reportData.close();

  return {
    rows,
    periodSummary: {
      rows: periodSummaryRows,
      contributingStores: [...contributingStoresSet].sort(),
      notMeasuredStores: [...notMeasuredStoresSet].sort(),
    },
  };
}


