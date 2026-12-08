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
  | { kind: "wistia"; mediaId: string; title: string; transcript?: readonly string[]; /** A 9:16 video (a phone testimonial). Default 16:9. */ portrait?: boolean }
  | { kind: "file"; src: string; poster?: string; title: string; captions?: readonly { src: string; srclang: string; label: string }[]; transcript?: readonly string[] };

/** /demo/confirmed: the pre-call welcome video (Wistia media liyugmddy3, from the embed code supplied on December 1, 2026). */
export const DEMO_WELCOME_VIDEO: VideoSource = { kind: "wistia", mediaId: "liyugmddy3", title: "Before your call: an introduction to Selestial" };

/** /recruiter: the Recruiter video (Wistia media 2er6m6dxoj, from the embed code supplied on November 28, 2026). */
export const RECRUITER_VIDEO: VideoSource = { kind: "wistia", mediaId: "2er6m6dxoj", title: "Selestial Recruiter in two minutes" };

/**
 * /ai-team: the campaign's sales video (Wistia media 5lrpfxz8cn, from the embed code supplied on December 7, 2026),
 * Malik's VSL with the app walkthroughs cut in. Never set this to the pre-call video (liyugmddy3): that one is for
 * people who have already booked.
 */
export const AI_TEAM_VSL: VideoSource = { kind: "wistia", mediaId: "5lrpfxz8cn", title: "Automate your cleaning business with an AI team" };
