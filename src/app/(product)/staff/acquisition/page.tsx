import { permanentRedirect } from "next/navigation";

/** The Acquisition page became Growth. Old links and bookmarks land on the Growth overview. */
export default function Page() {
  permanentRedirect("/staff/growth");
}
