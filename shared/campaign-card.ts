export const cardDesigns = [
  "onam",
  "eid",
  "christmas",
  "diwali",
  "birthday",
] as const;
export type CardDesign = (typeof cardDesigns)[number];
export const cardDesignLabels: Record<CardDesign, string> = {
  onam: "Onam",
  eid: "Eid",
  christmas: "Christmas",
  diwali: "Diwali",
  birthday: "Birthday",
};
export const offerCodePattern = /^[A-Z0-9][A-Z0-9_-]{0,23}$/;
export const normalizeOfferCode = (value: string) => value.trim().toUpperCase();
