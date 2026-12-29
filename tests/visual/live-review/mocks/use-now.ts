/** The review's clock: 10:12 AM, then 10:24 AM once the update is simulated. It does not run. */
import { NOW, UPDATE_AT } from "../data";
import { useReview } from "../store";

export const useNow = () => (useReview().scenario.updated ? UPDATE_AT : NOW);
