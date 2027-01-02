/**
 * Answers sign-up's questions and stops at "Create account", ready to press. Nothing has been sent by then: the account is
 * made by that button alone. Checkly does this on production, and CI's first day goes on and presses it
 * (tests/trial-owner/day.ts), so a change to these pages fails the pull request and not the monitor.
 *
 * @param {any} page A Playwright page on /signup. Either package's: the site and Checkly each bring their own.
 * @param {{ email: string, password: string, name: string, birth: string }} owner
 */
export async function answerSignUp(page, owner) {
  await page.getByLabel("Work email").fill(owner.email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Password", { exact: true }).fill(owner.password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel("Full name").fill(owner.name);
  await page.getByLabel("Date of birth").fill(owner.birth);
  await page.getByRole("checkbox", { name: /I agree to Selestial/ }).check();
  return page.getByRole("button", { name: "Create account" });
}
