import { useState } from "react";

export function ShopBrand({ name, src }: { name: string; src?: string }) {
  const [failed, setFailed] = useState<string>();
  if (src && failed !== src) {
    return (
      <img
        key={src}
        className="shop-logo"
        src={src}
        alt={name}
        onError={() => setFailed(src)}
      />
    );
  }

  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toUpperCase();
  return (
    <div className="shop-wordmark" role="img" aria-label={name} title={name}>
      <span aria-hidden="true">{initials}</span>
      <strong>{name}</strong>
    </div>
  );
}

export function PlatformSignature() {
  return (
    <div className="platform-signature">
      <span>Powered by</span>
      <img src="/stitchbill-logo.png" alt="StitchBill" />
    </div>
  );
}
