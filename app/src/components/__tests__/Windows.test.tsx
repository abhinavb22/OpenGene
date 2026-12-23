// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import sample from "../../../dev-fixtures/sample_1.json";
import type { OpenedFile, SeqRecord } from "../../types";

// Stand-in for the Rust side: records the commands the interface sends.
const calls: { cmd: string; args: Record<string, unknown> }[] = [];
let workspaces: { label: string; title: string }[] = [];
const fileFor = (path: string): OpenedFile => ({
  path,
  fileName: path.split("/").pop()!,
  record: { ...(sample as unknown as SeqRecord), name: path.split("/").pop()!.replace(/\..*/, "") },
  recordCount: 1,
});
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
    calls.push({ cmd, args });
    if (cmd === "open_sequence_file") return fileFor(args.path as string);
    if (cmd === "list_workspaces") return workspaces;
    return null;
  },
}));

const api = await import("../../api");
const { useWorkspace } = await import("../../store");
const { AddToWorkspace } = await import("../AddToWorkspace");

beforeEach(() => {
  calls.length = 0;
  useWorkspace.setState({ docs: [], panes: [null, null, null, null], paneCount: 1, activePane: 0, notice: null });
});
afterEach(cleanup);

describe("opening files directly", () => {
  it("every file opens as a tab of this window", async () => {
    expect(api.windowKind).toBe("sequence");
    await api.openFiles(["/d/a.gbk", "/d/b.gbk", "/d/c.gbk"]);
    expect(useWorkspace.getState().docs.map((d) => d.store.getState().doc.path)).toEqual(["/d/a.gbk", "/d/b.gbk", "/d/c.gbk"]);
    expect(calls.filter((c) => c.cmd === "new_window")).toHaveLength(0);
  });

  it("a window that already shows a sequence adds the next as a tab", async () => {
    useWorkspace.getState().addDocument(fileFor("/d/a.gbk"));
    await api.openFiles(["/d/b.gbk"]);
    expect(useWorkspace.getState().docs).toHaveLength(2);
    expect(calls.filter((c) => c.cmd === "new_window")).toHaveLength(0);
  });
});

describe("a project space file on a sequence window", () => {
  it("opens in a window of its own, not as a tab or a sequence", async () => {
    await api.openFiles(["/d/W.ogp"]);
    const made = calls.filter((c) => c.cmd === "new_window");
    expect(made).toHaveLength(1);
    expect(made[0].args).toMatchObject({ kind: "workspace", workspace: "/d/W.ogp", asTab: false });
    expect(useWorkspace.getState().docs).toHaveLength(0);
  });
});

describe("Add to Project Space", () => {
  // The desktop bridge only runs inside the app; here we check what it is asked to do.
  const spies = () => ({
    send: vi.spyOn(api, "sendToWorkspace").mockResolvedValue(),
    create: vi.spyOn(api, "newWorkspaceWith").mockResolvedValue(),
    list: vi.spyOn(api, "listWorkspaces").mockImplementation(async () => workspaces),
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkspace.getState().addDocument(fileFor("/d/pUC.gbk"));
  });

  const click = async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add to Project Space" }));
    });
  };

  const choose = async (name: string) => {
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name }));
    });
  };

  it("names a new project space while others are open, rather than only when there are none", async () => {
    workspaces = [{ label: "workspace-1", title: "New Project Space 1 — 1 sequence" }];
    const { send, create } = spies();
    render(<AddToWorkspace />);
    await click();
    // The one that is open is offered, and so is a box for a name of its own.
    const box = screen.getByLabelText("Name for a new project space") as HTMLInputElement;
    expect(box.placeholder).toBe("New Project Space 2");
    fireEvent.change(box, { target: { value: "pRS416 build" } });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ path: "/d/pUC.gbk" }), "pRS416 build");
    expect(send).not.toHaveBeenCalled();
    expect(useWorkspace.getState().notice?.text).toBe("Added pUC to pRS416 build");
  });

  it("with no project space open, it offers a box to name the first one", async () => {
    workspaces = [];
    const { send, create } = spies();
    render(<AddToWorkspace />);
    await click();
    expect(create).not.toHaveBeenCalled();
    // Nothing is said about there being no project space: the box says it.
    const box = screen.getByLabelText("Name for a new project space") as HTMLInputElement;
    expect(box.placeholder).toBe("New Project Space 1");
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["+ New Project Space"]);
    fireEvent.change(box, { target: { value: "  Coa4 cloning  " } });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ path: "/d/pUC.gbk" }), "Coa4 cloning");
    expect(send).not.toHaveBeenCalled();
    expect(useWorkspace.getState().notice?.text).toBe("Added pUC to Coa4 cloning");
  });

  it("names it for the user when nothing is typed, counting past the ones already open", async () => {
    workspaces = [];
    const { create } = spies();
    render(<AddToWorkspace />);
    await click();
    await choose("+ New Project Space");
    expect(create).toHaveBeenCalledWith(expect.anything(), "New Project Space 1");
    expect(useWorkspace.getState().notice?.text).toBe("Added pUC to New Project Space 1");

    // One of that name is open now, so the next is 2.
    workspaces = [{ label: "workspace-1", title: "New Project Space 1 — 1 sequence" }];
    await click();
    await choose("+ New Project Space");
    expect(create).toHaveBeenLastCalledWith(expect.anything(), "New Project Space 2");
  });

  it("with one project space open, it still asks: that one or a new one", async () => {
    workspaces = [{ label: "workspace-1", title: "Project Space 1 — 2 sequences" }];
    const { send, create } = spies();
    render(<AddToWorkspace />);
    await click();
    expect(send).not.toHaveBeenCalled();
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent)).toEqual([
      "Project Space 1 — 2 sequences",
      "+ New Project Space",
    ]);
    await choose("Project Space 1 — 2 sequences");
    expect(send).toHaveBeenCalledWith("workspace-1", expect.objectContaining({ path: "/d/pUC.gbk" }));
    expect(create).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(useWorkspace.getState().notice?.text).toBe("Added pUC to Project Space 1");
  });

  it("lists every open project space; clicking the button again closes the menu", async () => {
    workspaces = [
      { label: "workspace-1", title: "Project Space 1 — 2 sequences" },
      { label: "workspace-3", title: "Project Space 3 — 1 sequence" },
    ];
    const { send, create } = spies();
    render(<AddToWorkspace />);
    await click();
    const items = screen.getAllByRole("menuitem").map((b) => b.textContent);
    expect(items).toEqual(["Project Space 1 — 2 sequences", "Project Space 3 — 1 sequence", "+ New Project Space"]);
    await click();
    expect(screen.queryByRole("menu")).toBeNull();
    await click();
    await choose("Project Space 3 — 1 sequence");
    expect(send).toHaveBeenCalledWith("workspace-3", expect.objectContaining({ path: "/d/pUC.gbk" }));
    expect(create).not.toHaveBeenCalled();
  });

  it("sends the sequence as it is now, edits included", async () => {
    workspaces = [{ label: "workspace-1", title: "Project Space 1" }];
    const { send } = spies();
    const store = useWorkspace.getState().docs[0].store;
    const feature = { ...store.getState().doc.record.features[1], label: "Mine" };
    store.getState().addFeature(feature);
    render(<AddToWorkspace />);
    await click();
    await choose("Project Space 1");
    const sent = send.mock.calls[0][1] as OpenedFile;
    expect(sent.record.features[sent.record.features.length - 1].label).toBe("Mine");
  });
});
