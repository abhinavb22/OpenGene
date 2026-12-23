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

    expect(field("Segment 1 start").value).toBe("1817");
    expect(field("Segment 1 end").value).toBe("2077");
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
    expect(field("Segment 1 start").value).toBe("");
    expect(add.disabled).toBe(true);

    await user.type(field("Name"), "Across origin");
    await user.type(field("Segment 1 start"), "6400");
    await user.type(field("Segment 1 end"), "50");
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
    await user.type(field("Segment 1 start"), "10");
    await user.type(field("Segment 1 end"), "9999");
    expect(screen.getByText(/only 6,463 bp long/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add Feature" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("edits an existing feature and can switch its translation on", async () => {
    const user = userEvent.setup();
    const index = record.features.findIndex((f) => f.label === "URA3");
    useApp.getState().openFeatureDialog({ mode: "edit", index });
    render(<FeatureDialog />);

    expect(field("Name").value).toBe("URA3");
    // Opening may move the origin, so read the range from the open document.
    const [span] = useApp.getState().doc!.record.features[index].location.spans;
    expect(field("Segment 1 start").value).toBe(String(span.start + 1));
    expect(field("Segment 1 end").value).toBe(String(span.end));
    expect(screen.getByRole("radio", { name: "← Reverse" }).getAttribute("aria-checked")).toBe("true");
    const translate = screen.getByLabelText("Show translation") as HTMLInputElement;
    expect(translate.checked).toBe(false);
    await user.click(translate);
    await user.click(screen.getByRole("button", { name: "Save" }));

    const edited = useApp.getState().doc!.record.features[index];
    expect(edited.showTranslation).toBe(true);
    expect(edited.qualifiers.find((q) => q.key === "description")).toBeTruthy(); // other qualifiers kept
  });

  it("adds a feature in several segments, joined around the gap", async () => {
    const user = userEvent.setup();
    useApp.getState().openFeatureDialog({ mode: "add" });
    render(<FeatureDialog />);

    await user.type(field("Name"), "exons");
    await user.type(field("Segment 1 start"), "100");
    await user.type(field("Segment 1 end"), "200");
    await user.click(screen.getByRole("button", { name: "+ Add Segment" }));
    await user.type(field("Segment 2 start"), "150");
    await user.type(field("Segment 2 end"), "400");
    expect(screen.getByText(/must not overlap/)).toBeTruthy();
    await user.clear(field("Segment 2 start"));
    await user.type(field("Segment 2 start"), "301");
    expect(screen.getByText("201 bp")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add Feature" }));

    const features = useApp.getState().doc!.record.features;
    const added = features[features.length - 1];
    expect(added.label).toBe("exons");
    expect(added.location.spans.map((s) => [s.start, s.end])).toEqual([[99, 200], [300, 400]]);
  });

  it("merges segments into one range", async () => {
    const user = userEvent.setup();
    useApp.getState().openFeatureDialog({ mode: "add" });
    render(<FeatureDialog />);
    await user.type(field("Segment 1 start"), "10");
    await user.type(field("Segment 1 end"), "20");
    await user.click(screen.getByRole("button", { name: "+ Add Segment" }));
    await user.type(field("Segment 2 start"), "40");
    await user.type(field("Segment 2 end"), "50");
    await user.click(screen.getByRole("button", { name: "Merge Segments" }));
    expect(field("Segment 1 start").value).toBe("10");
    expect(field("Segment 1 end").value).toBe("50");
    expect(screen.queryByLabelText("Segment 2 start")).toBeNull();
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
  const showBox = () => screen.getByLabelText("Show all open reading frames") as HTMLInputElement;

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

  it("ticking a frame shows just that frame, from hidden or from all", async () => {
    const user = userEvent.setup();
    render(<OrfOptions onClose={() => {}} />);
    const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
    await user.click(box("+1"));
    expect(useApp.getState()).toMatchObject({ showOrfs: true, orfFrames: [1] });
    await user.click(showBox());
    expect(useApp.getState().orfFrames).toEqual([1, 2, 3, -1, -2, -3]);
    expect(box("+1").checked).toBe(false);
    await user.click(box("−2"));
    expect(useApp.getState().orfFrames).toEqual([-2]);
    expect(showBox().checked).toBe(false);
    expect(box("−2").checked).toBe(true);
    // More frames can be added, singly or by strand.
    await user.click(box("Forward frames"));
    expect(useApp.getState().orfFrames).toEqual([1, 2, 3, -2]);
  });

  it("unticking the last frame, or all, hides ORFs", async () => {
    const user = userEvent.setup();
    render(<OrfOptions onClose={() => {}} />);
    await user.click(screen.getByLabelText("+1"));
    await user.click(screen.getByLabelText("+1"));
    expect(useApp.getState()).toMatchObject({ showOrfs: false, orfFrames: [] });
    await user.click(showBox());
    await user.click(showBox());
    expect(useApp.getState().showOrfs).toBe(false);
  });

  it("annotated CDS only and ORFs replace each other", async () => {
    const user = userEvent.setup();
    useApp.setState({ showTranslations: false });
    render(<OrfOptions onClose={() => {}} />);
    const cds = screen.getByLabelText("Show annotated CDS only") as HTMLInputElement;
    await user.click(showBox());
    await user.click(cds);
    expect(useApp.getState()).toMatchObject({ showTranslations: true, showOrfs: false });
    expect(showBox().checked).toBe(false);
    await user.click(screen.getByLabelText("+1"));
    expect(useApp.getState()).toMatchObject({ showTranslations: false, showOrfs: true, orfFrames: [1] });
    await user.click(cds);
    useApp.getState().toggleOrfs(); // the tool button hides whichever is showing
    expect(useApp.getState()).toMatchObject({ showTranslations: false, showOrfs: false });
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
