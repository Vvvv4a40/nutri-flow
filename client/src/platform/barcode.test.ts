// @vitest-environment node
import { readFile } from "node:fs/promises";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { describe, expect, test } from "vitest";
import { readBarcode, type BarcodeReader } from "./barcode";
import { photoEnvironment, photoFile } from "../test/photoFixtures";

// a real picture of an ean-13 barcode, drawn the way a camera would see it: a dark code on a light background
function barcodePicture(digits: string, scale = 4, height = 240, quiet = 60): ImageData {
  const left = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
  const invert = (code: string) => code.replace(/[01]/g, bit => (bit === "0" ? "1" : "0"));
  const leftEven = left.map(code => Array.from(invert(code)).reverse().join(""));
  const right = left.map(invert);
  const parities = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
  const digit = (index: number) => Number(digits[index]);
  const parity = parities[digit(0)] ?? "";
  let modules = "101";
  for (let index = 0; index < 6; index++) modules += (parity[index] === "L" ? left : leftEven)[digit(index + 1)] ?? "";
  modules += "01010";
  for (let index = 7; index < 13; index++) modules += right[digit(index)] ?? "";
  modules += "101";

  const width = modules.length * scale + quiet * 2;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < modules.length * scale; x++) {
      if (modules[Math.floor(x / scale)] === "1") {
        const offset = (y * width + x + quiet) * 4;
        data[offset] = data[offset + 1] = data[offset + 2] = 20;
      }
    }
  }

  const picture: ImageData = { data, width, height, colorSpace: "srgb" };
  return picture;
}

async function loadRealReader(): Promise<BarcodeReader> {
  const binary = await readFile(new URL("../../node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", import.meta.url));
  prepareZXingModule({ overrides: { wasmBinary: binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength) } });
  return { readBarcodes };
}

describe("barcode", () => {
  test("the real reader finds the digits of a barcode on a picture", async () => {
    const picture = barcodePicture("3017620422003");

    const digits = await readBarcode(photoFile("image/jpeg"), photoEnvironment({ width: picture.width, height: picture.height, picture }), loadRealReader);

    expect(digits).toBe("3017620422003");
  });

  test("a picture without a barcode gives no digits", async () => {
    const blank = { data: new Uint8ClampedArray(400 * 300 * 4).fill(255), width: 400, height: 300, colorSpace: "srgb" } as ImageData;

    expect(await readBarcode(photoFile("image/jpeg"), photoEnvironment({ width: 400, height: 300, picture: blank }), loadRealReader)).toBeNull();
  });

  test("a photo the browser cannot decode rejects before the reader loads", async () => {
    let loaded = false;
    const load = () => {
      loaded = true;
      return loadRealReader();
    };

    await expect(readBarcode(photoFile("image/jpeg"), photoEnvironment({ decodeError: new Error("EncodingError") }), load)).rejects.toThrow();
    expect(loaded).toBe(false);
  });

  test("the binary of the reader comes from the app itself, never from a public cdn", async () => {
    const source = await readFile(new URL("./barcode.ts", import.meta.url), "utf8");

    expect(source).toMatch(/locateFile/);
    expect(source).toMatch(/zxing_reader\.wasm\?url/);
  });
});
