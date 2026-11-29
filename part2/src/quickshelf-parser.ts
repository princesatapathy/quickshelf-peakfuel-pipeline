export type ParsedSearchResultItem = {
  position: number;
  productId: string;
  title: string;
  brand: string;
  price: number;
  mrp: number;
  inStock: boolean;
  sponsored: boolean;
};

export type ParsedSearchPage =
  | {
      isSoftFailure: false;
      storeId: string;
      keyword: string;
      day: string;
      page: number;
      total: number;
      hasNext: boolean;
      results: ParsedSearchResultItem[];
    }
  | {
      isSoftFailure: true;
      storeId: string;
      keyword: string;
      day: string;
      page: number;
    };

export function parseQuickshelfSearchResponse(raw: any): ParsedSearchPage {
  if (!("total" in raw)) {
    return {
      isSoftFailure: true,
      storeId: raw.store_id,
      keyword: raw.keyword,
      day: raw.day,
      page: raw.page,
    };
  }

  return {
    isSoftFailure: false,
    storeId: raw.store_id,
    keyword: raw.keyword,
    day: raw.day,
    page: raw.page,
    total: raw.total,
    hasNext: raw.has_next,
    results: raw.results.map((item: any) => ({
      position: item.position,
      productId: item.product_id,
      title: item.title,
      brand: item.brand,
      price: item.price,
      mrp: item.mrp,
      inStock: item.in_stock,
      sponsored: item.sponsored,
    })),
  };
}
