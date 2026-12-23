/**
 * The welcome videos, in ONE place. Each page's video is one entry below.
 *
 * To add a video:
 *   - Wistia (the existing media host): set { kind: "wistia", mediaId: "<id from the embed code>", title }.
 *     Captions are added in Wistia (Media › Captions) and appear in its player's CC menu.
 *   - A file: put the files in /public/videos/ and set { kind: "file", src: "/videos/<name>.mp4",
 *     poster: "/videos/<name>.jpg", captions: [{ src: "/videos/<name>.en.vtt", srclang: "en", label: "English" }] }.
 * Either way, add `transcript` (plain paragraphs) to show a transcript under the player.
 *
 * `{ kind: "none" }` shows an honest written introduction instead: no fake play button, no stock footage.
 */
export type VideoSource =
  | { kind: "none" }
  | {
      kind: "wistia";
      mediaId: string;
      title: string;
      transcript?: readonly string[];
      /** A 9:16 video (a phone testimonial). Default 16:9. */
      portrait?: boolean;
      /** Our own thumbnail, in place of the one saved in Wistia: a file in /public. */
      poster?: string;
      /** False hides Wistia's chapters, which it writes by itself from what it hears. */
      chapters?: false;
    }
  | { kind: "file"; src: string; poster?: string; title: string; captions?: readonly { src: string; srclang: string; label: string }[]; transcript?: readonly string[] };

/** /demo/confirmed: the pre-call welcome video (Wistia media liyugmddy3, from the embed code supplied on December 1, 2026). */
export const DEMO_WELCOME_VIDEO: VideoSource = { kind: "wistia", mediaId: "liyugmddy3", title: "Before your call: an introduction to Selestial" };

/**
 * /recruiter, under the headline: the 90-second Recruiter film (Wistia media 4jpybq7bn6, from the embed code supplied on
 * December 23, 2026; its source is videos/recruiter, its thumbnail videos/recruiter/thumbnail.mjs).
 */
export const RECRUITER_FILM: VideoSource = { kind: "wistia", mediaId: "4jpybq7bn6", title: "Selestial Recruiter: hire without the chasing", poster: "/videos/selestial-recruiter-film.webp", chapters: false };

/**
 * /recruiter, further down: Malik's 2:46 video about Recruiter (Wistia media 2er6m6dxoj, from the embed code supplied on
 * November 28, 2026), under the headline until the film replaced it there. It names an earlier price ($39) and a call,
 * so the words beside it send visitors to the page for both.
 */
export const RECRUITER_WALKTHROUGH: VideoSource = { kind: "wistia", mediaId: "2er6m6dxoj", title: "Malik explains Selestial Recruiter" };

/**
 * /ai-team, under the headline: the two-minute product film (Wistia media aiq17lltt1, from the embed code supplied on
 * December 22, 2026; its source is videos/vsl, its thumbnail videos/vsl/thumbnail.mjs). Never set this to the pre-call
 * video (liyugmddy3): that one is for people who have already booked.
 */
export const AI_TEAM_VSL: VideoSource = { kind: "wistia", mediaId: "aiq17lltt1", title: "Selestial: your office, on one screen", poster: "/videos/selestial-product-film.webp", chapters: false };

/**
 * /ai-team, further down: Malik's 5:26 sales video with the app walkthroughs cut in (Wistia media 5lrpfxz8cn, from the
 * embed code supplied on December 7, 2026). It was the video under the headline until the film replaced it there.
 */
export const AI_TEAM_WALKTHROUGH: VideoSource = { kind: "wistia", mediaId: "5lrpfxz8cn", title: "Automate your cleaning business with an AI team" };
