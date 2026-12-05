import { useEffect, useState } from "react";
import { api, type Row } from "./lib";
export function usePage(
  kind: string,
  branch: string,
  q: string,
  extra = "",
  version?: unknown,
) {
  const [offset, set] = useState(0),
    [items, show] = useState<Row[]>([]),
    [more, next] = useState(false),
    [error, err] = useState("");
  useEffect(() => set(0), [branch, q, extra, kind]);
  useEffect(() => {
    let current = true;
    const timeout = setTimeout(() => {
      api(
        "list/" +
          kind +
          "?branch=" +
          branch +
          "&offset=" +
          offset +
          "&q=" +
          encodeURIComponent(q) +
          extra,
      )
        .then((data) => {
          if (current) {
            show(data.items);
            next(data.more);
            err("");
          }
        })
        .catch((e) => {
          if (current) err(e.message);
        });
    }, 100);
    return () => {
      clearTimeout(timeout);
      current = false;
    };
  }, [branch, q, extra, kind, offset, version]);
  return {
    items,
    controls: (
      <div className="actions">
        <button disabled={!offset} onClick={() => set(offset - 50)}>
          Previous page
        </button>
        <button disabled={!more} onClick={() => set(offset + 50)}>
          Next page
        </button>
        <span>
          {items.length ? offset + 1 : 0}–{offset + items.length}
        </span>
        <span role="alert">{error}</span>
      </div>
    ),
  };
}
