export const measurementTemplates = {
  shirt: {
    label: "Shirt",
    fields: {
      chest: "Chest",
      waist: "Waist",
      hip: "Hip",
      shoulder: "Shoulder",
      sleeve: "Sleeve",
      shirt_length: "Shirt length",
      neck: "Neck",
    },
  },
  trousers: {
    label: "Trousers",
    fields: {
      waist: "Waist",
      hip: "Hip",
      inseam: "Inseam",
      trouser_length: "Trouser length",
      thigh: "Thigh",
      bottom: "Bottom",
    },
  },
} as const;
export const garmentTypes = ["shirt", "trousers"] as const;
export type GarmentType = (typeof garmentTypes)[number];
export type MeasurementValues = Record<string, number>;

export interface Measurement {
  id: string;
  garment_type: GarmentType;
  values: MeasurementValues;
  taken_on: string;
  taken_by: string;
  taken_by_name: string;
  notes: string;
  created_at: string;
}
export interface GarmentOrder {
  id: string;
  garment_type: GarmentType;
  values: MeasurementValues;
  source_measurement: string | null;
  created_by: string;
  notes: string;
  created_at: string;
}
