import type { Product } from "./catalog";
import { ApiException } from "./errors";
import { apiRequest } from "./http";
import type { components } from "./schema";

export type LabelDraft = components["schemas"]["NutritionLabelDraftResponse"];

// what the user checked on the label screen, per 100 g: the server keeps the photo reference as the source
export type LabelProduct = {
  photoReference: string;
  name: string;
  calories: number;
  proteinGrams: number;
  fatGrams: number;
  carbohydratesGrams: number;
  barcode: string | null;
};

// asp.net core binds a part as a file only when it has a file name; the name itself is not used
function upload(name: "audio" | "photo", content: Blob): FormData {
  const form = new FormData();
  const extension = content.type.split("/")[1]?.split(";")[0] ?? "bin";
  form.append(name, content, `${name}.${extension}`);
  return form;
}

export async function transcribe(audio: Blob, signal?: AbortSignal): Promise<string> {
  const result = await apiRequest("post", "/api/audio/transcribe", { body: upload("audio", audio), ...(signal ? { signal } : {}) });
  return result.text;
}

export function analyzeLabel(photo: Blob): Promise<LabelDraft> {
  return apiRequest("post", "/api/labels/analyze", { body: upload("photo", photo) });
}

// the server takes only values per 100 g: the user recalculated a serving and checked them
export function addLabelProduct(product: LabelProduct): Promise<Product> {
  return apiRequest("post", "/api/products/from-label", { body: { ...product, basis: "Per100Grams" } });
}

// the catalog first, then open food facts; a found product is in the catalog from now on.
// null when no source knows the barcode or has its whole nutrition: for the user both mean adding it by hand
export async function findByBarcode(barcode: string): Promise<Product | null> {
  try {
    return await apiRequest("get", "/api/products/barcode/{barcode}", { path: { barcode } });
  } catch (error) {
    if (error instanceof ApiException && (error.code === "product_not_found" || error.code === "unprocessable")) return null;
    throw error;
  }
}
