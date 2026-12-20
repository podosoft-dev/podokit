import { describe, expect, it } from "bun:test";
import type { ObjectStore, PutObjectOptions } from "@podosoft/podokit-runtime";
import { BlogImageService } from "./blog-image.service";

describe("BlogImageService", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  /** An object store that keeps its objects in memory. */
  function memoryStore() {
    const objects = new Map<string, { body: Buffer; contentType?: string }>();
    const store = {
      put: async (key: string, body: Buffer, options: PutObjectOptions = {}) => {
        objects.set(key, { body, ...options });
        return { key, size: body.byteLength };
      },
      get: async (key: string) => {
        const object = objects.get(key);
        return object ? { key, size: object.body.byteLength, body: new Blob([new Uint8Array(object.body)]).stream() } : null;
      },
    } as unknown as ObjectStore;
    return { objects, store };
  }

  it("detects image bytes and writes a stable public key", async () => {
    const { objects, store } = memoryStore();

    const result = await new BlogImageService(store).upload(png);

    const [stored] = [...objects];
    expect(stored?.[0]).toMatch(/^blog-images\/[0-9a-f-]{36}\.png$/);
    expect(stored?.[1].contentType).toBe("image/png");
    expect(result.url).toBe(`/api/blog/images/${result.id}`);
  });

  it("reads an image back and answers 404 for anything else", async () => {
    const { objects, store } = memoryStore();
    const service = new BlogImageService(store);
    objects.set("blog-images/notes.txt", { body: png });
    const { id } = await service.upload(png);

    const image = await service.get(id);
    expect(Buffer.from(image.body)).toEqual(png);
    expect(image.contentType).toBe("image/png");
    for (const missing of ["00000000-0000-4000-8000-000000000000.png", "notes.txt"]) {
      await expect(service.get(missing)).rejects.toMatchObject({ code: "BLOG_IMAGE_NOT_FOUND", statusCode: 404 });
    }
  });

  it("does not call an image missing when the storage fails", async () => {
    const store = { get: () => Promise.reject(new Error("storage is down")) } as unknown as ObjectStore;
    expect(new BlogImageService(store).get("00000000-0000-4000-8000-000000000000.png")).rejects.toThrow("storage is down");
  });

  it("rejects content whose bytes are not a supported image", async () => {
    const service = new BlogImageService(memoryStore().store);
    expect(service.upload(Buffer.from("not an image"))).rejects.toMatchObject({
      code: "BLOG_IMAGE_TYPE_INVALID",
      statusCode: 400,
    });
  });
});
