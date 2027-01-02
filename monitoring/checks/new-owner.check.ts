import { BrowserCheck, Frequency, RetryStrategyBuilder } from "checkly/constructs";

import { alertChannels } from "./alerts";

/** Once an hour is about 744 runs a month, which leaves room under the free plan's 1,000 for the second tries. */
new BrowserCheck("new-owner", {
  name: "A new owner can sign up",
  code: { entrypoint: "./new-owner.spec.ts" },
  frequency: Frequency.EVERY_1H,
  retryStrategy: RetryStrategyBuilder.singleRetry({ baseBackoffSeconds: 60, sameRegion: false }),
  alertChannels,
});
