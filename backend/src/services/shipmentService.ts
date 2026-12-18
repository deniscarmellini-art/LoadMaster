import type {
  ShipmentInput,
  ShipmentUpdate,
  ShipmentRepository,
} from "../repositories/shipmentRepository.js";
import type { LoadingService } from "./loadingService.js";
import { ApiError } from "../utils/apiError.js";
export class ShipmentService {
  constructor(
    private readonly repo: ShipmentRepository,
    private readonly loading: LoadingService,
  ) {}
  list() {
    return this.repo.list();
  }
  create(input: ShipmentInput) {
    this.validate(input);
    this.validateDeliveryAddress(input.deliveryAddress);
    try {
      this.repo.validateTransportDetail(input);
      return this.repo.create(input);
    } catch (e) {
      return this.conflict(e);
    }
  }
  update(id: string, input: ShipmentUpdate) {
    if ("commessa" in input) {
      this.validate(input);
      const previous=this.repo.find(id,false);
      if(previous)this.validateDeliveryAddress(input.deliveryAddress===undefined?previous.deliveryAddress:input.deliveryAddress);
      if (typeof input.expectedUpdatedAt !== "string" || !input.expectedUpdatedAt.trim())
        throw new ApiError(400,"VALIDATION_ERROR","Revisione pianificazione obbligatoria");
    } else {
      const date = input.plannedDepartureDate;
      if (typeof date !== "string" || Object.keys(input).some(key=>key!=="plannedDepartureDate"&&key!=="expectedUpdatedAt") || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)
        throw new ApiError(400,"VALIDATION_ERROR","Data prevista non valida");
    }
    try {
      if ("commessa" in input) this.repo.validateTransportDetail(input, this.repo.find(id, false));
      const value = this.repo.update(id, input);
      if (!value)
        throw new ApiError(404, "RESOURCE_NOT_FOUND", "Spedizione non trovata");
      return value;
    } catch (e) {
      return this.conflict(e);
    }
  }
  link(id: string, loadId: string) {
    try {
      const value = this.repo.link(id, loadId);
      if (!value)
        throw new ApiError(404, "RESOURCE_NOT_FOUND", "Spedizione non trovata");
      return value;
    } catch (e) {
      return this.conflict(e);
    }
  }
  depart(id: string, input: { carrierId?: string; operatorId?: string } = {}) {
    const plan = this.repo.find(id);
    if (!plan)
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Spedizione non trovata");
    if (plan.shipmentStatus !== "PRONTA")
      throw new ApiError(409, "INVALID_STATUS", "La spedizione non è pronta");
    if(!plan.loadId&&this.loading.requiresDefinitiveDdt)throw new ApiError(409,"DDT_VALID_REQUIRED","Collegare un carico con DDT definitivo valido prima di confermare la partenza.");
    if (!plan.loadId && !plan.transportType)
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Tipo trasporto obbligatorio",
      );
    if (
      !plan.loadId && plan.transportType === "BILICO_ESSEPI" &&
      !input.carrierId &&
      !plan.carrierId
    )
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Trasportatore obbligatorio per la partenza del Bilico Essepi",
      );
    const now = new Date().toISOString();
    if (plan.loadId) {
      const session = this.loading
        .list()
        .find((item) => item.loadId === plan.loadId);
      if (!session)
        throw new ApiError(
          409,
          "LOADING_SESSION_NOT_FOUND",
          "Sessione di carico non trovata",
        );
      if(!session.transportMode)throw new ApiError(400,"VALIDATION_ERROR","Salvare la modalità effettiva in Carico camion prima della partenza");
      this.loading.ship(session.id,{...(input.carrierId?{carrierId:input.carrierId}:{}),...(input.operatorId?{operatorId:input.operatorId}:{})});
      // The loading transaction records the real departure on the linked plan.
      // Do not overwrite it in a second, independently committed operation.
      return this.repo.find(id)!;
    }
    return this.repo.depart(id, now, input.carrierId)!;
  }
  delete(id: string) {
    const current = this.repo.find(id);
    if (!current)
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Spedizione non trovata");
    if (!current.persisted)
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Pianificazione non trovata");
    if(current.actualDepartureDate||current.operationalStatus==="SPEDITO"||current.shipmentStatus==="IN_VIAGGIO"||current.shipmentStatus==="CONCLUSA")
      throw new ApiError(409,"SHIPMENT_CONSOLIDATED","La spedizione non può essere eliminata perché è già partita o consolidata");
    try {
      if (!this.repo.delete(id))throw new ApiError(409, "RESOURCE_IN_USE", "Spedizione non eliminabile");
    } catch(error) {
      if(error instanceof Error&&error.message==="SHIPMENT_CONSOLIDATED")throw new ApiError(409,"SHIPMENT_CONSOLIDATED","La spedizione è già partita o consolidata");
      throw error;
    }
    return { success: true };
  }
  private validateDeliveryAddress(value: unknown) {
    if(typeof value!=="string"||!value.trim())throw new ApiError(400,"VALIDATION_ERROR","L'indirizzo di consegna è obbligatorio per l'emissione del DDT.");
  }
  private validate(input: ShipmentInput) {
    if (!input.commessa?.trim() || !input.cliente?.trim())
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Commessa e cliente sono obbligatori",
      );
    if (!input.transportType)
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Tipo trasporto obbligatorio",
      );
    if(input.transportType==="BILICO_ESSEPI"&&input.transportDetailId&&input.plannedCarrierId&&input.transportDetailId!==input.plannedCarrierId)
      throw new ApiError(400,"VALIDATION_ERROR","Dettaglio trasporto incoerente");
    if (input.plannedCarrierId && (typeof input.plannedCarrierId !== "string" || !["BILICO_ESSEPI","TERZI_PER_ESSEPI"].includes(input.transportType??"")))
      throw new ApiError(400, "VALIDATION_ERROR", "Trasportatore consentito solo per Bilico Essepi o Terzi per Essepi");
    if(input.vehicleTypeId && input.transportType!=="TERZI_PER_ESSEPI") throw new ApiError(400,"VALIDATION_ERROR","Tipo mezzo indipendente consentito per Terzi per Essepi");
    if (input.trailerId || input.carrierId)
      throw new ApiError(
        400,
        "VALIDATION_ERROR",
        "Il mezzo specifico viene assegnato successivamente dalla gestione Trasporti",
      );
  }
  private conflict(error: unknown): never {
    if (error instanceof ApiError) throw error;
    if (error instanceof Error && error.message === "SHIPMENT_ALREADY_LINKED") throw new ApiError(409,"SHIPMENT_ALREADY_LINKED","La pianificazione è già collegata a un altro carico");
    if(error instanceof Error&&error.message==="INVALID_CUSTOMER")throw new ApiError(400,"VALIDATION_ERROR","Cliente anagrafico non disponibile");
    if (error instanceof Error && error.message === "SHIPMENT_STALE") throw new ApiError(409,"SHIPMENT_STALE","Questa pianificazione è stata modificata da un'altra postazione. Ricarica i dati prima di salvarla nuovamente.");
    if (error instanceof Error && error.message === "INVALID_TRANSPORT_DETAIL") throw new ApiError(400,"VALIDATION_ERROR","Dettaglio della modalità di trasporto non disponibile o incoerente");
    if (error instanceof Error && error.message === "SHIPMENT_CONSOLIDATED") throw new ApiError(409,"SHIPMENT_CONSOLIDATED","Spedizione già partita o consolidata");
    if (error instanceof Error && error.message === "SHIPMENT_DUPLICATE")
      throw new ApiError(
        409,
        "SHIPMENT_DUPLICATE",
        "Esiste già una spedizione per questo carico",
      );
    if (error instanceof Error && error.message === "TRAILER_NOT_AVAILABLE")
      throw new ApiError(
        409,
        "TRAILER_NOT_AVAILABLE",
        "Rimorchio non disponibile",
      );
    if (error instanceof Error && error.message === "LOAD_NOT_FOUND")
      throw new ApiError(404, "RESOURCE_NOT_FOUND", "Carico non trovato");
    throw error;
  }
}
