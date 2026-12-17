// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import sample from "../../../dev-fixtures/sample_1.json";
import { FeatureDialog } from "../FeatureDialog";
import { OrfOptions } from "../SideTools";
import { ALL_FRAMES } from "../../store";
import { doc as useApp, openTestDoc, renderInDoc as render } from "./testDoc";
import type { SeqRecord } from "../../types";

const record = sample as unknown as SeqRecord;

beforeEach(() => {
  openTestDoc(structuredClone(record));
  useApp.setState({ orfFrames: [...ALL_FRAMES], orfMinLength: 75, showOrfs: false });
});
afterEach(cleanup);

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

describe("Add Feature dialog", () => {
  it("starts from the selection and adds a CDS with its translation shown", async () => {
    const user = userEvent.setup();
    useApp.getState().select({ start: 1816, end: 2077 });
    useApp.getState().openFeatureDialog({ mode: "add" });
    render(<FeatureDialog />);

    expect(field("Start").value).toBe("1817");
    expect(field("End").value).toBe("2077");
    expect(screen.getByText("261 bp")).toBeTruthy();
    expect(screen.queryByLabelText("Show translation")).toBeNull(); // not a CDS yet

    await user.type(field("Name"), "My gene");
    await user.selectOptions(screen.getByLabelText("Type"), "CDS");
    expect((screen.getByLabelText("Show translation") as HTMLInputElement).checked).toBe(true);
    await user.click(screen.getByRole("button", { name: "Add Feature" }));

    const { doc, selectedFeature, featureDialog } = useApp.getState();
    const added = doc!.record.features[doc!.record.features.length - 1];
    expect(added).toMatchObject({ label: "My gene", kind: "CDS", showTranslation: true, strand: "forward" });
    expect(added.location.raw).toBe("1817..2077");
    expect(selectedFeature).toBe(doc!.record.features.length - 1);
    expect(featureDialog).toBeNull();
  });

  it("takes a typed range, including one across the origin, in reverse", async () => {
    const user = userEvent.setup();
    useApp.getState().openFeatureDialog({ mode: "add" });
    render(<FeatureDialog />);

    const add = screen.getByRole("button", { name: "Add Feature" }) as HTMLButtonElement;
    expect(field("Start").value).toBe("");
    expect(add.disabled).toBe(true);

    await user.type(field("Name"), "Across origin");
    await user.type(field("Start"), "6400");
    await user.type(field("End"), "50");
    await user.click(screen.getByRole("radio", { name: "← Reverse" }));
    expect(screen.getByText("114 bp")).toBeTruthy();
    await user.click(add);

    const features = useApp.getState().doc!.record.features;
    expect(features[features.length - 1].location.raw).toBe("complement(join(6400..6463,1..50))");
  });

  it("refuses a range past the end of the sequence", async () => {
    const user = userEvent.setup();
    useApp.getState().openFeatureDialog({ mode: "add" });
    render(<FeatureDialog />);
    await user.type(field("Name"), "x");
    await user.type(field("Start"), "10");
    await user.type(field("End"), "9999");
    expect(screen.getByText(/only 6,463 bp long/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add Feature" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("edits an existing feature and can switch its translation on", async () => {
    const user = userEvent.setup();
    const index = record.features.findIndex((f) => f.label === "URA3");
    useApp.getState().openFeatureDialog({ mode: "edit", index });
    render(<FeatureDialog />);

    expect(field("Name").value).toBe("URA3");
    expect(field("Start").value).toBe("3507");
    expect(field("End").value).toBe("4310");
    expect(screen.getByRole("radio", { name: "← Reverse" }).getAttribute("aria-checked")).toBe("true");
    const translate = screen.getByLabelText("Show translation") as HTMLInputElement;
    expect(translate.checked).toBe(false);
    await user.click(translate);
    await user.click(screen.getByRole("button", { name: "Save" }));

    const edited = useApp.getState().doc!.record.features[index];
    expect(edited.showTranslation).toBe(true);
    expect(edited.qualifiers.find((q) => q.key === "description")).toBeTruthy(); // other qualifiers kept
  });

  it("Escape closes without changing anything", async () => {
    const user = userEvent.setup();
    useApp.getState().openFeatureDialog({ mode: "add" });
    render(<FeatureDialog />);
    await user.keyboard("{Escape}");
    expect(useApp.getState().featureDialog).toBeNull();
    expect(useApp.getState().doc!.record.features).toHaveLength(record.features.length);
  });
});

describe("ORF options dropdown", () => {
  const showBox = () => screen.getByLabelText("Show open reading frames") as HTMLInputElement;

  it("shows every frame on both strands when switched on, even after narrowing", async () => {
    const user = userEvent.setup();
    useApp.setState({ orfFrames: [1], showOrfs: false });
    render(<OrfOptions onClose={() => {}} />);
    await user.click(showBox());
    expect(useApp.getState().showOrfs).toBe(true);
    expect(useApp.getState().orfFrames).toEqual([1, 2, 3, -1, -2, -3]);
  });

  it("changing the length does not switch ORFs on or off (the reported problem)", async () => {
    const user = userEvent.setup();
    render(<OrfOptions onClose={() => {}} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    await user.clear(input);
    await user.type(input, "100");
    expect(useApp.getState().showOrfs).toBe(false);
    await user.click(showBox());
    expect(useApp.getState()).toMatchObject({ showOrfs: true, orfMinLength: 100 });
  });

  it("frame boxes are greyed out until ORFs are shown, then narrow them down", async () => {
    const user = userEvent.setup();
    render(<OrfOptions onClose={() => {}} />);
    // Disabled through its greyed-out group, as the browser sees it.
    expect(screen.getByLabelText("+1").matches(":disabled")).toBe(true);
    await user.click(screen.getByLabelText("+1"));
    expect(useApp.getState()).toMatchObject({ showOrfs: false, orfFrames: [1, 2, 3, -1, -2, -3] });
    await user.click(showBox());
    expect(screen.getByLabelText("+1").matches(":disabled")).toBe(false);
    await user.click(screen.getByLabelText("Reverse frames"));
    expect(useApp.getState().orfFrames).toEqual([1, 2, 3]);
    await user.click(screen.getByLabelText("+2"));
    expect(useApp.getState().orfFrames).toEqual([1, 3]);
    await user.click(screen.getByLabelText("−1"));
    expect(useApp.getState().orfFrames).toEqual([1, 3, -1]);
  });

  it("unticking every frame hides ORFs", async () => {
    const user = userEvent.setup();
    render(<OrfOptions onClose={() => {}} />);
    await user.click(showBox());
    await user.click(screen.getByLabelText("Forward frames"));
    await user.click(screen.getByLabelText("Reverse frames"));
    expect(useApp.getState()).toMatchObject({ showOrfs: false, orfFrames: [] });
  });

  it("uses an edited length cut-off and ignores invalid numbers", async () => {
    const user = userEvent.setup();
    render(<OrfOptions onClose={() => {}} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(input.value).toBe("75");
    await user.clear(input);
    await user.type(input, "100");
    expect(useApp.getState().orfMinLength).toBe(100);
    await user.clear(input);
    await user.type(input, "0");
    expect(useApp.getState().orfMinLength).toBe(100);
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });
});
