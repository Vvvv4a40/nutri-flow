import { describe, expect, test } from "vitest";
import { photoEnvironment, photoFile } from "../test/photoFixtures";
import { canSendAsIs, maximumPhotoBytes, preparePhoto, readPixels } from "./photo";

describe("photo", () => {
  test("jpeg, png and webp within the limit can be sent as they are when the canvas fails", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp"]) expect(canSendAsIs(photoFile(type))).toBe(true);

    expect(canSendAsIs(photoFile("image/heic"))).toBe(false);
    expect(canSendAsIs(photoFile(""))).toBe(false);
    expect(canSendAsIs({ type: "image/jpeg", size: maximumPhotoBytes + 1 } as Blob)).toBe(false);
    expect(canSendAsIs({ type: "image/jpeg", size: maximumPhotoBytes } as Blob)).toBe(true);
  });

  test("every photo goes through the canvas, which draws it upright", async () => {
    const page = photoEnvironment();

    const photo = await preparePhoto(photoFile("image/jpeg", 4), page);

    expect(photo.type).toBe("image/jpeg");
    expect(photo.size).toBe(5);
    expect(page.calls.drawn).toHaveLength(1);
  });

  test("a good file the canvas cannot draw is sent as it is", async () => {
    const original = photoFile("image/png", 4);

    const photo = await preparePhoto(original, photoEnvironment({ decodeError: new Error("EncodingError") }));

    expect(photo).toBe(original);
  });

  test("heic becomes a jpeg with the long side within 2560 px over a white background", async () => {
    const page = photoEnvironment({ width: 4000, height: 3000 });

    const photo = await preparePhoto(photoFile("image/heic"), page);

    expect(photo.type).toBe("image/jpeg");
    expect(page.calls.canvases.map(canvas => [canvas.width, canvas.height])).toEqual([[2560, 1920]]);
    expect(page.calls.drawn).toEqual([[0, 0, 2560, 1920]]);
    expect(page.calls.fills).toEqual([[0, 0, 2560, 1920]]);
    expect(page.calls.encodings).toEqual([{ type: "image/jpeg", quality: 0.92 }]);
    expect(page.calls.revoked).toEqual(["blob:photo"]);
  });

  test("a small photo in another format is not enlarged", async () => {
    const page = photoEnvironment({ width: 800, height: 600 });

    await preparePhoto(photoFile("image/gif"), page);

    expect(page.calls.canvases.map(canvas => [canvas.width, canvas.height])).toEqual([[800, 600]]);
  });

  test("a large jpeg is encoded again to fit the limit", async () => {
    const page = photoEnvironment();

    const photo = await preparePhoto(photoFile("image/jpeg", maximumPhotoBytes + 1), page);

    expect(photo.size).toBe(5);
    expect(page.calls.encodings).toHaveLength(1);
  });

  test("what the browser cannot decode or encode rejects and cleans up", async () => {
    for (const page of [
      photoEnvironment({ decodeError: new Error("EncodingError") }),
      photoEnvironment({ encoded: null }),
      photoEnvironment({ encoded: photoFile("image/jpeg", maximumPhotoBytes + 1) }),
    ]) {
      await expect(preparePhoto(photoFile("image/heic"), page)).rejects.toThrow();
      expect(page.calls.revoked).toEqual(["blob:photo"]);
    }
  });

  test("the pixels for the barcode reader are drawn within 2000 px", async () => {
    const picture = { width: 2000, height: 1500 } as ImageData;
    const page = photoEnvironment({ picture });

    expect(await readPixels(photoFile("image/jpeg"), page)).toBe(picture);
    expect(page.calls.canvases.map(canvas => [canvas.width, canvas.height])).toEqual([[2000, 1500]]);
  });
});
