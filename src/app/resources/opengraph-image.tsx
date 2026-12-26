import { RESOURCES_HUB } from "@/lib/resources/content";
import { SHARE_SIZE, shareImage } from "@/lib/resources/share-image";

export const alt = `${RESOURCES_HUB.title}, from Selestial`;
export const size = SHARE_SIZE;
export const contentType = "image/png";

export default function Image() {
  return shareImage("sales", RESOURCES_HUB.title, "No sign-up, no email");
}
