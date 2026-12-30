import { notFound } from "next/navigation";

import { canOpen, resourceBy } from "@/lib/resources/content";
import { SHARE_SIZE, shareImage } from "@/lib/resources/share-image";

export const alt = "A free tool for cleaning companies, from Selestial";
export const size = SHARE_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const resource = resourceBy((await params).slug);
  if (!resource || !canOpen(resource)) notFound();
  return shareImage(resource.agent, resource.title, { Calculator: "Free calculator", Checklists: "Four free checklists", Plan: "Free plan, with texts to copy", Questions: "Free questions and a scorecard", Schedule: "Free texts to copy", Agreement: "Fill in, copy, print" }[resource.kind]);
}
