// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

const KEY = "opengene.app";

/** The settings store as a freshly started app would load it. */
async function start() {
  vi.resetModules();
  return (await import("./appSettings")).useAppSettings;
}

beforeEach(() => localStorage.clear());

it("starts with the plasmid layout rules off", async () => {
  expect((await start()).getState()).toMatchObject({ startAtOri: false, orientToOri: false });
});

it("drops layout rules saved while they were on by default, and keeps the rest", async () => {
  localStorage.setItem(KEY, JSON.stringify({ startAtOri: true, orientToOri: true, appearance: "dark" }));
  expect((await start()).getState()).toMatchObject({ startAtOri: false, orientToOri: false, appearance: "dark" });
});

it("keeps a layout rule the user turns on", async () => {
  (await start()).getState().setAppSettings({ startAtOri: true });
  expect((await start()).getState()).toMatchObject({ startAtOri: true, orientToOri: false });
});
