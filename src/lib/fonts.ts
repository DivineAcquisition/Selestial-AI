import localFont from "next/font/local";
import { Geist_Mono } from "next/font/google";

/**
 * Inter across every face: landing, auth, and the operator app.
 * The shipped variable files carry only the weight axis (wght 100–900): they are Inter's text cut, with
 * no optical-size axis. An earlier `'opsz' 32` declaration here never changed a glyph (checked December 14
 * by rendering both settings and comparing pixels), so it is gone. Large headings get their presence from
 * size, weight and tracking (globals.css), not from a Display cut.
 * Geist Mono stays on code, kbd, and pre.
 */
export const interDisplay = localFont({
  src: [
    {
      path: "../fonts/InterVariable.woff2",
      weight: "100 900",
      style: "normal",
    },
    {
      path: "../fonts/InterVariable-Italic.woff2",
      weight: "100 900",
      style: "italic",
    },
  ],
  variable: "--font-sans",
  display: "swap",
});

export const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});
