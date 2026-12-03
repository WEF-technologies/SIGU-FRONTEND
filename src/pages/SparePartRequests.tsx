import { useState, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { FilterPanel, FilterSelect } from "@/components/shared/FilterPanel";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { FormModal } from "@/components/shared/FormModal";
import { TwoLineCell } from "@/components/shared/TwoLineCell";
import {
  SparePartRequestForm,
  type SparePartRequestSubmission,
} from "@/components/spareparts/SparePartRequestForm";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  Eye,
  CheckCircle,
  XCircle,
  Plus,
  Clock,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuthenticatedFetch } from "@/hooks/useAuthenticatedFetch";
import {
  extractItems,
  fetchAllPages,
  isRecord,
  isSessionExpiredError,
  parseApiError,
} from "@/lib/apiClient";
import { buildOptionsFromValues, countActiveFilters, matchesOption } from "@/lib/filtering";

const API_URL = import.meta.env.VITE_API_URL ?? "";
const AUTO_REFRESH_MS = 45000;
const REQUESTS_QUERY_KEY = ["spare-part-requests"] as const;

type RequestStatus = "pending" | "approved" | "rejected";

interface SparePartRequest {
  id: string;
  /**
   * null si la solicitud no apunta a un repuesto del inventario o si ese
   * repuesto se eliminó: el `code` se conserva y es lo que se muestra.
   */
  spare_part_id: string | null;
  code: string;
  description: string;
  requested_by: string;
  date: string;
  notes?: string;
  item_type: string;
  target_area: string;
  target_reference?: string;
  status: RequestStatus;
  created_at: string;
}

const EMPTY_REQUESTS: SparePartRequest[] = [];

interface RequestCounts {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

const isRequestStatus = (value: unknown): value is RequestStatus =>
  value === "pending" || value === "approved" || value === "rejected";

const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  pending: "Pendiente",
  approved: "Aprobada",
  rejected: "Rechazada",
};

const buildRequestCounts = (items: SparePartRequest[]): RequestCounts => ({
  total: items.length,
  pending: items.filter((request) => request.status === "pending").length,
  approved: items.filter((request) => request.status === "approved").length,
  rejected: items.filter((request) => request.status === "rejected").length,
});

const toSentenceCase = (value: string): string =>
  value
    .split("_")
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase())
    .join(" ");

const formatItemType = (value?: string): string => {
  if (!value) return "Repuesto";
  if (value === "spare_part") return "Repuesto";
  return toSentenceCase(value);
};

const formatTargetArea = (value?: string): string => {
  if (!value) return "General";
  if (value === "general") return "General";
  return toSentenceCase(value);
};

const formatRequestCode = (value?: string): string => {
  const normalized = value?.trim();
  return normalized ? normalized : "Sin código";
};

const getRequestIdentifier = ({ code, description }: Pick<SparePartRequest, "code" | "description">) =>
  code.trim() || description.trim() || "solicitud";

const normalizeRequest = (payload: unknown): SparePartRequest | null => {
  if (!isRecord(payload)) return null;

  const id = payload.id ?? payload._id;
  if (typeof id !== "string" || !id.trim()) return null;

  const rawStatus = String(payload.status ?? "pending").toLowerCase();
  const status: RequestStatus = isRequestStatus(rawStatus) ? rawStatus : "pending";

  return {
    id,
    spare_part_id:
      typeof payload.spare_part_id === "string" && payload.spare_part_id.trim()
        ? payload.spare_part_id
        : null,
    code: typeof payload.code === "string" ? payload.code : "",
    description: typeof payload.description === "string" ? payload.description : "",
    requested_by:
      typeof payload.requested_by === "string"
        ? payload.requested_by
        : typeof payload.requestedBy === "string"
          ? payload.requestedBy
          : "",
    date: typeof payload.date === "string" ? payload.date : "",
    notes: typeof payload.notes === "string" ? payload.notes : undefined,
    item_type:
      typeof payload.item_type === "string"
        ? payload.item_type
        : typeof payload.itemType === "string"
          ? payload.itemType
          : "spare_part",
    target_area:
      typeof payload.target_area === "string"
        ? payload.target_area
        : typeof payload.targetArea === "string"
          ? payload.targetArea
          : "general",
    target_reference:
      typeof payload.target_reference === "string"
        ? payload.target_reference
        : typeof payload.targetReference === "string"
          ? payload.targetReference
          : undefined,
    status,
    created_at: typeof payload.created_at === "string" ? payload.created_at : "",
  };
};

