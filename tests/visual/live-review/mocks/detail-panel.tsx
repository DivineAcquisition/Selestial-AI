/** Stands in for the full visit record, which stays the app's own and is not part of this review. */
import { say } from "../store";

export const useDetail = () => () => say("The app opens the full visit record here. It isn't part of this review.");
