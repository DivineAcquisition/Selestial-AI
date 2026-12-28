import { describe, expect, it, vi } from "vitest";
import { generateMetadata } from "./layout";

const { preview } = vi.hoisted(() => ({ preview: vi.fn() }));
vi.mock("./public-preview", () => ({ publishedPreview: preview }));
const route = { params: Promise.resolve({ handle: "alpha", slug: "home" }) };
const page = { handle: "alpha", slug: "home", name: "Alpha Cleaning", heading: "Where do you need service?", action: "Book online", description: "Enter your ZIP", color: "#005500" };

describe("booking link previews", () => {
  it("uses the company's own image and name", async () => {
    preview.mockResolvedValue({ ...page, image: "https://example.com/photo.jpg" });
    const data = await generateMetadata(route);
    expect(data.title).toEqual({ absolute: "Alpha Cleaning · Book online" });
    expect(data.openGraph?.images).toMatchObject([{ url: "https://example.com/photo.jpg" }]);
    expect(data.twitter?.images).toEqual(data.openGraph?.images);
  });
  it("points to the branded image route if there is no photo or logo", async () => {
    preview.mockResolvedValue(page);
    const meta = await generateMetadata(route);
    expect(JSON.stringify(meta.openGraph?.images)).toContain("/b/alpha/home/share");
  });
  it("does not show the root image or company data for unpublished links", async () => {
    preview.mockResolvedValue(null);
    const data = await generateMetadata(route);
    expect(data.openGraph?.images).toEqual([]);
    expect(data.twitter?.images).toEqual([]);
  });
});
