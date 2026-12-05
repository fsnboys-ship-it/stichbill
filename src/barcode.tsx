import { useEffect, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import type { Row } from "./lib";

export function BarcodeLabel({
  variant,
  close,
}: {
  variant: Row;
  close: () => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    try {
      JsBarcode(svg.current, variant.barcode || variant.sku, {
        format: "CODE128",
        width: 2,
        height: 56,
        margin: 12,
      });
      setError("");
    } catch {
      setError("Use an ASCII barcode or SKU to print this label.");
    }
  }, [variant]);
  return (
    <section role="dialog" aria-label="Barcode label">
      <div className="barcode-label">
        <strong>
          {variant.name} · {variant.size} · {variant.colour}
        </strong>
        <svg ref={svg} />
      </div>
      {error && <p role="alert">{error}</p>}
      <button disabled={!!error} onClick={() => window.print()}>
        Print label
      </button>
      <button onClick={close}>Close label</button>
    </section>
  );
}
