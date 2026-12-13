import { wordInput } from "./word-input";
import {apiRoot} from "./lib";
import { useEffect, useState } from "react";
import { api, useTask } from "./lib";
import {
  cardDesignLabels,
  cardDesigns,
  normalizeOfferCode,
  offerCodePattern,
  type CardDesign,
} from "../shared/campaign-card";

const artwork = {
  onam: [
    "#402b18",
    "#584124",
    "#ffd878",
    "Happy Onam",
    "Wishing you a season of abundance",
  ],
  eid: [
    "#113c38",
    "#19544b",
    "#f3d58a",
    "Eid Mubarak",
    "Wishing you joy and togetherness",
  ],
  christmas: [
    "#381a29",
    "#6d2637",
    "#ffe0a9",
    "Merry Christmas",
    "Warm wishes for the festive season",
  ],
  diwali: [
    "#391c4a",
    "#602d64",
    "#ffce7d",
    "Happy Diwali",
    "Wishing you a bright celebration",
  ],
  birthday: [
    "#30365f",
    "#51527c",
    "#ffd0ad",
    "Happy Birthday",
    "Here’s to a wonderful year ahead",
  ],
} satisfies Record<
  CardDesign,
  readonly [string, string, string, string, string]
>;

function loadLogo(id: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(
        Error("The shop logo could not be loaded. Try the preview again."),
      );
    image.src = apiRoot+"file/" + encodeURIComponent(id);
  });
}

function drawMotif(
  g: CanvasRenderingContext2D,
  design: CardDesign,
  accent: string,
) {
  g.save();
  g.translate(432, 232);
  g.fillStyle = accent;
  g.strokeStyle = accent;
  g.lineWidth = 3;
  if (design === "onam") {
    for (let a = 0; a < 8; a += 1) {
      g.rotate(Math.PI / 4);
      g.beginPath();
      g.ellipse(0, 25, 10, 23, 0, 0, Math.PI * 2);
      g.stroke();
    }
    g.beginPath();
    g.arc(0, 0, 7, 0, 2 * Math.PI);
    g.fill();
  } else if (design === "eid") {
    g.beginPath();
    g.arc(0, 0, 41, Math.PI * 0.52, Math.PI * 1.56);
    g.quadraticCurveTo(-26, 6, -3, 41);
    g.fill();
    for (const [x, y, w] of [
      [10, -15, 11],
      [25, 13, 6],
      [40, -31, 5],
    ]) {
      g.fillRect(x - w / 2, y - 1, w, 2);
      g.fillRect(x - 1, y - w / 2, 2, w);
    }
  } else if (design === "christmas") {
    for (const [y, width] of [
      [-45, 23],
      [-17, 32],
      [10, 42],
    ]) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(-width, y + 29);
      g.lineTo(width, y + 29);
      g.closePath();
      g.stroke();
    }
    g.fillRect(-4, 39, 8, 12);
  } else {
    if (design === "birthday") {
      g.strokeRect(-35, 3, 70, 33);
      g.fillRect(-31, 39, 62, 4);
      g.fillRect(-15, -15, 3, 18);
      g.fillRect(-2, -15, 3, 18);
      g.fillRect(12, -15, 3, 18);
      for (const x of [-14, 0, 13]) {
        g.beginPath();
        g.ellipse(x, -24, 2, 5, 0, 0, 2 * Math.PI);
        g.fill();
      }
    } else {
      g.beginPath();
      g.arc(0, 8, 40, 0, Math.PI);
      g.closePath();
      g.stroke();
      g.beginPath();
      g.moveTo(0, -42);
      g.bezierCurveTo(33, -6, 0, 15, -11, -8);
      g.quadraticCurveTo(-17, -20, 0, -42);
      g.fill();
    }
  }
  g.restore();
}

