/**
 * Violet glass: the look the owner chose for what a person decides, sells or is paid (December 29, 2026). One light sheet
 * for every kind of card, told apart by its words and its picture, never by an orange or a green. Red is kept for what is
 * late or failed. (docs/design-system/10-violet-glass-cards.md)
 */
export const GLASS =
  "border border-white/80 bg-[radial-gradient(75%_90%_at_100%_0%,rgb(140_104_250/.24),transparent_70%),linear-gradient(155deg,rgb(255_255_255/.94),rgb(238_232_255/.8))] shadow-[inset_0_1px_0_#fff,0_0_0_1px_rgb(104_56_239/.13),0_22px_34px_-26px_rgb(74_32_200/.5)] backdrop-blur-xl dark:border-white/10 dark:bg-[radial-gradient(75%_90%_at_100%_0%,rgb(140_104_250/.3),transparent_70%),linear-gradient(155deg,rgb(34_29_52/.96),rgb(26_21_44/.94))] dark:shadow-[inset_0_1px_0_rgb(255_255_255/.14)]";

/** A price, a time or a day on glass: what the card is about. */
export const FIGURE = "text-[#4a20c8] dark:text-brand-200";

/** A smaller sheet lying on the glass. */
export const PLATE = "rounded-2xl bg-white/75 ring-1 ring-brand-500/12 dark:bg-white/8 dark:ring-white/10";

/** Someone's initials, in the violet family with their own dark ink. */
export const FACES = [
  "bg-[linear-gradient(145deg,#d8d0ff,#a694fb)] text-[#3a2391]",
  "bg-[linear-gradient(145deg,#d8deff,#9aa9fa)] text-[#213288]",
  "bg-[linear-gradient(145deg,#eed9ff,#cb9bf6)] text-[#5a1d8a]",
  "bg-[linear-gradient(145deg,#ece6ff,#c6b8ff)] text-[#44309c]",
  "bg-[linear-gradient(145deg,#d9caf7,#9c7fdf)] text-[#2c1466]",
] as const;

/** A business's, dark enough for white letters. */
export const SQUARES = [
  "bg-[linear-gradient(145deg,#8f6cf9,#5a2bdc)]",
  "bg-[linear-gradient(145deg,#6f7ef0,#3f49c4)]",
  "bg-[linear-gradient(145deg,#a868e0,#7a30b8)]",
  "bg-[linear-gradient(145deg,#7d5cf0,#3d1aa8)]",
  "bg-[linear-gradient(145deg,#8a72ea,#5438b8)]",
] as const;
