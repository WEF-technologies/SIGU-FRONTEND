import { Vehicle } from "@/types";

type VehicleDescriptionFields = Pick<Vehicle, "brand" | "model" | "year">;

export const getVehicleDescription = (vehicle?: VehicleDescriptionFields, fallback = "Unidad asignada") => {
  if (!vehicle) return fallback;
  const name = [vehicle.brand, vehicle.model].filter(Boolean).join(" ").trim();
  return [name, vehicle.year ? String(vehicle.year) : ""].filter(Boolean).join(" · ") || fallback;
};

export const getVehicleOptionLabel = (
  vehicle: Pick<Vehicle, "brand" | "model" | "year" | "plate_number">
) => {
  const description = getVehicleDescription(vehicle, "");
  const plate = vehicle.plate_number?.trim();
  if (description && plate) return `${description} (${plate})`;
  return description || plate || "Unidad asignada";
};
