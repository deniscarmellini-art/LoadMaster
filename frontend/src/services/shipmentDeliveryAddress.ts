export const shipmentDeliveryAddressRequiredMessage = "L'indirizzo di consegna è obbligatorio per l'emissione del DDT.";
export const isShipmentDeliveryAddressValid = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
