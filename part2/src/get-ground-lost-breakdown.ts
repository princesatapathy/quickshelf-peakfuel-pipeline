import { openReportData } from "./report-data.ts";
import { describeDataset } from "./describe-dataset.ts";
import { getAnomalyEvents } from "./get-stock-events.ts";
import type { CitationRegistry, CitedRow, CitedValue, EntityFields } from "./row-citation-registry.ts";

export type DropWithCause = { cellKey: string; weight: number; dropMagnitude: number | null; cause: "competitor_push" | "stockout" | "unknown" };

export type MintedGroundLostRow = CitedRow & { rowId: string; relatedEventRowId?: string };

function parseCellKey(cellKey: string): EntityFields {
  const [first, ...rest] = cellKey.split("|");
  return { storeId: first, keyword: rest.join("|") };
}

export function getGroundLostBreakdownFromDrops(
  drops: DropWithCause[],
  anomalyEventRowIdByCellKey: Map<string, string>,
  registry: CitationRegistry,
): MintedGroundLostRow[] {
  const rows: MintedGroundLostRow[] = [];

  for (const drop of drops) {
    const entityFields = parseCellKey(drop.cellKey);

    const magnitudeValue: CitedValue = drop.dropMagnitude === null ? { kind: "not_measured" } : { kind: "number", value: drop.dropMagnitude };
    const magnitudeRow: CitedRow = {
      label: "Drop magnitude",
      display: drop.dropMagnitude === null ? "—" : drop.dropMagnitude.toFixed(2),
      metricKey: { metric: "drop_magnitude", ...entityFields },
      value: magnitudeValue,
      entityFields,
    };
    rows.push({ ...magnitudeRow, rowId: registry.mint(magnitudeRow) });

    const causeRow: CitedRow = {
      label: "Drop cause",
      display: drop.cause,
      metricKey: { metric: "drop_cause", ...entityFields },
      value: { kind: "categorical", value: drop.cause },
      entityFields,
    };
    const relatedEventRowId = drop.cause !== "unknown" ? anomalyEventRowIdByCellKey.get(drop.cellKey) : undefined;
    rows.push({ ...causeRow, rowId: registry.mint(causeRow), relatedEventRowId });
  }

  return rows;
}

export type GetGroundLostBreakdownParams = { city?: string; store?: string; keyword?: string; days: string[]; trackedBrand: string; channel?: "owned" | "rented" };

export function getGroundLostBreakdown(dbPath: string, params: GetGroundLostBreakdownParams, registry: CitationRegistry): MintedGroundLostRow[] {
  const dataset = describeDataset(dbPath);
  const reportData = openReportData(dbPath);
  const report = reportData.buildDailyVisibilityReport(params.trackedBrand, params.days);
  reportData.close();

  const drops = (params.channel === "rented" ? report.rentedDrops : report.ownedDrops).filter((d) => {
    const [storeId, ...rest] = d.cellKey.split("|");
    const keyword = rest.join("|");
    if (params.store && storeId !== params.store) return false;
    if (params.keyword && keyword !== params.keyword) return false;
    if (params.city) {
      const store = dataset.stores.find((s) => s.storeId === storeId);
      if (!store || store.city !== params.city) return false;
    }
    return true;
  });

  // Build the anomaly-event cross-reference internally, on the same registry, so a city-level
  // onset (sponsored_push) correctly maps to every store in that city a drop was found in.
  const anomalyEventRowIdByCellKey = new Map<string, string>();
  const anomalyEvents = getAnomalyEvents(dbPath, { city: params.city, store: params.store, keyword: params.keyword, days: params.days, trackedBrand: params.trackedBrand }, registry);
  for (const event of anomalyEvents) {
    if (event.display === "sponsored_push") {
      const city = event.entityFields.city;
      const keyword = event.entityFields.keyword;
      for (const store of dataset.stores.filter((s) => !city || s.city === city)) {
        anomalyEventRowIdByCellKey.set(`${store.storeId}|${keyword}`, event.rowId);
      }
    } else if (event.display === "stockout") {
      const storeId = event.entityFields.storeId;
      const keyword = event.entityFields.keyword;
      if (storeId && keyword) anomalyEventRowIdByCellKey.set(`${storeId}|${keyword}`, event.rowId);
    }
  }

  return getGroundLostBreakdownFromDrops(drops, anomalyEventRowIdByCellKey, registry);
}
