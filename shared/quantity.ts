export function scaledQuantity(qty: number, scale: number) {
  const [whole, decimal = ""] = String(qty).split(".");
  if (
    !/^\d+$/.test(whole) ||
    !/^\d*$/.test(decimal) ||
    qty <= 0 ||
    decimal.length > Math.log10(scale) ||
    qty > 100000
  )
    throw Error("Check quantity and unit precision");
  return Number(whole) * scale + Number(decimal.padEnd(Math.log10(scale), "0"));
}
export function proportional(
  value: number,
  numerator: number,
  denominator: number,
) {
  return Number(
    (BigInt(value) * BigInt(numerator) * 2n + BigInt(denominator)) /
      (2n * BigInt(denominator)),
  );
}
