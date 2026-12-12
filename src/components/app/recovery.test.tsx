import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
import { ConvexError } from "convex/values";

import GlobalError from "@/app/global-error";
import WorkspaceError from "@/app/(product)/app/error";
import PageError from "@/app/error";
import { InputNotice, messageOf } from "@/lib/app/request-error";
import { userError } from "../../../convex/lib/errors";
import { useRun } from "./form";

describe("recovery", () => {
  it("keeps authored validation and suppresses untrusted failures", () => {
    expect(messageOf(userError("Choose a service."))).toBe("Choose a service.");
    expect(messageOf(new InputNotice("Choose a file."))).toBe("Choose a file.");
    expect(messageOf(new Error("Failed to fetch"))).toContain("before trying again");
    expect(messageOf(new Error("internal detail"))).not.toContain("internal detail");
    expect(messageOf({ data: { code: "invalid", message: "internal detail" } })).not.toContain("internal detail");
    // A lookup's bare refusal reads the same either way; words written about the person's own role or link are kept.
    expect(messageOf(userError("Not found.", "not_found"))).toBe(messageOf(userError("Not allowed.", "not_allowed")));
    expect(messageOf(userError("Not found.", "not_found"))).toContain("unavailable");
    expect(messageOf(userError("This job was cancelled.", "not_allowed"))).toBe("This job was cancelled.");
    expect(messageOf(userError("Your role cannot approve templates.", "not_allowed"))).toBe("Your role cannot approve templates.");
  });

  it.each(["Authorization: Bearer private", "https://site.test/?token=private", "[CONVEX M] private", "sk_live_private", "TypeError: private", "secret=private"])("keeps diagnostics out of both contracts (%s)", (message) => {
    expect(userError(message).data.message).not.toContain("private");
    expect(messageOf(new ConvexError({ code: "invalid", message }))).not.toContain("private");
  });

  it("renders fallbacks without the failed providers or exception details", () => {
    const retry = vi.fn();
    for (const Component of [PageError, WorkspaceError, GlobalError]) {
      const html = renderToStaticMarkup(<Component retry={retry} error={new Error("internal detail")} />);
      expect(html).toContain("Try loading again");
      expect(html).toContain('role="alert"');
      expect(html).not.toContain("internal detail");
    }
    expect(retry).not.toHaveBeenCalled();
  });

  it("tells a removed record or a stale link apart from a failed load", () => {
    const retry = vi.fn();
    for (const error of [userError("Not found.", "not_found"), userError("Not allowed.", "not_allowed"), new Error('ArgumentValidationError: Value does not match validator.\nValue: "private"')]) {
      const html = renderToStaticMarkup(<WorkspaceError retry={retry} error={error} />);
      expect(html).toContain("This isn’t available");
      expect(html).toContain('href="/app"');
      expect(html).not.toContain("private");
      expect(html).not.toContain("Check your connection");
    }
    expect(renderToStaticMarkup(<PageError retry={retry} error={userError("Not found.", "not_found")} />)).toContain('href="/"');
    expect(renderToStaticMarkup(<WorkspaceError retry={retry} error={userError("Choose a service.")} />)).toContain("Try loading again");
  });

  it("prevents a second submit before render and releases the lock on rejection", async () => {
    let form!: ReturnType<typeof useRun>;
    function Probe() {
      form = useRun();
      return null;
    }
    renderToStaticMarkup(<Probe />);
    const work = vi.fn().mockRejectedValueOnce(new Error("failed")).mockResolvedValueOnce(42);
    await Promise.all([form.run(work), form.run(work)]);
    expect(work).toHaveBeenCalledTimes(1);
    expect(await form.run(work)).toBe(42);
  });
});
