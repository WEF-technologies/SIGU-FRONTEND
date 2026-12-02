import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { SearchFilter } from "@/components/shared/SearchFilter";
import { TwoLineCell } from "@/components/shared/TwoLineCell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useAllSupplierPurchases, useSupplierPurchaseVehicles } from "@/hooks/useSupplierPurchases";
import { ApiError } from "@/lib/apiClient";
import { formatDateOnly } from "@/lib/dates";
import { formatAmount } from "@/lib/money";
import { getVehicleDescription, getVehicleOptionLabel } from "@/lib/vehicleDisplay";
import { SupplierPurchase, SupplierPurchaseFilters } from "@/types";
import { AlertTriangle, ArrowLeft, RefreshCw } from "lucide-react";

export default function AllSupplierPurchases() {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");
  const [vehicleId, setVehicleId] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim());

  const filters = useMemo<SupplierPurchaseFilters>(
    () => ({
      date_from: dateFrom,
      date_to: dateTo,
      search: debouncedSearch,
      vehicle_id: vehicleId,
    }),
    [dateFrom, dateTo, debouncedSearch, vehicleId]
  );
  const invalidDateRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const purchasesQuery = useAllSupplierPurchases(filters, !invalidDateRange);
  const vehiclesQuery = useSupplierPurchaseVehicles();
  const purchases = invalidDateRange ? [] : purchasesQuery.data ?? [];
  const vehiclesById = useMemo(
    () => new Map((vehiclesQuery.data ?? []).map((vehicle) => [vehicle.id, vehicle])),
    [vehiclesQuery.data]
  );
  const hasFilters = Boolean(dateFrom || dateTo || search.trim() || vehicleId);
  const hasPermissionError = purchasesQuery.error instanceof ApiError && purchasesQuery.error.status === 403;

  const clearFilters = () => {
    setDateFrom("");
    setDateTo("");
    setSearch("");
    setVehicleId("");
  };

  const columns = useMemo<Column<SupplierPurchase>[]>(
    () => [
      {
        key: "purchase_date",
        header: "Fecha",
        sortValue: (purchase) => purchase.purchase_date,
        render: (_, purchase) => (
          <span className="whitespace-nowrap text-sm text-gray-900">{formatDateOnly(purchase.purchase_date)}</span>
        ),
      },
      {
        key: "supplier_name",
        header: "Proveedor",
        render: (_, purchase) => (
          <span className="font-medium text-gray-900">{purchase.supplier_name || "Proveedor"}</span>
        ),
      },
      {
        key: "description",
        header: "Descripción",
        sortable: false,
        render: (_, purchase) => (
          <p className="max-w-md whitespace-pre-line break-words text-sm text-gray-900">{purchase.description}</p>
        ),
      },
      {
        key: "invoice_number",
        header: "Factura",
        render: (_, purchase) => purchase.invoice_number || <span className="text-gray-400">Sin factura</span>,
      },
      {
        key: "vehicle_id",
        header: "Unidad",
        sortValue: (purchase) => {
          if (!purchase.vehicle_id) return "";
          const vehicle = vehiclesById.get(purchase.vehicle_id);
          return getVehicleDescription(vehicle, purchase.vehicle_plate ?? "");
        },
        render: (_, purchase) => {
          if (!purchase.vehicle_id) return <span className="text-sm text-gray-400">Sin unidad</span>;

          const vehicle = vehiclesById.get(purchase.vehicle_id);
          const description = getVehicleDescription(vehicle, purchase.vehicle_plate || "Unidad asignada");
          const plate = vehicle?.plate_number || purchase.vehicle_plate;

          return plate && description !== plate ? (
            <TwoLineCell primary={description} secondary={plate} />
          ) : (
            <span className="whitespace-nowrap text-sm text-gray-700">{description}</span>
          );
        },
      },
      {
        key: "amount",
        header: "Monto",
        sortValue: (purchase) => Number(purchase.amount),
        render: (_, purchase) => (
          <span className="whitespace-nowrap font-semibold tabular-nums text-primary-900">
            {formatAmount(purchase.amount)}
          </span>
        ),
      },
      {
        key: "actions",
        header: "",
        sortable: false,
        render: (_, purchase) => (
          <Button asChild variant="ghost" size="sm" className="text-primary hover:bg-primary-50">
            <Link to={`/proveedores/${encodeURIComponent(purchase.supplier_id)}/compras`}>Historial</Link>
          </Button>
        ),
      },
    ],
    [vehiclesById]
  );

  return (
    <div className="space-y-6 p-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Button asChild variant="ghost" className="-ml-3 text-primary hover:bg-primary-50">
            <Link to="/proveedores">
              <ArrowLeft className="h-4 w-4" />
              Proveedores
            </Link>
          </Button>
          <div>
            <h1 className="text-3xl font-bold text-primary-900">Todas las compras</h1>
            <p className="text-sm text-secondary-dark">Compras registradas de todos los proveedores</p>
          </div>
        </div>
        <Button
          variant="outline"
          size="icon"
          onClick={() => void purchasesQuery.refetch()}
          disabled={purchasesQuery.isFetching}
          className="border-primary-200 text-primary hover:bg-primary-50"
          aria-label="Actualizar"
          title="Actualizar"
        >
          <RefreshCw className={`h-4 w-4 ${purchasesQuery.isFetching ? "animate-spin" : ""}`} />
        </Button>
      </header>

      <section className="space-y-3" aria-label="Filtros de compras">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="all-purchases-date-from">Desde</Label>
            <Input
              id="all-purchases-date-from"
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(event) => setDateFrom(event.target.value)}
              className="w-full sm:w-44"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="all-purchases-date-to">Hasta</Label>
            <Input
              id="all-purchases-date-to"
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(event) => setDateTo(event.target.value)}
              className="w-full sm:w-44"
            />
          </div>
          <div className="flex flex-1 flex-col gap-2 sm:flex-row">
            <div className="flex-1">
              <Label htmlFor="all-purchases-search" className="sr-only">
                Buscar compras
              </Label>
              <SearchFilter
                id="all-purchases-search"
                className="w-full"
                placeholder="Buscar descripción o factura"
                value={search}
                onChange={setSearch}
              />
            </div>
            <div>
              <Label htmlFor="all-purchases-vehicle" className="sr-only">
                Filtrar por unidad
              </Label>
              <select
                id="all-purchases-vehicle"
                value={vehicleId || "all"}
                onChange={(event) => setVehicleId(event.target.value === "all" ? "" : event.target.value)}
                className="h-10 w-full rounded-md border border-input bg-white px-3 text-base sm:w-56"
              >
                <option value="all">Todas las unidades</option>
                {vehiclesQuery.data?.map((vehicle) => (
                  <option key={vehicle.id} value={vehicle.id}>
                    {getVehicleOptionLabel(vehicle)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {hasFilters ? (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="shrink-0 text-gray-600">
              Limpiar
            </Button>
          ) : null}
        </div>
        {invalidDateRange ? (
          <p className="text-sm text-red-600">La fecha "Desde" debe ser anterior o igual a "Hasta".</p>
        ) : null}
      </section>

      {invalidDateRange ? null : hasPermissionError ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Acceso restringido</AlertTitle>
          <AlertDescription>El listado general de compras está disponible solo para administradores y gerentes.</AlertDescription>
        </Alert>
      ) : purchasesQuery.isError ? (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>No se pudieron cargar las compras</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{purchasesQuery.error instanceof Error ? purchasesQuery.error.message : "Intenta de nuevo."}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void purchasesQuery.refetch()}
              disabled={purchasesQuery.isFetching}
            >
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      ) : purchases.length === 0 && !purchasesQuery.isLoading ? (
        <div className="rounded-lg border border-dashed border-secondary-medium bg-white px-6 py-12 text-center">
          <p className="font-medium text-primary-900">
            {hasFilters ? "Ninguna compra coincide con los filtros" : "Aún no hay compras registradas"}
          </p>
          {hasFilters ? (
            <Button variant="outline" onClick={clearFilters} className="mt-4 border-primary-200 text-primary">
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      ) : (
        <DataTable
          data={purchases}
          columns={columns}
          searchAccessor={(purchase) => {
            const vehicle = purchase.vehicle_id ? vehiclesById.get(purchase.vehicle_id) : undefined;
            return [
              purchase.supplier_name,
              purchase.description,
              purchase.invoice_number,
              purchase.vehicle_plate,
              getVehicleDescription(vehicle, ""),
            ]
              .filter(Boolean)
              .join(" ");
          }}
          isLoading={purchasesQuery.isLoading || purchasesQuery.isFetching}
          defaultSort={{ key: "purchase_date", direction: "desc" }}
          initialPageSize={20}
          hideAddButton
          mobileTitle={(purchase) => (
            <div className="flex items-baseline justify-between gap-3">
              <span>{purchase.supplier_name || "Proveedor"}</span>
              <span className="tabular-nums text-primary-900">{formatAmount(purchase.amount)}</span>
            </div>
          )}
        />
      )}
    </div>
  );
}
