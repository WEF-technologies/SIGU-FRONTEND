import { Vehicle } from "@/types";

export const getVehicleDescription = (vehicle?: Pick<Vehicle, "brand" | "model" | "year">) => {
  if (!vehicle) return "Unidad asignada";

  const name = [vehicle.brand, vehicle.model].filter(Boolean).join(" ").trim();
  return [name, vehicle.year ? String(vehicle.year) : ""].filter(Boolean).join(" · ") || "Unidad asignada";
};
