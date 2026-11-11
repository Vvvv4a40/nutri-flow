// photos of a label and of a barcode (media.mjs of the blazor client). a phone stores a portrait shot lying on its side
// with a rotation tag the label reader does not apply, so every photo goes through a canvas, which draws it upright

export const maximumPhotoBytes = 8 * 1024 * 1024;
export const maximumPhotoSide = 2560;
export const maximumBarcodeSide = 2000;
const jpegQuality = 0.92;
const acceptedPhotoTypes = ["image/jpeg", "image/png", "image/webp"];

// the part of the page the canvas needs, so tests can give their own
export type PhotoEnvironment = {
  URL: { createObjectURL: (blob: Blob) => string; revokeObjectURL: (url: string) => void };
  document: { createElement: (tag: string) => unknown };
};

type Picture = { naturalWidth: number; naturalHeight: number; src: string; decode: () => Promise<void> };
type Context = {
  fillStyle: string;
  fillRect: (x: number, y: number, width: number, height: number) => void;
  drawImage: (image: Picture, x: number, y: number, width: number, height: number) => void;
  getImageData: (x: number, y: number, width: number, height: number) => ImageData;
};
type Canvas = {
  width: number;
  height: number;
  getContext: (kind: "2d", options: { willReadFrequently: boolean }) => Context | null;
  toBlob: (callback: (blob: Blob | null) => void, type: string, quality: number) => void;
};

const browser = (): PhotoEnvironment => globalThis;

export function canSendAsIs(file: Blob): boolean {
  return acceptedPhotoTypes.includes(file.type) && file.size <= maximumPhotoBytes;
}

// the photo to send: a jpeg drawn upright within the limits. a file only the canvas fails on is still worth sending,
// the server checks its content anyway; anything else rejects
export async function preparePhoto(file: Blob, environment: PhotoEnvironment = browser()): Promise<Blob> {
  try {
    return await encodeJpeg(file, environment);
  } catch (error) {
    if (!canSendAsIs(file)) throw error;
    return file;
  }
}

// the pixels of the photo for the barcode reader, small enough to read fast
export async function readPixels(file: Blob, environment: PhotoEnvironment = browser()): Promise<ImageData> {
  const { canvas, context } = await drawPhoto(file, environment, maximumBarcodeSide);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

async function encodeJpeg(file: Blob, environment: PhotoEnvironment): Promise<Blob> {
  const { canvas } = await drawPhoto(file, environment, maximumPhotoSide);
  const encoded = await new Promise<Blob | null>(resolve => {
    canvas.toBlob(resolve, "image/jpeg", jpegQuality);
  });
  if (encoded === null || encoded.size > maximumPhotoBytes) throw new Error("The photo cannot be encoded within the limit.");
  return encoded;
}

async function drawPhoto(file: Blob, environment: PhotoEnvironment, maximumSide: number): Promise<{ canvas: Canvas; context: Context }> {
  const url = environment.URL.createObjectURL(file);
  try {
    const image = environment.document.createElement("img") as Picture;
    image.src = url;
    await image.decode();
    const scale = Math.min(1, maximumSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = environment.document.createElement("canvas") as Canvas;
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("The browser gave no canvas to draw the photo on.");
    // jpeg has no transparency, it would turn black
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, context };
  } finally {
    environment.URL.revokeObjectURL(url);
  }
}
