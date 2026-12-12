import { fileUrl } from "@/lib/storage/url";
import { cn } from "@/lib/cn";

export type PreviewPiece = {
  id: string;
  positionX: number;
  positionY: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  item: { name: string; images: { thumbKey: string }[] };
};

/** Static render of a saved canvas. Positions are stored in canvas units, drawn here as percentages. */
export function OutfitPreview({
  pieces,
  canvasWidth = 1000,
  canvasHeight = 1250,
  className,
}: {
  pieces: PreviewPiece[];
  canvasWidth?: number;
  canvasHeight?: number;
  className?: string;
}) {
  return (
    <div className={cn("relative overflow-hidden bg-ivory", className)} style={{ aspectRatio: `${canvasWidth} / ${canvasHeight}` }}>
      {[...pieces].sort((a, b) => a.zIndex - b.zIndex).map((p) => {
        const img = p.item.images[0];
        if (!img) return null;
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={p.id}
            src={fileUrl(img.thumbKey)}
            alt={p.item.name}
            loading="lazy"
            draggable={false}
            className="absolute select-none object-contain mix-blend-multiply"
            style={{
              left: `${(p.positionX / canvasWidth) * 100}%`,
              top: `${(p.positionY / canvasHeight) * 100}%`,
              width: `${(p.width / canvasWidth) * 100}%`,
              height: `${(p.height / canvasHeight) * 100}%`,
              transform: `rotate(${p.rotation}deg)`,
            }}
          />
        );
      })}
    </div>
  );
}