const toLocalizedDate = (value?: string): string => {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("es-ES");
};

const sortRequestsByCreatedAtDesc = (items: SparePartRequest[]) =>
  [...items].sort((a, b) => {
    const left = Date.parse(a.created_at || a.date || "");
    const right = Date.parse(b.created_at || b.date || "");
    return (Number.isNaN(right) ? 0 : right) - (Number.isNaN(left) ? 0 : left);
  });

export default function SparePartRequests() {
  const { toast } = useToast();
  const authenticatedFetch = useAuthenticatedFetch();
  const queryClient = useQueryClient();
  // Se descargan todas las solicitudes y se filtran aquí, al instante.
  const [statusFilter, setStatusFilter] = useState<"all" | RequestStatus>("all");
  const [itemTypeFilter, setItemTypeFilter] = useState("");
  const [targetAreaFilter, setTargetAreaFilter] = useState("");
  const [selectedRequest, setSelectedRequest] = useState<SparePartRequest | null>(null);
  const [statusUpdateNotes, setStatusUpdateNotes] = useState("");
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isNewRequestModalOpen, setIsNewRequestModalOpen] = useState(false);
  const notifyMutationError = (error: unknown, fallback: string) => {
    if (isSessionExpiredError(error)) return;
    console.error(fallback, error);
    toast({
      title: "Error",
      description:
        error instanceof TypeError
          ? "No se pudo conectar al servidor. Inténtalo de nuevo."
          : error instanceof Error && error.message
            ? error.message
            : fallback,
      variant: "destructive",
    });
  };
  const updateRequestMutation = useMutation({
    mutationFn: async ({
      request,
      newStatus,
      notes,
    }: {
      request: SparePartRequest;
      newStatus: Extract<RequestStatus, "approved" | "rejected">;
      notes: string;
    }) => {
      const response = await authenticatedFetch(
        `${API_URL}/api/v1/spare_part_requests/${encodeURIComponent(request.id)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: newStatus,
            ...(notes ? { notes } : {}),
          }),
        }
      );
      if (!response.ok) {
        throw await parseApiError(response, "No se pudo actualizar el estado de la solicitud.");
      }

      return { request, newStatus };
    },
    onSuccess: async ({ request, newStatus }) => {
      await queryClient.invalidateQueries({ queryKey: REQUESTS_QUERY_KEY });
      const statusText = newStatus === "approved" ? "aprobada" : "rechazada";
      toast({
        title: `Solicitud ${statusText}`,
        description: `La solicitud ${getRequestIdentifier(request)} ha sido ${statusText} correctamente.`,
      });
      setStatusUpdateNotes("");
      setIsDetailModalOpen(false);
    },
    onError: (error) => notifyMutationError(error, "No se pudo actualizar la solicitud."),
  });
  const createRequestMutation = useMutation({
    mutationFn: async ({
      requestData,
      payload,
      normalizedCode,
    }: {
      requestData: SparePartRequestSubmission;
      payload: Record<string, string>;
      normalizedCode: string | undefined;
    }) => {
      const response = await authenticatedFetch(`${API_URL}/api/v1/spare_part_requests/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw await parseApiError(response, "No se pudo crear la solicitud.");
      }

      return { requestData, normalizedCode };
    },
    onSuccess: async ({ requestData, normalizedCode }) => {
      await queryClient.invalidateQueries({ queryKey: REQUESTS_QUERY_KEY });
      toast({
        title: "Solicitud enviada",
        description: `Solicitud ${normalizedCode?.toUpperCase() ?? requestData.description.trim()} creada correctamente.`,
      });
      setIsNewRequestModalOpen(false);
    },
    onError: (error) => notifyMutationError(error, "No se pudo crear la solicitud."),
  });
  const requestsQuery = useQuery({
    queryKey: REQUESTS_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const response = await fetchAllPages(
        authenticatedFetch,
        `${API_URL}/api/v1/spare_part_requests/`,
        { signal }
      );
      if (!response.ok) {
        throw await parseApiError(response, "No se pudieron cargar las solicitudes.");
      }

      const payload: unknown = await response.json();
      const requests = extractItems(payload, ["requests"])
        .map(normalizeRequest)
        .filter((item): item is SparePartRequest => item !== null);
      const uniqueById = Array.from(new Map(requests.map((item) => [item.id, item])).values());

      return sortRequestsByCreatedAtDesc(uniqueById);
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    refetchInterval: () => {
      const hasPendingUiInteraction =
        isNewRequestModalOpen ||
        isDetailModalOpen ||
        createRequestMutation.isPending ||
        updateRequestMutation.isPending;

      return document.visibilityState === "visible" && !hasPendingUiInteraction
        ? AUTO_REFRESH_MS
        : false;
    },
    refetchIntervalInBackground: false,
  });
  const requests = requestsQuery.data ?? EMPTY_REQUESTS;
  const isSubmittingNewRequest = createRequestMutation.isPending;
  const isUpdatingRequest = (requestId: string) =>
    updateRequestMutation.isPending && updateRequestMutation.variables?.request.id === requestId;

  const filterOptions = useMemo(
    () => ({
      itemType: buildOptionsFromValues(requests.map((request) => request.item_type), formatItemType),
      targetArea: buildOptionsFromValues(requests.map((request) => request.target_area), formatTargetArea),
    }),
    [requests]
  );

  // Los contadores de estado respetan tipo y área, pero no el estado elegido.
  const requestsByTypeAndArea = useMemo(
    () =>
      requests.filter(
        (request) =>
          matchesOption(itemTypeFilter, request.item_type) &&
          matchesOption(targetAreaFilter, request.target_area)
      ),
    [itemTypeFilter, requests, targetAreaFilter]
  );

  const requestCounts = useMemo(() => buildRequestCounts(requestsByTypeAndArea), [requestsByTypeAndArea]);

  const visibleRequests = useMemo(
    () =>
      statusFilter === "all"
        ? requestsByTypeAndArea
        : requestsByTypeAndArea.filter((request) => request.status === statusFilter),
    [requestsByTypeAndArea, statusFilter]
  );

  const handleViewDetails = (request: SparePartRequest) => {
    setSelectedRequest(request);
    setStatusUpdateNotes("");
    setIsDetailModalOpen(true);
  };

  const handleStatusChange = (
    request: SparePartRequest,
    newStatus: Extract<RequestStatus, "approved" | "rejected">
  ) => {
    updateRequestMutation.mutate({
      request,
      newStatus,
      notes: statusUpdateNotes.trim(),
    });
  };

  const handleNewRequest = (requestData: SparePartRequestSubmission) => {
    const normalizedCode = requestData.code?.trim();
    const payload = {
      description: requestData.description.trim(),
      requested_by: requestData.requestedBy.trim(),
      date: requestData.date,
      item_type: requestData.itemType.trim() || "spare_part",
      target_area: requestData.targetArea.trim() || "general",
      ...(normalizedCode ? { code: normalizedCode.toUpperCase() } : {}),
      ...(requestData.notes?.trim() ? { notes: requestData.notes.trim() } : {}),
      ...(requestData.targetReference?.trim()
        ? { target_reference: requestData.targetReference.trim() }
        : {}),
    };

    createRequestMutation.mutate({ requestData, payload, normalizedCode });
  };

  const handleClearFilters = () => {
    setItemTypeFilter("");
    setTargetAreaFilter("");
    setStatusFilter("all");
  };

  const columns: Column<SparePartRequest>[] = [
    {
      key: "code",
      header: "Código",
      render: (value: string) => formatRequestCode(value),
      sortValue: (request) => request.code || request.description,
    },
    { key: "description", header: "Descripción" },
    {
      key: "item_type",
      header: "Tipo",
      render: (value: string) => formatItemType(value),
    },
    {
      key: "target_area",
      header: "Área destino",
      render: (_, request) => (
        <TwoLineCell
          primary={formatTargetArea(request.target_area)}
          secondary={request.target_reference}
        />
      ),
    },
    { key: "requested_by", header: "Solicitado por" },
    {
      key: "date",
      header: "Fecha",
      render: (value: string) => toLocalizedDate(value),
      sortValue: (request) => request.date || request.created_at,
    },
    {
      key: "status",
      header: "Estado",
      render: (status: string) => <StatusBadge status={status} />,
    },
    {
      key: "actions",
      header: "Acciones",
      sortable: false,
      render: (_, request) => (
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            onClick={() => handleViewDetails(request)}
            disabled={isUpdatingRequest(request.id)}
            className="h-8 w-8 p-0 border-blue-200 text-blue-600 hover:bg-blue-50"
            title="Ver detalles"
          >
            <Eye className="w-4 h-4" />
          </Button>

          {request.status === "pending" && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleStatusChange(request, "approved")}
                disabled={isUpdatingRequest(request.id)}
                className="h-8 w-8 p-0 border-green-200 text-green-600 hover:bg-green-50"
                title="Aprobar"
              >
                {isUpdatingRequest(request.id) ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle className="w-4 h-4" />
                )}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleStatusChange(request, "rejected")}
                disabled={isUpdatingRequest(request.id)}
                className="h-8 w-8 p-0 border-red-200 text-red-600 hover:bg-red-50"
                title="Rechazar"
              >
                {isUpdatingRequest(request.id) ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <XCircle className="w-4 h-4" />
                )}
              </Button>
            </>
          )}

          {request.status === "approved" && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 bg-green-50 border border-green-200 rounded px-2 py-1">
              <CheckCircle className="w-3 h-3" />
              Aprobada
            </span>
          )}

          {request.status === "rejected" && (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">
              <XCircle className="w-3 h-3" />
              Rechazada
            </span>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold text-primary-900">Solicitudes de Insumos</h1>
          <p className="text-gray-600 mt-1">Gestiona solicitudes de repuestos y otros insumos esenciales.</p>
          <p className="text-xs text-gray-500 mt-1">Actualización automática cada 45 segundos.</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={() => void requestsQuery.refetch()}
            disabled={requestsQuery.isFetching}
            className="border-primary-200 text-primary hover:bg-primary-50"
            aria-label="Actualizar"
            title="Actualizar"
          >
            <RefreshCw className={`h-4 w-4 ${requestsQuery.isFetching ? "animate-spin" : ""}`} />
          </Button>
          <Button
            onClick={() => setIsNewRequestModalOpen(true)}
            disabled={isSubmittingNewRequest}
            className="flex items-center gap-2 bg-primary hover:bg-primary/90 text-white px-5 py-2.5 font-medium shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Nueva Solicitud
          </Button>
        </div>
      </div>

      {requestsQuery.isError ? (
        <Alert variant="destructive">
          <AlertDescription>
            {requestsQuery.error instanceof Error
              ? requestsQuery.error.message
              : "No se pudieron actualizar las solicitudes."}{" "}
            Usa "Actualizar" para volver a intentarlo.
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Resumen de estado */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="border-yellow-200 bg-yellow-50">
          <CardContent className="flex items-center gap-4 p-4">
            <div className="rounded-full bg-yellow-100 p-2">
              <Clock className="w-5 h-5 text-yellow-700" />
            </div>
            <div>
              <p className="text-2xl font-bold text-yellow-800">{requestCounts.pending}</p>
              <p className="text-sm text-yellow-700 font-medium">Pendientes</p>
            </div>
          </CardContent>
        </Card>

        <Card className="border-green-200 bg-green-50">
          <CardContent className="flex items-center gap-4 p-4">
            <div className="rounded-full bg-green-100 p-2">
              <CheckCircle className="w-5 h-5 text-green-700" />
            </div>
            <div>
              <p className="text-2xl font-bold text-green-800">{requestCounts.approved}</p>
              <p className="text-sm text-green-700 font-medium">Aprobadas</p>
            </div>
          </CardContent>
        </Card>

        <Card className="border-red-200 bg-red-50">
          <CardContent className="flex items-center gap-4 p-4">
            <div className="rounded-full bg-red-100 p-2">
              <XCircle className="w-5 h-5 text-red-700" />
            </div>
            <div>
              <p className="text-2xl font-bold text-red-800">{requestCounts.rejected}</p>
              <p className="text-sm text-red-700 font-medium">Rechazadas</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <FilterPanel
        title="Filtros"
        activeCount={countActiveFilters([itemTypeFilter, targetAreaFilter, statusFilter])}
        onClear={handleClearFilters}
        gridClassName="xl:grid-cols-3"
        footer={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={statusFilter === "all" ? "default" : "outline"}
              onClick={() => setStatusFilter("all")}
              className="h-8"
            >
              Todas ({requestCounts.total})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "pending" ? "default" : "outline"}
              onClick={() => setStatusFilter("pending")}
              className="h-8"
            >
              Pendientes ({requestCounts.pending})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "approved" ? "default" : "outline"}
              onClick={() => setStatusFilter("approved")}
              className="h-8"
            >
              Aprobadas ({requestCounts.approved})
            </Button>
            <Button
              size="sm"
              variant={statusFilter === "rejected" ? "default" : "outline"}
              onClick={() => setStatusFilter("rejected")}
              className="h-8"
            >
              Rechazadas ({requestCounts.rejected})
            </Button>
          </div>
        }
      >
        <FilterSelect
          id="itemTypeFilter"
          label="Tipo de item"
          value={itemTypeFilter}
          onChange={setItemTypeFilter}
          options={filterOptions.itemType}
        />
        <FilterSelect
          id="targetAreaFilter"
          label="Área destino"
          value={targetAreaFilter}
          onChange={setTargetAreaFilter}
          options={filterOptions.targetArea}
          allLabel="Todas"
        />
      </FilterPanel>

      {/* Tabla */}
      <DataTable
        data={visibleRequests}
        columns={columns}
        title=""
        searchFields={[
          "code",
          "description",
          "requested_by",
          "notes",
          "status",
          "date",
          "item_type",
          "target_area",
          "target_reference",
        ]}
        searchAccessor={(request) =>
          [
            formatItemType(request.item_type),
            formatTargetArea(request.target_area),
            REQUEST_STATUS_LABELS[request.status],
          ].join(" ")
        }
        searchPlaceholder="Buscar por código, descripción, solicitante, tipo o área..."
        defaultSort={{ key: "date", direction: "desc" }}
        initialPageSize={20}
        hideAddButton={true}
        isLoading={requestsQuery.isLoading}
      />

      {/* Modal detalle */}
      <Dialog open={isDetailModalOpen} onOpenChange={setIsDetailModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Detalles de la Solicitud</DialogTitle>
          </DialogHeader>
          {selectedRequest && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-bold text-lg text-primary-900">{formatRequestCode(selectedRequest.code)}</span>
                <StatusBadge status={selectedRequest.status} />
              </div>

              <div className="grid grid-cols-1 gap-3 text-sm">
                <div>
                  <span className="font-medium text-gray-700">Descripción:</span>
                  <p className="text-gray-600 mt-0.5">{selectedRequest.description}</p>
                </div>
                <div>
                  <span className="font-medium text-gray-700">Solicitado por:</span>
                  <p className="text-gray-600 mt-0.5">{selectedRequest.requested_by}</p>
                </div>
                <div>
                  <span className="font-medium text-gray-700">Tipo:</span>
                  <p className="text-gray-600 mt-0.5">{formatItemType(selectedRequest.item_type)}</p>
                </div>
                <div>
                  <span className="font-medium text-gray-700">Área destino:</span>
                  <p className="text-gray-600 mt-0.5">{formatTargetArea(selectedRequest.target_area)}</p>
                </div>
                {selectedRequest.target_reference && (
                  <div>
                    <span className="font-medium text-gray-700">Referencia destino:</span>
                    <p className="text-gray-600 mt-0.5">{selectedRequest.target_reference}</p>
                  </div>
                )}
                <div>
                  <span className="font-medium text-gray-700">Fecha:</span>
                  <p className="text-gray-600 mt-0.5">{toLocalizedDate(selectedRequest.date)}</p>
                </div>
                {selectedRequest.notes && (
                  <div>
                    <span className="font-medium text-gray-700">Notas:</span>
                    <p className="text-gray-600 bg-gray-50 p-3 rounded-lg mt-0.5">
                      {selectedRequest.notes}
                    </p>
                  </div>
                )}
              </div>

              {selectedRequest.status === "pending" && (
                <div className="space-y-3 pt-4 border-t">
                  <div>
                    <span className="font-medium text-gray-700">Nota de resolución (opcional):</span>
                    <Textarea
                      value={statusUpdateNotes}
                      onChange={(event) => setStatusUpdateNotes(event.target.value)}
                      placeholder="Agrega una nota para aprobar o rechazar esta solicitud."
                      rows={3}
                      className="mt-1"
                    />
                  </div>

                  <div className="flex gap-3">
                    <Button
                      onClick={() => handleStatusChange(selectedRequest, "approved")}
                      disabled={isUpdatingRequest(selectedRequest.id)}
                      className="flex-1 bg-green-600 hover:bg-green-700 text-white"
                    >
                      {isUpdatingRequest(selectedRequest.id) ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <CheckCircle className="w-4 h-4 mr-2" />
                      )}
                      {isUpdatingRequest(selectedRequest.id) ? "Procesando..." : "Aprobar"}
                    </Button>
                    <Button
                      onClick={() => handleStatusChange(selectedRequest, "rejected")}
                      disabled={isUpdatingRequest(selectedRequest.id)}
                      variant="outline"
                      className="flex-1 border-red-200 text-red-600 hover:bg-red-50"
                    >
                      {isUpdatingRequest(selectedRequest.id) ? (
                        <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      ) : (
                        <XCircle className="w-4 h-4 mr-2" />
                      )}
                      {isUpdatingRequest(selectedRequest.id) ? "Procesando..." : "Rechazar"}
                    </Button>
                  </div>
                </div>
              )}

              {selectedRequest.status === "approved" && (
                <div className="pt-4 border-t">
                  <div className="flex items-center gap-2 text-green-700 bg-green-50 border border-green-200 rounded-lg p-3">
                    <CheckCircle className="w-5 h-5 shrink-0" />
                    <span className="font-medium">Esta solicitud fue aprobada.</span>
                  </div>
                </div>
              )}

              {selectedRequest.status === "rejected" && (
                <div className="pt-4 border-t">
                  <div className="flex items-center gap-2 text-red-700 bg-red-50 border border-red-200 rounded-lg p-3">
                    <XCircle className="w-5 h-5 shrink-0" />
                    <span className="font-medium">Esta solicitud fue rechazada.</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal nueva solicitud */}
      <FormModal
        isOpen={isNewRequestModalOpen}
        onClose={() => setIsNewRequestModalOpen(false)}
        title="Nueva Solicitud de Insumo"
      >
        <SparePartRequestForm
          onSubmit={handleNewRequest}
          onCancel={() => setIsNewRequestModalOpen(false)}
          isSubmitting={isSubmittingNewRequest}
        />
      </FormModal>
    </div>
  );
}
