export interface BatchItem {
  position: number;
  productId: string | null;
  title: string | null;
  brand: string | null;
  price: number | null;
  mrp: number | null;
  inStock: boolean | null;
  sponsored: boolean;
}

export const CORRUPTION_SHARE_THRESHOLD = 0.5;

function isItemCorrupted(item: BatchItem, priorItem: BatchItem | undefined): boolean {
  if (item.price === 0) return true;
  if (item.productId == null || item.title == null || item.brand == null || item.mrp == null) return true;
  if (priorItem?.inStock === true && item.inStock === false) return true;
  return false;
}

// Matched by productId, never by position: position is exactly what the Brawn push
// reorders, so pairing items by it would misattribute an unrelated product's stock/price
// to the wrong slot during a push and could manufacture a false corruption signal.
export function isBatchCorrupted(batch: BatchItem[], priorBatch: BatchItem[]): boolean {
  if (batch.length === 0) return false;
  const priorByProductId = new Map(priorBatch.map((item) => [item.productId, item]));
  const corruptedCount = batch.filter((item) => isItemCorrupted(item, priorByProductId.get(item.productId))).length;
  return corruptedCount / batch.length > CORRUPTION_SHARE_THRESHOLD;
}
