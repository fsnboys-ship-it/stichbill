import { useEffect, useState } from "react";
import { api } from "./lib";
import { Form, Panel, select } from "./ui";

type Settings = { paperWidth: 58 | 80; copies: 1 | 2 | 3; showLogo: boolean };

export function Printing({ branch }: { branch: string }) {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setSaved(null);
    setError("");
    api("printing-settings?branch=" + encodeURIComponent(branch))
      .then((value: Settings) => {
        if (active) setSaved(value);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [branch]);

  return (
    <Panel title="Thermal printing">
      <p>
        These settings apply to the selected branch. Select the same paper width
        in your printer driver. A4 and invoice PDFs are unchanged.
      </p>
      {error ? (
        <p role="alert">{error}</p>
      ) : saved ? (
        <Form
          fields={[
            {
              ...select("paperWidth", "Paper width", [
                ["58", "58 mm"],
                ["80", "80 mm"],
              ]),
              value: String(saved.paperWidth),
            },
            {
              ...select("copies", "Copies per sale", ["1", "2", "3"]),
              value: String(saved.copies),
            },
            {
              name: "showLogo",
              title: "Show shop logo",
              type: "checkbox",
              value: saved.showLogo,
            },
          ]}
          action="Save printing settings"
          submit={async (d) => {
            await api("printing-settings", {
              branch,
              paperWidth: Number(d.paperWidth),
              copies: Number(d.copies),
              showLogo: d.showLogo,
            });
          }}
        />
      ) : (
        <p role="status">Loading printing settings…</p>
      )}
    </Panel>
  );
}
