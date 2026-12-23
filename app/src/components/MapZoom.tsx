// Zoom for the map views. The map is drawn on a canvas this many times the
// size of the pane, and the pane scrolls over it, so features, labels,
// enzymes and primers all grow together and a crowded map can be read.

/** The steps the + and − buttons take. */
export const MAP_ZOOMS = [1, 1.5, 2, 3, 4, 6] as const;

export function MapZoom({ zoom, setZoom }: { zoom: number; setZoom: (zoom: number) => void }) {
  const index = Math.max(0, MAP_ZOOMS.indexOf(zoom as (typeof MAP_ZOOMS)[number]));
  const step = (by: number) => setZoom(MAP_ZOOMS[Math.min(MAP_ZOOMS.length - 1, Math.max(0, index + by))]);
  return (
    <div className="map-zoom" role="group" aria-label="Zoom">
      <button type="button" onClick={() => step(-1)} disabled={index === 0} title="Zoom out" aria-label="Zoom out">
        −
      </button>
      <button
        type="button"
        className="map-zoom-level"
        onClick={() => setZoom(1)}
        disabled={zoom === 1}
        title="Fit the map to the pane"
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        onClick={() => step(1)}
        disabled={index === MAP_ZOOMS.length - 1}
        title="Zoom in"
        aria-label="Zoom in"
      >
        +
      </button>
    </div>
  );
}