async function renderCard(
  design: CardDesign,
  shopName: string,
  logo: string,
  offer: string,
  code: string,
): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = 864;
  c.height = 768;
  const g = c.getContext("2d");
  if (!g) throw Error("This browser cannot generate a card image.");
  const [background, lighter, accent, headline, greeting] = artwork[design];
  const gradient = g.createLinearGradient(0, 0, c.width, c.height);
  gradient.addColorStop(0, background);
  gradient.addColorStop(1, lighter);
  g.fillStyle = gradient;
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = accent;
  g.lineWidth = 2;
  g.strokeRect(30, 30, c.width - 60, c.height - 60);
  g.globalAlpha = 0.22;
  g.strokeRect(39, 39, c.width - 78, c.height - 78);
  for (const [x, y] of [
    [75, 135],
    [790, 135],
    [75, 630],
    [790, 630],
  ]) {
    g.beginPath();
    g.arc(x, y, 10, 0, 2 * Math.PI);
    g.stroke();
  }
  g.globalAlpha = 1;
  g.textAlign = "center";
  g.textBaseline = "middle";
  if (logo) {
    const image = await loadLogo(logo);
    g.fillStyle = "#fff9ee";
    g.beginPath();
    g.roundRect(349, 65, 166, 76, 12);
    g.fill();
    const scale = Math.min(140 / image.naturalWidth, 53 / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    g.drawImage(image, 432 - w / 2, 103 - h / 2, w, h);
  }
  drawMotif(g, design, accent);
  g.fillStyle = accent;
  g.font = "600 22px system-ui, sans-serif";
  g.fillText(shopName, 432, 165, 650);
  g.fillStyle = "#fff9ee";
  g.font = "700 79px Georgia, serif";
  g.fillText(headline, 432, 360, 680);
  g.font = "400 29px Georgia, serif";
  g.fillText(greeting, 432, 421, 668);
  g.fillStyle = "rgba(255,249,238,0.10)";
  g.beginPath();
  g.roundRect(107, 499, 650, 151, 16);
  g.fill();
  g.fillStyle = "#fff9ee";
  g.font = "600 28px system-ui, sans-serif";
  const lines: string[] = [];
  for (const word of offer.split(/\s+/)) {
    const candidate = ((lines.at(-1) || "") + " " + word).trim();
    if (lines.length && g.measureText(candidate).width <= 575)
      lines[lines.length - 1] = candidate;
    else lines.push(word);
  }
  if (lines.length > 2)
    lines.splice(1, lines.length - 1, lines.slice(1).join(" "));
  lines.forEach((line, i) => g.fillText(line, 432, 548 + 38 * i, 575));
  if (code) {
    g.fillStyle = accent;
    g.font = "700 24px system-ui, sans-serif";
    g.fillText("Offer code: " + code, 432, 692, 644);
  }
  return new Promise((resolve, reject) =>
    c.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(Error("Could not generate the PNG image.")),
      "image/png",
    ),
  );
}

type Preview = {
  url: string;
  blob: Blob;
  eligible: number;
  key: string;
  input: {
    name: string;
    segment: "birthday" | "group";
    audience_group: string;
    occasion: "general" | "festival";
  };
  card: {
    branch: string;
    design: CardDesign;
    offer: string;
    code?: string;
    image?: string;
  };
};

