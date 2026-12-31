import { Show, createSignal } from "solid-js";
import { IconMinus, IconPlus, IconResetView } from "./Icons";

export function MediaViewer(props: {
  kind: "svg" | "image";
  content: string;
  mimeType: string;
  name: string;
}) {
  const [scale, setScale] = createSignal(1);
  const [tx, setTx] = createSignal(0);
  const [ty, setTy] = createSignal(0);
  const [panning, setPanning] = createSignal(false);

  let startX = 0;
  let startY = 0;
  let origX = 0;
  let origY = 0;

  const resetView = () => {
    setScale(1);
    setTx(0);
    setTy(0);
  };

  const zoomBy = (factor: number) => {
    setScale((prev) => Math.max(0.1, Math.min(12, Number((prev * factor).toFixed(3)))));
  };

  const handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomBy(factor);
  };

  const handlePointerDown = (e: PointerEvent) => {
    setPanning(true);
    startX = e.clientX;
    startY = e.clientY;
    origX = tx();
    origY = ty();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (!panning()) return;
    setTx(origX + (e.clientX - startX));
    setTy(origY + (e.clientY - startY));
  };

  const handlePointerUp = () => {
    setPanning(false);
  };

  const imageSrc = () => `data:${props.mimeType};base64,${props.content}`;

  return (
    <div
      class={`media-canvas ${panning() ? "panning" : ""}`}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <div
        class="media-stage"
        style={{
          transform: `translate(${tx()}px, ${ty()}px) scale(${scale()})`,
        }}
      >
        <Show
          when={props.kind === "svg"}
          fallback={<img src={imageSrc()} alt={props.name} />}
        >
          <div innerHTML={props.content} />
        </Show>
      </div>

      <div
        class="canvas-hud"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button onClick={() => zoomBy(1 / 1.25)} title="Zoom out" aria-label="Zoom out">
          <IconMinus size={13} />
        </button>
        <span>{Math.round(scale() * 100)}%</span>
        <button onClick={() => zoomBy(1.25)} title="Zoom in" aria-label="Zoom in">
          <IconPlus size={13} />
        </button>
        <button onClick={resetView} title="Reset zoom and pan" aria-label="Reset view">
          <IconResetView size={13} />
        </button>
      </div>
    </div>
  );
}
