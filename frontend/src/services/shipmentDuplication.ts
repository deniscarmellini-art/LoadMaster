import type { ShipmentInput, ShipmentItem } from "./shipmentsApi";
import { normalizeShipmentPlanningInput } from "./shipmentPlanningInput";

const orderKey = (value: string) => value.trim().toLocaleUpperCase("it-IT");
// Match the existing repository's comparison: case/space/hyphen insensitive.
export const shipmentTruckKey = (value: string | null | undefined) => (value ?? "").trim().toLocaleUpperCase("it-IT").replace(/[\s-]+/g, "");
export function canonicalShipmentTruck(value: string) {
  const key = shipmentTruckKey(value);
  return /^C\d+$/.test(key) ? `${key}-` : value.trim();
}
export function shipmentPlanningConflict(items: readonly ShipmentItem[], input: Pick<ShipmentInput,"commessa"|"camion">, excludeId?: string) {
  return items.find(item => item.persisted && item.id !== excludeId && orderKey(item.commessa) === orderKey(input.commessa) && shipmentTruckKey(item.camion) === shipmentTruckKey(input.camion));
}
export function unplannedImportedTrucks(items: readonly ShipmentItem[], order: string): ShipmentItem[] {
  const occupiedLoads = new Set(items.filter(item=>item.persisted && item.loadId).map(item=>item.loadId));
  const candidates = items.filter(item=>!item.persisted && item.loadId && !occupiedLoads.has(item.loadId) && orderKey(item.commessa)===orderKey(order)
    && !item.actualDepartureDate && item.operationalStatus!=="SPEDITO" && item.shipmentStatus!=="CONCLUSA" && item.shipmentStatus!=="IN_VIAGGIO"
    && !shipmentPlanningConflict(items,item));
  const unique = [...new Map(candidates.map(item=>[shipmentTruckKey(item.camion),item])).values()];
  return unique.sort((a,b)=>(a.camion??"").localeCompare(b.camion??"","it",{numeric:true}));
}
export function nextShipmentTruck(items: readonly ShipmentItem[], order: string, sourceTruck?: string | null): string {
  const imported = unplannedImportedTrucks(items,order).find(item=>shipmentTruckKey(item.camion)!==shipmentTruckKey(sourceTruck));
  if(imported?.camion)return canonicalShipmentTruck(imported.camion);
  const trucks = [...items.filter(item=>orderKey(item.commessa)===orderKey(order)).map(item=>item.camion),sourceTruck];
  let max = 0;
  for(const truck of trucks){const match=/^C(\d+)$/.exec(shipmentTruckKey(truck));if(match){const n=Number(match[1]);if(Number.isSafeInteger(n))max=Math.max(max,n);}}
  return max < Number.MAX_SAFE_INTEGER ? `C${max+1}-` : "";
}
/** Allowlist of planning fields only. Never spread a source record into a create request. */
export function duplicateShipmentInput(source: ShipmentItem, items: readonly ShipmentItem[]): ShipmentInput {
  return normalizeShipmentPlanningInput({
    commessa:source.commessa,cliente:source.cliente,customerId:source.customerId??null,
    orderReference:source.orderReference??"",deliveryAddress:source.deliveryAddress??"",
    camion:nextShipmentTruck(items,source.commessa,source.camion),
    plannedDepartureDate:source.plannedDepartureDate,plannedLoadingDate:null,
    transportType:source.transportType,transportDetailId:source.transportDetailId,
    plannedCarrierId:source.plannedCarrierId,vehicleTypeId:source.vehicleTypeId??null,
    notes:source.notes??"",loadId:null,trailerId:null,carrierId:null,
  });
}
/** Lock starts synchronously, before React has rendered the disabled buttons. */
export function createShipmentSubmissionGate() {
  let busy=false;
  return {get busy(){return busy;},async run(action:()=>Promise<void>){if(busy)return false;busy=true;try{await action();return true;}finally{busy=false;}}};
}
