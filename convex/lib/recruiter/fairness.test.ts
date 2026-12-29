import { describe, expect, it } from "vitest";

import { protectedWording } from "./fairness";

describe("what an application may not ask", () => {
  it.each([
    "Are you pregnant?",
    "Do you plan a pregnancy this year?",
    "Are you divorced?",
    "Do you have a disability?",
    "Are you disabled?",
    "Are you handicapped?",
    "Have you been diagnosed with anything?",
    "Do you have any health conditions?",
    "What is your religion?",
    "Are you religious?",
    "What is your immigration status?",
    "Are you an immigrant?",
    "Have you ever been arrested?",
    "Any convictions?",
    "Do you have any felonies?",
    "Have you filed for bankruptcy?",
    "How old are you?",
    "Are you married?",
    "Are you single?",
    "Do you go to church?",
    "Have you cleaned a church, and are you religious?",
    "Do you have a medical condition?",
    "Are you a man or a woman?",
    "We want women for this job",
    "Do you need child care?",
  ])("refuses: %s", (question) => {
    expect(protectedWording(question)).not.toBeNull();
  });

  it.each(["Can you disable an alarm and set it again?", "Can you carry 40 pounds up a flight of stairs?", "Which days can you work?", "Do you have a car you can use for work?", "Have you cleaned offices before?", "Do you have your own supplies?", "Clean medical offices and dental suites", "Have you cleaned medical offices before?", "Experience in medical facilities", "Restock men's and women's restrooms", "Clean the men’s locker room", "Mop the ladies' restroom", "Clean gender-neutral bathrooms", "Clean churches and schools", "Clean a church twice a week", "Clean schools and churches", "Clean child care centers", "Clean single-family homes", "Empty medical waste bins"])("allows a question about the job: %s", (question) => {
    expect(protectedWording(question)).toBeNull();
  });

  it("reads a very long text quickly", () => {
    const started = Date.now();
    for (const piece of ["women ", "women, ", "medical ", "clean the ", "clean offices, "]) protectedWording(piece.repeat(4000));
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
