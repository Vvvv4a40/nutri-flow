import type { PhotoEnvironment } from "../platform/photo";

// a photo file and the page around the canvas for the tests of photos and barcodes
export function photoFile(type: string, size = 3): Blob {
  return new Blob([new Uint8Array(size)], { type });
}

type Calls = {
  urls: Blob[];
  revoked: string[];
  fills: number[][];
  drawn: number[][];
  encodings: { type: string; quality: number }[];
  canvases: { width: number; height: number }[];
};

// the page around the canvas: records what was drawn and encodes it into a fixed result
export function photoEnvironment({
  width = 4000,
  height = 3000,
  decodeError = null,
  encoded = new Blob([new Uint8Array(5)], { type: "image/jpeg" }),
  picture = null,
}: {
  width?: number;
  height?: number;
  decodeError?: Error | null;
  encoded?: Blob | null;
  picture?: ImageData | null;
} = {}): PhotoEnvironment & { calls: Calls } {
  const calls: Calls = { urls: [], revoked: [], fills: [], drawn: [], encodings: [], canvases: [] };
  return {
    calls,
    URL: {
      createObjectURL(value) {
        calls.urls.push(value);
        return "blob:photo";
      },
      revokeObjectURL: url => {
        calls.revoked.push(url);
      },
    },
    document: {
      createElement(tag) {
        if (tag === "img") {
          return {
            naturalWidth: width,
            naturalHeight: height,
            src: "",
            decode: () => (decodeError === null ? Promise.resolve() : Promise.reject(decodeError)),
          };
        }

        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({
            fillStyle: "",
            fillRect: (...args: number[]) => calls.fills.push(args),
            drawImage: (_image: unknown, ...args: number[]) => calls.drawn.push(args),
            getImageData: () => picture,
          }),
          toBlob(callback: (blob: Blob | null) => void, type: string, quality: number) {
            calls.encodings.push({ type, quality });
            callback(encoded);
          },
        };
        calls.canvases.push(canvas);
        return canvas;
      },
    },
  };
}
