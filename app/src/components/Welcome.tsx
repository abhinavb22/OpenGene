import { chooseAndOpen, inDesktopApp, openDevSample } from "../api";

export function Welcome() {
  return (
    <div className="welcome">
      <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true">
        <circle cx="48" cy="48" r="34" fill="none" stroke="var(--muted)" strokeWidth="3" />
        <path d="M48 14 A34 34 0 0 1 82 48" fill="none" stroke="#e8a33d" strokeWidth="10" />
        <path d="M70 74 A34 34 0 0 1 26 74" fill="none" stroke="#5aa469" strokeWidth="10" />
      </svg>
      <h1>OpenGene</h1>
      <p>Open a GenBank or FASTA file to see its sequence and plasmid map.</p>
      <button className="button primary" onClick={() => void chooseAndOpen()}>
        Open a file…
      </button>
      <p className="hint">{inDesktopApp ? "You can also drag a file onto this window." : "Browser preview: the Rust core is not available here."}</p>
      {!inDesktopApp && import.meta.env.DEV && (
        <button className="button" onClick={() => void openDevSample()}>
          Load the sample plasmid
        </button>
      )}
    </div>
  );
}
