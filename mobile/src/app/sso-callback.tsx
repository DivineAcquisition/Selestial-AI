import { Splash } from "../components/Splash";

/** The browser sign-in returns here; the sign-in screen finishes it and the shell moves on. */
export default function SsoCallback() {
  return <Splash words="Finishing sign-in…" />;
}
