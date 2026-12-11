import { describe, expect, it } from "vitest";

import { pickerViews } from "./google-picker";

/** Google's picker classes, recording what each view was asked for. */
function fakePicker() {
  class DocsView {
    calls: Record<string, unknown> = {};
    constructor(public id: string) {}
    private set(name: string, value: unknown) {
      this.calls[name] = value;
      return this;
    }
    setIncludeFolders = (v: boolean) => this.set("includeFolders", v);
    setSelectFolderEnabled = (v: boolean) => this.set("selectFolder", v);
    setMode = (v: string) => this.set("mode", v);
    setMimeTypes = (v: string) => this.set("mimeTypes", v);
    setParent = (v: string) => this.set("parent", v);
    setEnableDrives = (v: boolean) => this.set("drives", v);
    setOwnedByMe = (v: boolean) => this.set("ownedByMe", v);
    setLabel = (v: string) => this.set("label", v);
    setFileIds = (v: string) => this.set("fileIds", v);
  }
  return { DocsView, ViewId: { DOCS: "docs", FOLDERS: "folders", SPREADSHEETS: "sheets", RECENTLY_PICKED: "recent" }, DocsViewMode: { LIST: "list" } };
}

type View = { id: string; calls: Record<string, unknown> };

describe("Google Drive chooser", () => {
  it("lists folders in My Drive, shared drives and shared with me, each walkable and selectable", () => {
    const views = pickerViews(fakePicker(), { folders: true }) as View[];
    expect(views.map((v) => v.calls.label)).toEqual(["My Drive", "Shared drives", "Shared with me"]);
    for (const view of views) {
      // Not Google's flat FOLDERS view, which often shows nothing.
      expect(view.id).toBe("docs");
      expect(view.calls).toMatchObject({ includeFolders: true, selectFolder: true, mimeTypes: "application/vnd.google-apps.folder" });
    }
    expect(views[0].calls.parent).toBe("root");
    expect(views[1].calls.drives).toBe(true);
    expect(views[2].calls.ownedByMe).toBe(false);
  });

  it("lists every file type for knowledge, and opens straight on a pasted link", () => {
    const files = pickerViews(fakePicker(), { folders: false }) as View[];
    expect(files.map((v) => v.calls.label)).toEqual(["My Drive", "Shared drives", "Shared with me", "Recent"]);
    expect(files[0].calls.mimeTypes).toBeUndefined();
    const link = pickerViews(fakePicker(), { folders: true, fileIds: ["abc1234567890"] }) as View[];
    expect(link).toHaveLength(1);
    expect(link[0].calls.fileIds).toBe("abc1234567890");
  });

  it("lists only spreadsheets, in every place a company keeps them, when choosing a sheet to import", () => {
    const views = pickerViews(fakePicker(), { folders: false, spreadsheets: true }) as View[];
    expect(views.map((v) => v.calls.label)).toEqual(["My Drive", "Shared drives", "Shared with me"]);
    for (const view of views) {
      expect(view.id).toBe("sheets");
      expect(view.calls).toMatchObject({ selectFolder: false });
      expect(view.calls.mimeTypes).toBeUndefined();
    }
  });
});
