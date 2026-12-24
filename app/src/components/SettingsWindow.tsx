import { useEffect, useState, type ReactElement } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { connectTmSettings } from "../tmSettings";
import { connectAppSettings, useAppSettings, type AppSettings } from "../appSettings";
import { TmSettingsFields } from "./TmSettings";
import { checkForUpdateNow, updatesSupported } from "../updates";
import { UpdateButton } from "./UpdateButton";
import { writeClipboard } from "../copyCommands";
import { chooseDownloadFolder, chooseProcessFile, downloadFolder } from "../api";

const inDesktopApp = "__TAURI_INTERNALS__" in window;

/**
 * App settings, in their own window (⌘,). What is set here is what every
 * sequence window starts from.
 */
export function SettingsWindow() {
  useEffect(() => {
    if (inDesktopApp) void getCurrentWindow().setTitle("Settings");
    else document.title = "Settings — OpenGene";
    let stop = () => {};
    let stopApp = () => {};
    void connectTmSettings().then((unlisten) => (stop = unlisten));
    void connectAppSettings().then((unlisten) => (stopApp = unlisten));
    return () => {
      stop();
      stopApp();
    };
  }, []);

  const [tab, setTab] = useState<TabId>("general");
  return (
    <div className="settings-shell">
      <nav className="settings-tabs" role="tablist" aria-label="Settings">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={`settings-tab${tab === t.id ? " selected" : ""}`}
            onClick={() => setTab(t.id)}
          >
            <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              {t.icon}
            </svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    <div className="settings-window">
      {tab === "general" && (
      <section className="settings-section">
        <h2>General</h2>
        <div className="settings-box">
          <h3>Appearance</h3>
          <AppearanceField />
        </div>
        <UpdatesBox />
        <FeedbackBox />
      </section>
      )}
      {tab === "sequences" && (
      <section className="settings-section">
        <h2>Sequences</h2>
        <div className="settings-box">
          <h3>Plasmid layout</h3>
          <Toggle
            name="startAtOri"
            label="Number plasmids from the origin of replication"
            note="A plasmid with an ori feature opens with that base as 1."
          />
          <Toggle
            name="orientToOri"
            label="Turn plasmids so the ori reads forwards"
            note="A plasmid whose ori is on the bottom strand is reverse complemented as it opens."
          />
          <p className="settings-note">
            Both apply as a sequence is opened, and mark it as changed — the file itself is untouched until you save.
          </p>
        </div>
        <div className="settings-box">
          <h3>Editing</h3>
          <Toggle
            name="insertionFeatures"
            label="Add a feature for every insertion"
            note="Bases typed, pasted or added to the bottom strand get a feature named Insertion-1, Insertion-2, … Typed bases extend one feature until you move the cursor. Off, they are only shown in colour until the file is reopened."
          />
        </div>
        <div className="settings-box">
          <h3>Sequencing reads</h3>
          <ReadStorageField />
        </div>
        <div className="settings-box">
          <h3>Cloning</h3>
          <Toggle
            name="saveSteps"
            label="Keep a record of each PCR, digest and ligation"
            note="Writes a page holding what went in, what came out and the product's features."
          />
          <ProcessFileField />
        </div>
        <div className="settings-box">
          <h3>Fetched sequences</h3>
          <DownloadFolderField />
        </div>
      </section>
      )}
      {tab === "primers" && (
      <section className="settings-section">
        <h2>Primers</h2>
        <div className="settings-box">
          <h3>Tm calculator</h3>
          <TmSettingsFields selectLabel="Calculator" />
          <p className="settings-note">
            Choosing an NEB product sends primer sequences to NEB's Tm service; OpenGene's own stays offline.
          </p>
        </div>
      </section>
      )}
    </div>
    </div>
  );
}

type TabId = "general" | "sequences" | "primers";

const TABS: { id: TabId; label: string; icon: ReactElement }[] = [
  {
    id: "general",
    label: "General",
    icon: (
      <>
        <path d="M4 8h18M4 18h18" />
        <circle cx="9" cy="8" r="2.5" fill="var(--panel)" />
        <circle cx="17" cy="18" r="2.5" fill="var(--panel)" />
      </>
    ),
  },
  {
    id: "sequences",
    label: "Sequences",
    icon: (
      <>
        <path d="M7 3c0 7 12 7 12 10s-12 3-12 10M19 3c0 7-12 7-12 10s12 3 12 10" />
        <path d="M9 8h8M9 18h8" />
      </>
    ),
  },
  {
    id: "primers",
    label: "Primers",
    icon: (
      <>
        <path d="M3 17h18" />
        <path d="M3 9h18" />
        <path d="M17 5l4 4-4 4" />
      </>
    ),
  },
];

/**
 * Where those records go: one file for the whole scheme, a step added to it
 * each time one runs, or a separate file for each step, chosen as it is
 * saved. A process file is the one a lab notebook wants.
 */
