import type { DatabaseSync } from "node:sqlite";
import { recognizeCustomer } from "./customerRecognition.js";
import { reconcileAllOperationalLoadStatuses } from "./operationalLoadStatus.js";

export type ShipmentStatus =
  "DA_PIANIFICARE" | "PIANIFICATA" | "PRONTA" | "IN_VIAGGIO" | "CONCLUSA";
export type ShipmentTransportType = "BILICO_ESSEPI" | "RITIRA_CLIENTE" | "TERZI_PER_ESSEPI";
export interface ShipmentInput {
  orderReference?: string | null;
  deliveryAddress?: string | null;
  customerId?: string | null;
  loadId?: string | null;
  commessa: string;
  cliente: string;
  camion?: string | null;
  plannedLoadingDate?: string | null;
  plannedDepartureDate?: string | null;
  transportType?: ShipmentTransportType | null;
  vehicleTypeId?: string | null;
  transportDetailId?: string | null;
  trailerId?: string | null;
  carrierId?: string | null;
  plannedCarrierId?: string | null;
  notes?: string | null;
}
export interface ShipmentDateUpdate { plannedDepartureDate: string; expectedUpdatedAt: string }
export type ShipmentUpdate = (ShipmentInput & { expectedUpdatedAt?: string }) | ShipmentDateUpdate;
export interface ShipmentRecord {
  id: string;
  persisted: boolean;
  loadId: string | null;
  commessa: string;
  cliente: string;
  orderReference: string | null;
  deliveryAddress: string | null;
  customerId: string | null;
  camion: string | null;
  plannedLoadingDate: string | null;
  plannedDepartureDate: string | null;
  originalPlannedDepartureDate: string | null;
  plannedDepartureDateChangedAt: string | null;
  actualDepartureDate: string | null;
  transportType: ShipmentTransportType | null;
  transportDetailId: string | null;
  transportDetailLabel: string | null;
  vehicleTypeId: string | null;
  trailerId: string | null;
  carrierId: string | null;
  plannedCarrierId: string | null;
  notes: string | null;
  shipmentStatus: ShipmentStatus;
  operationalStatus: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}
const nullable = (r: Record<string, unknown>, k: string) =>
  typeof r[k] === "string" ? (r[k] as string) : null;
const norm = (v: string) =>
  v
    .trim()
    .toLocaleUpperCase("it-IT")
    .replace(/[\s-]+/g, "");