export function GreetingCardCampaign({
  branch,
  shopName,
  logo,
  groups,
  reload,
}: {
  branch: string;
  shopName: string;
  logo: string;
  groups: string[];
  reload: () => Promise<void>;
}) {
  const [design, chooseDesign] = useState<CardDesign>("onam");
  const [segment, chooseAudience] = useState<"birthday" | "festival" | "group">(
    "festival",
  );
  const [name, setName] = useState("");
  const [offer, setOffer] = useState("");
  const [code, setCode] = useState("");
  const [group, chooseGroup] = useState("");
  const [preview, show] = useState<Preview | null>(null);
  const [notice, announce] = useState("");
  const task = useTask();
  const previewUrl = preview?.url;
  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );
  useEffect(() => {
    show(null);
  }, [shopName, logo, branch]);
  const change = (fn: () => void) => {
    fn();
    show(null);
    announce("");
  };
  return (
    <>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          void task.run(async () => {
            show(null);
            announce("");
            const normal = normalizeOfferCode(code);
            if (normal && !offerCodePattern.test(normal))
              throw Error(
                "Use 1–24 letters, digits, hyphens or underscores for the offer code.",
              );
            const input: Preview["input"] = {
              name: name.trim(),
              segment: segment === "birthday" ? "birthday" : "group",
              audience_group: segment === "birthday" ? "" : group,
              occasion:
                segment === "festival" || design !== "birthday"
                  ? "festival"
                  : "general",
            };
            if (!input.name || !offer.trim())
              throw Error("Enter a campaign name and offer line.");
            const [blob, data] = await Promise.all([
              renderCard(design, shopName, logo, offer.trim(), normal),
              api("campaign/eligibility", { ...input, branch }),
            ]);
            show({
              blob,
              url: URL.createObjectURL(blob),
              eligible: data.eligible,
              key: crypto.randomUUID(),
              input,
              card: {
                branch,
                design,
                offer: offer.trim(),
                code: normal || undefined,
              },
            });
          });
        }}
      >
        <label>
          Campaign name
          <input
            required
            maxLength={140}
            disabled={task.busy}
            value={name}
            {...wordInput((value) => change(() => setName(value)))}
          />
        </label>
        <label>
          Card template
          <select
            disabled={task.busy}
            value={design}
            onChange={(e) =>
              change(() => chooseDesign(e.target.value as CardDesign))
            }
          >
            {cardDesigns.map((item) => (
              <option key={item} value={item}>
                {cardDesignLabels[item]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Audience
          <select
            disabled={task.busy}
            value={segment}
            onChange={(e) =>
              change(() => {
                const value = e.target.value as
                  "birthday" | "festival" | "group";
                chooseAudience(value);
                if (value === "birthday") chooseDesign("birthday");
              })
            }
          >
            <option value="birthday">Birthdays today</option>
            <option value="festival">Festival group</option>
            <option value="group">Custom group</option>
          </select>
        </label>
        {segment !== "birthday" && (
          <label>
            Customer group
            <select
              aria-label="Customer group"
              required
              disabled={task.busy}
              value={group}
              onChange={(e) => change(() => chooseGroup(e.target.value))}
            >
              <option value="">Choose a group</option>
              {groups.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          Offer line
          <input
            required
            maxLength={120}
            disabled={task.busy}
            value={offer}
            onChange={(e) => change(() => setOffer(e.target.value))}
          />
        </label>
        <label>
          Offer code (optional)
          <input
            maxLength={24}
            disabled={task.busy}
            value={code}
            onChange={(e) => change(() => setCode(e.target.value))}
          />
        </label>
        <p>Uses {shopName} and its current logo from Business settings.</p>
        <button disabled={task.busy}>Preview card</button>
      </form>
      {preview && (
        <div>
          <img
            alt={
              cardDesignLabels[preview.card.design] + " greeting card preview"
            }
            src={preview.url}
            width={432}
            height={384}
            style={{ maxWidth: "100%", height: "auto" }}
          />
          <p>
            {preview.eligible} eligible{" "}
            {preview.eligible === 1 ? "contact" : "contacts"} (WhatsApp consent
            required)
          </p>
          <button
            disabled={task.busy || preview.eligible < 1}
            onClick={() =>
              void task.run(async () => {
                let image = preview.card.image;
                if (!image) {
                  const response = await fetch(apiRoot+"file", {
                    method: "POST",
                    headers: { "Idempotency-Key": preview.key },
                    body: preview.blob,
                  });
                  const data = (await response.json()) as {
                    id?: string;
                    error?: string;
                  };
                  if (!response.ok || !data.id)
                    throw Error(
                      data.error ?? "Could not save the preview image.",
                    );
                  image = data.id;
                  show({ ...preview, card: { ...preview.card, image } });
                }
                await api("campaign", {
                  ...preview.input,
                  card: {
                    ...preview.card,
                    image,
                    key: preview.key,
                    expectedEligible: preview.eligible,
                  },
                });
                show(null);
                announce(
                  "Card queued. Delivery requires an approved Meta template.",
                );
                await reload();
              })
            }
          >
            Queue card
          </button>
        </div>
      )}
      {(task.error || notice) && <p role="status">{task.error || notice}</p>}
    </>
  );
}