function ProcessFileField() {
  const saveSteps = useAppSettings((s) => s.saveSteps);
  const processFile = useAppSettings((s) => s.processFile);
  const { setAppSettings } = useAppSettings.getState();
  if (!saveSteps) return null;
  return (
    <div className="settings-toggle">
      <label className="toggle">
        <input
          type="checkbox"
          checked={processFile !== null}
          onChange={() => {
            if (processFile === null) void chooseProcessFile();
            else setAppSettings({ processFile: null });
          }}
        />
        Put them all in one process file
      </label>
      <p className="settings-note">
        {processFile ? (
          <>
            Each step is added to the end of <code>{fileNameOf(processFile)}</code>, in order, with everything it
            did.{" "}
            <button className="link-button" onClick={() => void chooseProcessFile("new")}>
              New file…
            </button>{" "}
            <button className="link-button" onClick={() => void chooseProcessFile("existing")}>
              Add to another…
            </button>
          </>
        ) : (
          "Off, each step asks where to go as it runs — Markdown to read, or .json to work with."
        )}
      </p>
    </div>
  );
}

const fileNameOf = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * Where File → Import puts what it fetches. A place on this machine rather
 * than a setting of the windows', so it is kept with the app's own settings
 * and is the same wherever the app is opened from.
 */
function DownloadFolderField() {
  const [folder, setFolder] = useState("");
  useEffect(() => {
    void downloadFolder().then(setFolder);
  }, []);
  return (
    <div className="settings-toggle">
      <p className="settings-folder">
        <code>{folder || "…"}</code>{" "}
        <button
          className="link-button"
          onClick={() => void chooseDownloadFolder().then((picked) => picked && setFolder(picked))}
        >
          Choose…
        </button>
      </p>
      <p className="settings-note">
        Genes fetched from a database (File → Import…) are written here as FASTA files, and the DNA ones are
        opened straight away.
      </p>
    </div>
  );
}

/** The settings that are a plain yes or no. */
type Flag = {
  [K in keyof AppSettings]: AppSettings[K] extends boolean ? K : never;
}[keyof AppSettings];

/** Only in builds that update themselves: not the Mac App Store one. */
function UpdatesBox() {
  const [supported, setSupported] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    void updatesSupported().then(setSupported);
  }, []);
  if (!supported) return null;
  return (
    <div className="settings-box">
      <h3>Updates</h3>
      <Toggle
        name="checkForUpdates"
        label="Check for updates when OpenGene starts"
        note="Asks GitHub for the newest version. Nothing is installed until you say so."
      />
      <p className="settings-note">
        <button
          className="link-button"
          onClick={() => {
            setStatus("Checking…");
            void checkForUpdateNow().then(setStatus);
          }}
        >
          Check Now
        </button>{" "}
        {status} <UpdateButton />
      </p>
    </div>
  );
}

/** The same message as Help → Send Feedback…, and the address for anyone without an email app. */
function FeedbackBox() {
  const [address, setAddress] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (inDesktopApp) void invoke<string>("feedback_address").then(setAddress);
  }, []);
  if (!address) return null;
  return (
    <div className="settings-box">
      <h3>Feedback</h3>
      <p className="settings-folder">
        <code>{address}</code>{" "}
        <button
          className="link-button"
          onClick={() =>
            void writeClipboard(address).then(
              () => setStatus("Copied."),
              () => setStatus("Couldn't copy to the clipboard."),
            )
          }
        >
          Copy
        </button>{" "}
        {status}
      </p>
      <p className="settings-note">
        <button className="link-button" onClick={() => void invoke("send_feedback")}>
          Send Feedback…
        </button>{" "}
        Opens a message in your email app with OpenGene's version and your system filled in. Nothing is sent until
        you send it.
      </p>
    </div>
  );
}

/** How newly linked sequencing reads are written in the GenBank file. */
function AppearanceField() {
  const value = useAppSettings((s) => s.appearance);
  const { setAppSettings } = useAppSettings.getState();
  return (
    <label className="field">
      <span>Theme</span>
      <select value={value} onChange={(e) => setAppSettings({ appearance: e.target.value as AppSettings["appearance"] })}>
        <option value="system">Match system</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}

function ReadStorageField() {
  const value = useAppSettings((s) => s.readStorage);
  const { setAppSettings } = useAppSettings.getState();
  return (
    <div className="settings-toggle">
      <label className="toggle">
        <input type="radio" name="readStorage" checked={value === "compact"} onChange={() => setAppSettings({ readStorage: "compact" })} />
        Compact: only what differs from the sequence (a CIGAR)
      </label>
      <label className="toggle">
        <input type="radio" name="readStorage" checked={value === "full"} onChange={() => setAppSettings({ readStorage: "full" })} />
        Full: every base of the read
      </label>
      <p className="settings-note">
        Compact keeps a read that matches the sequence to a few hundred bytes; full can double the file but other programs can
        read the bases directly. This applies to reads linked from now on; ones already linked keep the form they have (change
        them with Manage Alignments → Compact reads info). A read that would be larger compact is stored in full.
      </p>
    </div>
  );
}

/** One remembered yes/no setting. */
function Toggle({ name, label, note }: { name: Flag; label: string; note: string }) {
  const value = useAppSettings((s) => s[name]);
  const { setAppSettings } = useAppSettings.getState();
  return (
    <div className="settings-toggle">
      <label className="toggle">
        <input type="checkbox" checked={value} onChange={() => setAppSettings({ [name]: !value })} />
        {label}
      </label>
      <p className="settings-note">{note}</p>
    </div>
  );
}
