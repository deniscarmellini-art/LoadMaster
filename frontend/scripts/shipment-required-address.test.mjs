import assert from 'node:assert/strict';
import test from 'node:test';
import {isShipmentDeliveryAddressValid,shipmentDeliveryAddressRequiredMessage} from '../src/services/shipmentDeliveryAddress.ts';
import {duplicateShipmentInput,nextShipmentTruck} from '../src/services/shipmentDuplication.ts';
for(const value of [null,undefined,'',' ','\n\r\t '])test('indirizzo obbligatorio: rifiuta '+JSON.stringify(value),()=>assert.equal(isShipmentDeliveryAddressValid(value),false));
for(const value of ['Via Test 1','  Via Test 1  ','Destinatario\nVia Test 1\n38100 Trento'])test('indirizzo obbligatorio: valido '+JSON.stringify(value),()=>assert.equal(isShipmentDeliveryAddressValid(value),true));
test('messaggio indirizzo obbligatorio esatto',()=>assert.equal(shipmentDeliveryAddressRequiredMessage,"L'indirizzo di consegna è obbligatorio per l'emissione del DDT."));
for(const transportType of ['BILICO_ESSEPI','RITIRA_CLIENTE','TERZI_PER_ESSEPI'])test('duplicazione e indirizzo, '+transportType,()=>{
 const source={id:'SOURCE',persisted:true,commessa:'TEST-ADDRESS',camion:'C1-',cliente:'Cliente fittizio',customerId:null,orderReference:'Ordine',deliveryAddress:'Via Test 1',transportType,transportDetailId:null,vehicleTypeId:null,plannedCarrierId:null,plannedDepartureDate:'2026-12-18',notes:'Note'};
 const before=structuredClone(source),copy=duplicateShipmentInput(source,[source]);assert.equal(copy.deliveryAddress,'Via Test 1');assert.equal(isShipmentDeliveryAddressValid(copy.deliveryAddress),true);
 copy.deliveryAddress=' \n ';assert.equal(isShipmentDeliveryAddressValid(copy.deliveryAddress),false);assert.equal(copy.camion,'C2-');assert.deepEqual(source,before);assert.equal(nextShipmentTruck([source],source.commessa),'C2-');
 assert.equal(isShipmentDeliveryAddressValid(duplicateShipmentInput({...source,deliveryAddress:null},[source]).deliveryAddress),false);
});
