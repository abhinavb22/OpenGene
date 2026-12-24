import { useEffect } from "react";
import { connectUpdates, installUpdate, useUpdate } from "../updates";

/** Blue button that installs a newer version and restarts. Nothing until one is found. */
export function UpdateButton() {
  const found = useUpdate((s) => s.found);
  const installing = useUpdate((s) => s.installing);
  useEffect(() => {
    let stopped = false;
    let stop = () => {};
    void connectUpdates().then((disconnect) => {
      if (stopped) disconnect();
      else stop = disconnect;
    });
    return () => {
      stopped = true;
      stop();
    };
  }, []);
  if (!found) return null;
  return (
    <button
      className="update-button"
      disabled={installing}
      onClick={() => void installUpdate()}
      title={`You have ${found.current}. Save your work in every window first: unsaved changes are lost when the app restarts.`}
    >
      {installing ? "Updating…" : `Update to ${found.version} and restart`}
    </button>
  );
}