export class ShipmentRepository {
  constructor(private readonly db: DatabaseSync, private readonly autoRecognizeCustomer = false) {}
  private customerFor(input: Pick<ShipmentInput,"loadId"|"cliente"|"customerId">, previousId: string | null = null): string | null {
    if (!this.autoRecognizeCustomer) return input.customerId === undefined ? previousId : input.customerId || null;
    if (input.customerId) return input.customerId; // Explicit manual selection takes priority over recognition.
    if (previousId) return previousId; // Never erase or replace an existing association automatically.
    // The planning form sends null until explicit confirmation; schema coercion may produce "".
    // Legacy callers omitting customerId retain their existing recognition behaviour.
    if (input.customerId !== undefined) return null;
    const load = input.loadId ? this.db.prepare("SELECT cliente FROM Loads WHERE id=?").get(input.loadId) : undefined;
    return recognizeCustomer(this.db, load ? String(load.cliente) : input.cliente).customerId;
  }
  list(reconcile = true): ShipmentRecord[] {
    if (reconcile) reconcileAllOperationalLoadStatuses(this.db);
    const plans = this.db
      .prepare(
        `SELECT p.*,COALESCE(p.actualDepartureDate,s.shippedAt) resolvedActualDepartureDate,
          COALESCE(l.commessa,p.manualCommessa) commessa,
          COALESCE(l.cliente,p.manualCliente) cliente,
          COALESCE(l.camion,p.manualCarico) camion,
          l.stato operationalStatus,
          COALESCE((
            SELECT a.trailerId FROM TransportAssignments a
            WHERE a.releasedAt IS NULL AND (
              (p.loadId IS NOT NULL AND a.loadId=p.loadId) OR
              (p.trailerId IS NOT NULL AND a.trailerId=p.trailerId) OR
              (p.loadId IS NULL AND a.source='MANUAL'
                AND UPPER(TRIM(a.manualCommessa))=UPPER(TRIM(p.manualCommessa))
                AND UPPER(REPLACE(REPLACE(TRIM(COALESCE(a.manualCarico,'')),' ',''),'-',''))=
                    UPPER(REPLACE(REPLACE(TRIM(COALESCE(p.manualCarico,'')),' ',''),'-','')))
            ) ORDER BY a.assignedAt DESC LIMIT 1
          ),p.trailerId,(
            SELECT s.trailerId FROM LoadingSessions s
            WHERE s.loadId=p.loadId
          )) resolvedTrailerId,
          (SELECT a.stato FROM TransportAssignments a
            WHERE a.releasedAt IS NULL AND (
              (p.loadId IS NOT NULL AND a.loadId=p.loadId) OR
              (p.trailerId IS NOT NULL AND a.trailerId=p.trailerId) OR
              (p.loadId IS NULL AND a.source='MANUAL'
                AND UPPER(TRIM(a.manualCommessa))=UPPER(TRIM(p.manualCommessa))
                AND UPPER(REPLACE(REPLACE(TRIM(COALESCE(a.manualCarico,'')),' ',''),'-',''))=
                    UPPER(REPLACE(REPLACE(TRIM(COALESCE(p.manualCarico,'')),' ',''),'-','')))
            ) ORDER BY a.assignedAt DESC LIMIT 1) assignmentStatus
        FROM ShipmentPlans p
        LEFT JOIN Loads l ON l.id=p.loadId
        LEFT JOIN LoadingSessions s ON s.loadId=l.id AND s.stato='SPEDITO'
        ORDER BY COALESCE(p.plannedDepartureDate,'9999-12-31'),commessa,camion`,
      )
      .all()
      .map((v) => this.map(v, true));
    const plannedLoads = new Set(plans.map((p) => p.loadId).filter(Boolean));
    // Include departed loads without inventing or persisting a ShipmentPlan.
    // The existing load projection remains unique and uses recorded session data.
    const virtual = this.db
      .prepare(
        `SELECT l.id loadId,l.commessa,l.cliente,l.camion,l.riferimentoOrdine orderReference,l.stato operationalStatus,
          l.createdAt,l.updatedAt,s.shippedAt actualDepartureDate,
          s.transportMode,s.transportDetailId,s.transportDetailLabel,s.carrierId,
          (SELECT a.trailerId FROM TransportAssignments a
            WHERE a.loadId=l.id AND a.releasedAt IS NULL
            ORDER BY a.assignedAt DESC LIMIT 1) resolvedTrailerId,
          (SELECT a.stato FROM TransportAssignments a
            WHERE a.loadId=l.id AND a.releasedAt IS NULL
            ORDER BY a.assignedAt DESC LIMIT 1) assignmentStatus
        FROM Loads l
        LEFT JOIN LoadingSessions s ON s.loadId=l.id AND s.stato='SPEDITO'
        ORDER BY l.commessa,l.camion`,
      )
      .all()
      .filter(
        (v) => !plannedLoads.has(String((v as Record<string, unknown>).loadId)),
      )
      .map((v) => this.map(v, false));
    return [...plans, ...virtual];
  }
  find(id: string, reconcile = true): ShipmentRecord | null {
    return this.list(reconcile).find((x) => x.id === id) ?? null;
  }
  validateTransportDetail(input: ShipmentInput, previousPlan?: ShipmentRecord | null): void {
    if(input.customerId&&!this.db.prepare("SELECT 1 FROM Customers WHERE id=?").get(input.customerId))throw new Error("INVALID_CUSTOMER");
    const detailId=this.detailId(input);
    for (const [id,table,saved] of [[input.plannedCarrierId,"Carriers",previousPlan?.plannedCarrierId],[input.vehicleTypeId,"ClientVehicleTypes",previousPlan?.vehicleTypeId]] as const) {
      if (!id) continue;
      const row=this.db.prepare(`SELECT active FROM ${table} WHERE id=?`).get(id) as {active:number}|undefined;
      if (!row || (!row.active && id!==saved)) throw new Error("INVALID_TRANSPORT_DETAIL");
    }
    if (!detailId) return;
    const table=input.transportType==="BILICO_ESSEPI"?"Carriers":input.transportType==="RITIRA_CLIENTE"?"ClientVehicleTypes":"ThirdPartyTransportModes";
    const detail=this.db.prepare(`SELECT active FROM ${table} WHERE id=?`).get(detailId) as {active:number}|undefined;
    if(!detail||(!detail.active&&detailId!==previousPlan?.transportDetailId))throw new Error("INVALID_TRANSPORT_DETAIL");
  }
  private detailLabel(input:ShipmentInput):string|null {
    const detailId=this.detailId(input);
    if(!detailId)return null;
    const table=input.transportType==="BILICO_ESSEPI"?"Carriers":input.transportType==="RITIRA_CLIENTE"?"ClientVehicleTypes":"ThirdPartyTransportModes";
    const row=this.db.prepare(`SELECT name FROM ${table} WHERE id=?`).get(detailId) as {name:string}|undefined;
    return row?.name??null;
  }
  private detailId(input:ShipmentInput):string|null {
    const value=input.transportDetailId??(input.transportType==="BILICO_ESSEPI"?input.plannedCarrierId:null);
    return typeof value==="string"&&value.trim()?value.trim():null;
  }
  assertNotDeparted(id: string, reconcile = true): void {
    const plan = this.find(id, reconcile);
    if (!plan) return;
    const session = plan.loadId && this.db.prepare("SELECT 1 FROM LoadingSessions WHERE loadId=? AND (shippedAt IS NOT NULL OR stato='SPEDITO')").get(plan.loadId);
    const departureEvent = plan.loadId && this.db.prepare("SELECT 1 FROM OperationalEvents WHERE loadId=? AND type='PARTENZA_CONFERMATA'").get(plan.loadId);
    const movement = this.db.prepare("SELECT 1 FROM TransportAssignments WHERE ((loadId IS NOT NULL AND loadId=?) OR (source='MANUAL' AND UPPER(TRIM(manualCommessa))=UPPER(TRIM(?)) AND UPPER(REPLACE(REPLACE(TRIM(COALESCE(manualCarico,'')),' ',''),'-',''))=?)) AND (departedAt IS NOT NULL OR availableFrom IS NOT NULL OR stato='IN_VIAGGIO')").get(plan.loadId,plan.commessa,norm(plan.camion??""));
    if (plan.actualDepartureDate || plan.operationalStatus === "SPEDITO" || plan.shipmentStatus === "IN_VIAGGIO" || plan.shipmentStatus === "CONCLUSA" || session || movement || departureEvent)
      throw new Error("SHIPMENT_CONSOLIDATED");
  }
  create(input: ShipmentInput): ShipmentRecord {
    const now = new Date().toISOString(),
      id = crypto.randomUUID();
    this.transaction(() => {
      this.assertUnique(input);
      if (this.autoRecognizeCustomer) input = {...input, customerId: this.customerFor(input)};
      this.db
        .prepare(
          "INSERT INTO ShipmentPlans(id,loadId,manualCommessa,manualCliente,manualCarico,plannedLoadingDate,plannedDepartureDate,originalPlannedDepartureDate,plannedDepartureDateChangedAt,transportType,transportMode,transportDetailId,transportDetailLabel,trailerId,carrierId,plannedCarrierId,notes,createdAt,updatedAt,orderReference,deliveryAddress,vehicleTypeId,customerId)VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          id,
          input.loadId || null,
          input.loadId ? null : input.commessa.trim(),
          input.loadId ? null : input.cliente.trim(),
          input.loadId ? null : input.camion?.trim() || null,
          input.plannedLoadingDate || null,
          input.plannedDepartureDate || null,
          input.plannedDepartureDate || null,
          null,
          input.transportType==="BILICO_ESSEPI"?"BILICO_ESSEPI":input.transportType==="RITIRA_CLIENTE"?"TRASPORTATORE_ESTERNO":null,
          input.transportType || null,
          this.detailId(input),
          this.detailLabel(input),
          input.trailerId || null,
          input.carrierId || null,
          input.transportType==="BILICO_ESSEPI"?this.detailId(input):input.transportType==="TERZI_PER_ESSEPI"?input.plannedCarrierId||null:null,
          input.notes?.trim() || null,
          now,
          now,
          input.orderReference === undefined
            ? ((input.loadId ? this.db.prepare("SELECT riferimentoOrdine FROM Loads WHERE id=?").get(input.loadId) as {riferimentoOrdine:string}|undefined : undefined)?.riferimentoOrdine?.trim() || null)
            : input.orderReference?.trim() || null,
          input.deliveryAddress?.trim() || null,
          input.vehicleTypeId || null,
          input.customerId || null,
        );
      this.audit(input.loadId,"SHIPMENT_PLAN_CREATED",{id,...input,planningAuditVersion:1});
    });
    return this.find(id)!;
  }
  update(id: string, input: ShipmentUpdate): ShipmentRecord | null {
    return this.transaction(() => {
    const old = this.find(id, false);
    if (!old || !old.persisted) return null;
    this.assertNotDeparted(id, false);
    if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== old.updatedAt) throw new Error("SHIPMENT_STALE");
    const now = new Date(Math.max(Date.now(), Date.parse(old.updatedAt ?? "") + 1 || 0)).toISOString();
    const nextPlannedDepartureDate = input.plannedDepartureDate || null;
    const hadOriginalDepartureDate = Boolean(
      old.originalPlannedDepartureDate ?? old.plannedDepartureDate,
    );
    const originalPlannedDepartureDate =
      old.originalPlannedDepartureDate ??
      old.plannedDepartureDate ??
      nextPlannedDepartureDate;
    const plannedDepartureDateChangedAt =
      nextPlannedDepartureDate !== old.plannedDepartureDate &&
      hadOriginalDepartureDate
        ? now
        : old.plannedDepartureDateChangedAt;
    if (!("commessa" in input)) {
      const customerId = this.customerFor({loadId:old.loadId,cliente:old.cliente}, old.customerId);
      if (nextPlannedDepartureDate === old.plannedDepartureDate && customerId === old.customerId) return old;
      this.db.prepare("UPDATE ShipmentPlans SET plannedDepartureDate=?,originalPlannedDepartureDate=?,plannedDepartureDateChangedAt=?,customerId=?,updatedAt=? WHERE id=?").run(nextPlannedDepartureDate, originalPlannedDepartureDate, plannedDepartureDateChangedAt, customerId, now, id);
      this.audit(old.loadId, "SHIPMENT_PLAN_UPDATED", {before:old,after:{plannedDepartureDate:nextPlannedDepartureDate,...(this.autoRecognizeCustomer?{customerId}:{})}}, now);
    } else {
      this.assertUnique(input, id);
      if (this.autoRecognizeCustomer) input = {...input, customerId: this.customerFor(input, old.customerId)};
      this.db
        .prepare(
          "UPDATE ShipmentPlans SET loadId=?,manualCommessa=?,manualCliente=?,manualCarico=?,plannedLoadingDate=?,plannedDepartureDate=?,originalPlannedDepartureDate=?,plannedDepartureDateChangedAt=?,transportType=?,transportMode=?,transportDetailId=?,transportDetailLabel=?,plannedCarrierId=?,notes=?,updatedAt=?,orderReference=?,deliveryAddress=?,vehicleTypeId=?,customerId=? WHERE id=?",
        )
        .run(
          input.loadId || null,
          input.loadId ? null : input.commessa.trim(),
          input.loadId ? null : input.cliente.trim(),
          input.loadId ? null : input.camion?.trim() || null,
          input.plannedLoadingDate || null,
          nextPlannedDepartureDate,
          originalPlannedDepartureDate,
          plannedDepartureDateChangedAt,
          input.transportType==="BILICO_ESSEPI"?"BILICO_ESSEPI":input.transportType==="RITIRA_CLIENTE"?"TRASPORTATORE_ESTERNO":null,
          input.transportType || null,
          this.detailId(input),
          this.detailLabel(input),
          input.transportType==="BILICO_ESSEPI"?this.detailId(input):input.transportType==="TERZI_PER_ESSEPI"?(input.plannedCarrierId===undefined && old.transportType===input.transportType ? old.plannedCarrierId : input.plannedCarrierId||null):null,
          input.notes?.trim() || null,
          now,
          input.orderReference === undefined ? old.orderReference : input.orderReference?.trim() || null,
          input.deliveryAddress === undefined ? old.deliveryAddress : input.deliveryAddress?.trim() || null,
          input.transportType!=="TERZI_PER_ESSEPI" ? null : input.vehicleTypeId === undefined && old.transportType===input.transportType ? old.vehicleTypeId : input.vehicleTypeId || null,
          input.customerId===undefined ? old.customerId : input.customerId || null,
          id,
        );
      this.audit(old.loadId, "SHIPMENT_PLAN_UPDATED", {before:old,after:input}, now);
    }
    return this.find(id, false);
    });
  }
  link(id: string, loadId: string): ShipmentRecord | null {
    return this.transaction(() => {
      const old = this.find(id, false);
      if (!old || !old.persisted) return null;
      // Confirmations are idempotent; an existing relationship is never replaced.
      if (old.loadId === loadId) return old;
      if (old.loadId) throw new Error("SHIPMENT_ALREADY_LINKED");
      this.assertNotDeparted(id, false);
      const load = this.db.prepare("SELECT commessa,cliente,camion,stato FROM Loads WHERE id=?").get(loadId) as
        {commessa:string;cliente:string;camion:string;stato:string} | undefined;
      if (!load) throw new Error("LOAD_NOT_FOUND");
      const departed = this.db.prepare(`SELECT 1 FROM LoadingSessions WHERE loadId=? AND (stato='SPEDITO' OR shippedAt IS NOT NULL)
        UNION ALL SELECT 1 FROM OperationalEvents WHERE loadId=? AND type='PARTENZA_CONFERMATA'
        UNION ALL SELECT 1 FROM TransportAssignments WHERE loadId=? AND (departedAt IS NOT NULL OR availableFrom IS NOT NULL OR stato='IN_VIAGGIO')`).get(loadId,loadId,loadId);
      if (load.stato === "SPEDITO" || departed) throw new Error("SHIPMENT_CONSOLIDATED");
      this.assertUnique({...old,loadId,commessa:load.commessa,cliente:load.cliente,camion:load.camion},id);
      const customerId = this.customerFor({loadId,cliente:load.cliente}, old.customerId);
      this.db.prepare("UPDATE ShipmentPlans SET loadId=?,manualCommessa=NULL,manualCliente=NULL,manualCarico=NULL,customerId=?,updatedAt=? WHERE id=?")
        .run(loadId,customerId,new Date().toISOString(),id);
      return this.find(id, false);
    });
  }
  depart(id: string, at: string, carrierId?: string): ShipmentRecord | null {
    const current = this.find(id);
    if (!current || !current.persisted) return null;
    this.db
      .prepare(
        "UPDATE ShipmentPlans SET actualDepartureDate=?,carrierId=COALESCE(?,carrierId),updatedAt=? WHERE id=?",
      )
      .run(at, carrierId ?? null, at, id);
    return this.find(id);
  }
  delete(id: string): boolean {
    const old = this.find(id);
    if (!old || !old.persisted) return false;
    return this.transaction(() => {
      const assignments=this.db.prepare("SELECT id,loadingSessionId,stato,departedAt,availableFrom FROM TransportAssignments WHERE (loadId IS NOT NULL AND loadId=?) OR (source='MANUAL' AND UPPER(TRIM(manualCommessa))=UPPER(TRIM(?)) AND UPPER(REPLACE(REPLACE(TRIM(COALESCE(manualCarico,'')),' ',''),'-',''))=?)").all(old.loadId,old.commessa,norm(old.camion??"")) as Array<{id:string;loadingSessionId:string|null;stato:string;departedAt:string|null;availableFrom:string|null}>;
      const departedSession=old.loadId&&this.db.prepare("SELECT 1 FROM LoadingSessions WHERE loadId=? AND (shippedAt IS NOT NULL OR stato='SPEDITO')").get(old.loadId);
      const departureEvent=old.loadId&&this.db.prepare("SELECT 1 FROM OperationalEvents WHERE loadId=? AND type='PARTENZA_CONFERMATA'").get(old.loadId);
      if(old.actualDepartureDate||old.operationalStatus==="SPEDITO"||departedSession||departureEvent||assignments.some(a=>a.departedAt!==null||a.availableFrom!==null||a.stato==="IN_VIAGGIO"))throw new Error("SHIPMENT_CONSOLIDATED");
      for(const assignment of assignments){
        // Keep actual loading activity; discard only its preventive planning date.
        if(assignment.loadingSessionId)this.db.prepare("UPDATE TransportAssignments SET plannedDepartureDate=NULL,updatedAt=? WHERE id=?").run(new Date().toISOString(),assignment.id);
        else this.db.prepare("DELETE FROM TransportAssignments WHERE id=?").run(assignment.id);
      }
      this.audit(old.loadId,"SHIPMENT_PLAN_DELETED",old);
      return (
        this.db.prepare("DELETE FROM ShipmentPlans WHERE id=?").run(id)
          .changes > 0
      );
    });
  }
  private audit(loadId:string|null|undefined,type:string,details:unknown,timestamp=new Date().toISOString()):void {
    if(loadId)this.db.prepare("INSERT INTO OperationalEvents(id,loadId,type,timestamp,note) VALUES(?,?,?,?,?)").run(crypto.randomUUID(),loadId,type,timestamp,JSON.stringify(details));
  }
  private assertUnique(input: ShipmentInput, exclude?: string) {
    // Both manual and linked plans compete for the same order/truck, inside BEGIN IMMEDIATE.
    const linked=input.loadId?this.db.prepare("SELECT commessa,camion FROM Loads WHERE id=?").get(input.loadId):undefined;
    const order=String(linked?.commessa??input.commessa).trim().toLocaleUpperCase("it-IT");
    const truck=norm(String(linked?.camion??input.camion??""));
    const existing=this.db.prepare("SELECT p.id,p.loadId,COALESCE(l.commessa,p.manualCommessa) commessa,COALESCE(l.camion,p.manualCarico) camion FROM ShipmentPlans p LEFT JOIN Loads l ON l.id=p.loadId WHERE p.id<>COALESCE(?,'')").all(exclude??null);
    if(existing.some(p=>(input.loadId&&p.loadId===input.loadId)||(String(p.commessa??"").trim().toLocaleUpperCase("it-IT")===order&&norm(String(p.camion??""))===truck)))
      throw new Error("SHIPMENT_DUPLICATE");
  }
  private map = (v: unknown, persisted: boolean): ShipmentRecord => {
    const r = v as Record<string, unknown>,
      loadId = nullable(r, "loadId"),
      operational = nullable(r, "operationalStatus"),
      planned = nullable(r, "plannedDepartureDate"),
      actual = nullable(r, "resolvedActualDepartureDate") ?? nullable(r, "actualDepartureDate"),
      type = (nullable(r, "transportMode") ?? (nullable(r,"transportType")==="TRASPORTATORE_ESTERNO"?"RITIRA_CLIENTE":nullable(r,"transportType"))) as ShipmentTransportType | null,
      assignment = nullable(r, "assignmentStatus");
    let status: ShipmentStatus = !planned ? "DA_PIANIFICARE" : "PIANIFICATA";
    if (operational === "ATTESA_SPEDIZIONE") status = "PRONTA";
    if (actual)
      status =
        type === "BILICO_ESSEPI" && assignment === "IN_VIAGGIO"
          ? "IN_VIAGGIO"
          : "CONCLUSA";
    if (operational === "SPEDITO" && !actual)
      status =
        type === "BILICO_ESSEPI" && assignment === "IN_VIAGGIO"
          ? "IN_VIAGGIO"
          : "CONCLUSA";
    return {
      id: persisted ? String(r.id) : `load:${loadId}`,
      persisted,
      loadId,
      commessa: String(r.commessa ?? ""),
      cliente: String(r.cliente ?? ""),
      orderReference: nullable(r,"orderReference"),
      deliveryAddress: nullable(r,"deliveryAddress"),
      customerId: nullable(r,"customerId"),
      camion: nullable(r, "camion"),
      plannedLoadingDate: nullable(r, "plannedLoadingDate"),
      plannedDepartureDate: planned,
      originalPlannedDepartureDate: nullable(
        r,
        "originalPlannedDepartureDate",
      ),
      plannedDepartureDateChangedAt: nullable(
        r,
        "plannedDepartureDateChangedAt",
      ),
      actualDepartureDate: actual,
      transportType: type,
      transportDetailId: nullable(r,"transportDetailId") ?? (type==="BILICO_ESSEPI"?nullable(r,"plannedCarrierId"):null),
      transportDetailLabel: nullable(r,"transportDetailLabel"),
      vehicleTypeId: nullable(r,"vehicleTypeId"),
      trailerId: nullable(r, "resolvedTrailerId") ?? nullable(r, "trailerId"),
      carrierId: nullable(r, "carrierId"),
      plannedCarrierId: nullable(r, "plannedCarrierId"),
      notes: nullable(r, "notes"),
      shipmentStatus: status,
      operationalStatus: operational,
      createdAt: nullable(r, "createdAt"),
      updatedAt: nullable(r, "updatedAt"),
    };
  };
  private transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}
