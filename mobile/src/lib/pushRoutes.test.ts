import { resolvePush } from "./pushRoutes";

const contexts = [
  { kind: "office" as const, companyId: "company0000000001" },
  { kind: "cleaner" as const, companyId: "company0000000002" },
];

describe("notification routing", () => {
  it("opens the visit for a cleaner notice in a company this sign-in has", () => {
    expect(resolvePush({ companyId: "company0000000002", target: { kind: "visit", assignmentId: "assign000000001" } }, contexts)).toEqual({ context: contexts[1], href: "/cleaner/visit/assign000000001" });
    expect(resolvePush({ companyId: "company0000000002", target: { kind: "offer", assignmentId: "assign000000001" } }, contexts)?.href).toBe("/cleaner/schedule");
  });

  it("opens office records only in the office context", () => {
    expect(resolvePush({ companyId: "company0000000001", target: { kind: "approval", approvalId: "approval0000001" } }, contexts)?.href).toBe("/office/approval/approval0000001");
    // A job notice for a company where this person is only a cleaner opens nothing.
    expect(resolvePush({ companyId: "company0000000002", target: { kind: "job", jobId: "job00000000001" } }, contexts)).toBeNull();
  });

  it("ignores notices for other companies and anything malformed", () => {
    expect(resolvePush({ companyId: "someoneelse00001", target: { kind: "schedule" } }, contexts)).toBeNull();
    expect(resolvePush({ companyId: "company0000000002", target: { kind: "visit", assignmentId: "../../etc" } }, contexts)).toBeNull();
    expect(resolvePush({ companyId: "company0000000002", target: { kind: "run_tool", tool: "pay" } }, contexts)).toBeNull();
    expect(resolvePush(null, contexts)).toBeNull();
  });
});
