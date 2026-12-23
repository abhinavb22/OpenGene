import { MAP_ZOOMS, useDoc, useDocStore } from "../store";

const MAX_ZOOM = MAP_ZOOMS[MAP_ZOOMS.length - 1];

/**
 * The map's zoom, in the pane header where the other views have their text
 * size. The circular map grows around the top of the circle; the linear map is
 * drawn wider and the pane scrolls over it. Also ⌘+ / ⌘−, and
 * pinching on the map.
 */
export function MapZoom() {
  const store = useDocStore();
  const zoom = useDoc((s) => s.mapZoom);
  const turned = useDoc((s) => s.mapTurn !== 0);
  const { setMapZoom, stepMapZoom, setMapTurn } = store.getState();
  const level = `${Math.round(zoom * 100)}%`;
  return (
    <div className="text-size map-zoom" title="Map zoom (⌘+ / ⌘−, or pinch on the map)">
      <button type="button" className="map-zoom-step" aria-label="Zoom out" disabled={zoom <= 1} onClick={() => stepMapZoom(-1)}>
        −
      </button>
      <input
        type="range"
        aria-label="Map zoom"
        aria-valuetext={level}
        min={0}
        max={1}
        step={0.01}
        value={Math.log(zoom) / Math.log(MAX_ZOOM)}
        onChange={(e) => setMapZoom(MAX_ZOOM ** Number(e.target.value))}
      />
      <button type="button" className="map-zoom-step" aria-label="Zoom in" disabled={zoom >= MAX_ZOOM} onClick={() => stepMapZoom(1)}>
        +
      </button>
      <button
        type="button"
        className="text-size-info"
        disabled={zoom === 1 && !turned}
        title="Show the whole map again, with base 1 back where it started"
        onClick={() => {
          setMapZoom(1);
          setMapTurn(0);
        }}
      >
        {level}
      </button>
    </div>
  );
}
