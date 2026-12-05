import { scaledQuantity, proportional } from "../shared/quantity.ts";
// All money is integer paise. A rate of 500 basis points means 5%.
export function amount(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000_000)
    throw new Error("Amount outside supported range");
  return value;
}
export function quote(
  input: {
    qty: number;
    scale?: number;
    price: number;
    discount: number;
    rate: number;
    inclusive: boolean;
  }[],
  billDiscount: number,
  regular: boolean,
  interstate: boolean,
) {
  const nets = input.map((l) =>
    amount(
      amount(
        proportional(
          l.price,
          scaledQuantity(l.qty, l.scale ?? 1),
          l.scale ?? 1,
        ),
      ) - amount(l.discount),
    ),
  );
  const sum = amount(nets.reduce((a, b) => a + b, 0));
  if (amount(billDiscount) > sum) throw new Error("Discount exceeds subtotal");
  let prior = 0;
  return input.map((line, i) => {
    const alloc = (subtotal: number) =>
      sum
        ? Number(
            (2n * BigInt(billDiscount) * BigInt(subtotal) + BigInt(sum)) /
              (2n * BigInt(sum)),
          )
        : 0;
    const share = alloc(prior + nets[i]) - alloc(prior);
    prior += nets[i];
    const net = nets[i] - share;
    const rate = regular ? line.rate : 0;
    const tax = Math.round(
      (net * rate) / (line.inclusive ? 10000 + rate : 10000),
    );
    const base = line.inclusive ? net - tax : net;
    const cgst = interstate ? 0 : Math.floor(tax / 2);
    return {
      base,
      cgst,
      sgst: interstate ? 0 : tax - cgst,
      igst: interstate ? tax : 0,
      total: amount(base + tax),
      discount: line.discount + share,
    };
  });
}
