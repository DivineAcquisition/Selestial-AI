import { permanentRedirect } from "next/navigation";

/** Acquisition settings moved under Growth settings › Bookings. */
export default function Page() {
  permanentRedirect("/staff/growth/settings/booking");
}
