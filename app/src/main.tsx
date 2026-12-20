import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { FeaturesWindow } from "./components/FeaturesWindow";
import { PrimersWindow } from "./components/PrimersWindow";
import { SettingsWindow } from "./components/SettingsWindow";
import { AlignmentWindow } from "./components/AlignmentWindow";
import "./styles.css";

// Every OpenGene window loads this same page; the window's label decides
// what it shows. In a plain browser, `#features`, `#primers` and `#settings`
// stand in for the label.
const kind =
  "__TAURI_INTERNALS__" in window ? getCurrentWindow().label : location.hash.replace("#", "");

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {kind === "features" ? (
      <FeaturesWindow />
    ) : kind === "primers" ? (
      <PrimersWindow />
    ) : kind === "settings" ? (
      <SettingsWindow />
    ) : kind.startsWith("alignment-") ? (
      <AlignmentWindow />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
