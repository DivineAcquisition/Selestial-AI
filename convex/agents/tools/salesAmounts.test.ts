/** Every way a message can name a price is caught, so an off-rule price waits for the Owner instead of going out. */
import { expect, it } from "vitest";
import { amountsIn } from "./sales";
it("amounts", () => {
  expect(amountsIn("It's $180 for the first visit")).toEqual([18000]);
  expect(amountsIn("we can do 99 dollars")).toEqual([9900]);
  expect(amountsIn("match 80 bucks")).toEqual([8000]);
  expect(amountsIn("USD 99 or 120 USD")).toEqual([9900, 12000]);
  expect(amountsIn("the total is 99.00 today")).toEqual([9900]);
  expect(amountsIn("$1,250.50")).toEqual([125050]);
  expect(amountsIn("see you at 10.30 am on Dec 14, 3 bedrooms")).toEqual([]);
  expect(amountsIn("Monday 9am or Wednesday 1pm")).toEqual([]);
  expect(amountsIn("$99.00")).toEqual([9900]);
});
