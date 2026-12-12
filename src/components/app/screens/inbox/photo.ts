import { InputNotice } from "@/lib/app/request-error";
/**
 * A photo made small enough to go by MMS. Carriers refuse large pictures, and the Inbox sends at most 1 MB
 * (OUTBOUND_MAX in convex/lib/inbox/media.ts), so the browser shrinks the photo before it is uploaded: the long
 * side to 1600 pixels, saved as JPEG, at lower quality until it fits. A GIF is sent as it is, if it is small
 * enough, so it keeps moving.
 */
export const PHOTO_LIMIT = 1_000_000;
const LONG_SIDE = 1600;
const QUALITIES = [0.86, 0.78, 0.7, 0.6, 0.5, 0.4];

export type Shrunk = { blob: Blob; type: string; width: number; height: number };

export async function shrinkPhoto(file: File): Promise<Shrunk> {
  if (!file.type.startsWith("image/")) throw new InputNotice("Attach a photo: a JPEG, PNG or GIF.");
  if (file.type === "image/gif") {
    if (file.size > PHOTO_LIMIT) throw new InputNotice("That GIF is larger than 1 MB. Attach a smaller one.");
    const { width, height } = await sizeOf(file);
    return { blob: file, type: file.type, width, height };
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // Most browsers cannot open HEIC (an iPhone's own format) at all.
    throw new InputNotice("This browser can't open that photo. Save it as a JPEG and attach it again.");
  }
  const scale = Math.min(1, LONG_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new InputNotice("This browser can't prepare the photo. Try another browser.");
  // A transparent PNG becomes JPEG: give it a white page rather than black.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  for (const quality of QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= PHOTO_LIMIT) return { blob, type: "image/jpeg", width, height };
  }
  throw new InputNotice("That photo is still larger than 1 MB after shrinking it. Attach a smaller one.");
}

function sizeOf(file: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
      URL.revokeObjectURL(url);
    };
    image.onerror = () => {
      resolve({ width: 0, height: 0 });
      URL.revokeObjectURL(url);
    };
    image.src = url;
  });
}
