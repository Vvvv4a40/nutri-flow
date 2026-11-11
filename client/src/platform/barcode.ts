import type { ReaderOptions, ReadResult } from "zxing-wasm/reader";
import { readPixels, type PhotoEnvironment } from "./photo";

// the digits of a barcode on a photo. safari has no BarcodeDetector, so zxing-wasm reads it the same way in every
// browser and without the network. the reader and its binary load only when a barcode is read, not with the app

export type BarcodeReader = { readBarcodes: (picture: ImageData, options: ReaderOptions) => Promise<ReadResult[]> };

const readerOptions: ReaderOptions = {
  formats: ["EAN13", "EAN8", "UPCA", "UPCE"],
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  maxNumberOfSymbols: 1,
};

// the reader did not download, for example offline: the photo itself may be fine
export class BarcodeReaderUnavailable extends Error {
  override readonly name = "BarcodeReaderUnavailable";

  constructor(options?: { cause?: unknown }) {
    super("Не удалось загрузить распознавание штрихкода. Проверьте подключение и повторите или введите цифры.", options);
  }
}

let reader: Promise<BarcodeReader> | null = null;

export function loadBarcodeReader(): Promise<BarcodeReader> {
  reader ??= Promise.all([import("zxing-wasm/reader"), import("zxing-wasm/reader/zxing_reader.wasm?url")])
    .then(async ([module, wasm]) => {
      // by default the library fetches its binary from a public cdn: the csp forbids that, so it comes from this app.
      // it is fetched here and not on the first read, so a failed download is not taken for an unreadable barcode
      await module.prepareZXingModule({
        overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasm.default : prefix + path) },
        fireImmediately: true,
      });
      return module;
    })
    .catch((error: unknown) => {
      // a failed download is tried again with the next photo
      reader = null;
      throw new BarcodeReaderUnavailable({ cause: error });
    });
  return reader;
}

// null when the photo has no readable barcode; rejects when the browser cannot read the photo itself, and with
// BarcodeReaderUnavailable when the reader cannot be loaded
export async function readBarcode(
  file: Blob,
  environment?: PhotoEnvironment,
  load: () => Promise<BarcodeReader> = loadBarcodeReader,
): Promise<string | null> {
  const picture = await readPixels(file, environment);
  const { readBarcodes } = await load();
  const found = await readBarcodes(picture, readerOptions);
  return found.find(barcode => barcode.isValid)?.text ?? null;
}
