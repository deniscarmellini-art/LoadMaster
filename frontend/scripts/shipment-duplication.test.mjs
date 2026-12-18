import test from 'node:test';
import assert from 'node:assert/strict';
import {duplicateShipmentInput,nextShipmentTruck,unplannedImportedTrucks,shipmentPlanningConflict,canonicalShipmentTruck,createShipmentSubmissionGate} from '../src/services/shipmentDuplication.ts';
const source=(truck='C1-',extra={})=>({id:'PLAN-'+truck,persisted:true,loadId:'ORIGINAL-LOAD',commessa:'265410',cliente:'Cliente fittizio',customerId:'CUSTOMER',orderReference:'Ordine test',deliveryAddress:'Destinatario\nVia Test 1\n38100 Trento TN Italia\nReferente +39 000000',camion:truck,plannedLoadingDate:'2026-12-17',plannedDepartureDate:'2026-12-18',transportType:'TERZI_PER_ESSEPI',transportDetailId:'DETAIL',vehicleTypeId:'MOTRICE',plannedCarrierId:'CARRIER',notes:'Indicazioni di consegna',trailerId:'DO-NOT-COPY',carrierId:'ACTUAL',actualDepartureDate:'2026-12-17T09:00:00Z',shipmentStatus:'CONCLUSA',operationalStatus:'SPEDITO',createdAt:'OLD',updatedAt:'OLD',...extra});
for(const [trucks,next] of [[['C1-'],'C2-'],[['C1-','C2-'],'C3-'],[['C1-','C2-','C3-'],'C4-'],[['C1-','C3-','C5-'],'C6-'],[['C9-'],'C10-'],[['C10-'],'C11-']])test('progressivo numerico '+trucks.join(', '),()=>assert.equal(nextShipmentTruck(trucks.map(t=>source(t)),'265410'),next));
test('copia descrittiva completa, data modificabile, nessun identificativo operativo o storico',()=>{
 const original=source(),before=structuredClone(original),copy=duplicateShipmentInput(original,[original]);
 for(const field of ['commessa','cliente','customerId','orderReference','deliveryAddress','transportType','transportDetailId','plannedCarrierId','vehicleTypeId','notes','plannedDepartureDate'])assert.equal(copy[field],original[field],field);
 assert.deepEqual(Object.keys(copy).sort(),['commessa','cliente','customerId','orderReference','deliveryAddress','camion','plannedDepartureDate','plannedLoadingDate','transportType','transportDetailId','plannedCarrierId','vehicleTypeId','notes','loadId','trailerId','carrierId'].sort());
 assert.equal(copy.loadId,null);assert.equal(copy.trailerId,null);assert.equal(copy.carrierId,null);assert.equal(copy.plannedLoadingDate,null);assert.equal(copy.camion,'C2-');
 copy.plannedDepartureDate='2027-01-10';copy.notes='Nuovo indirizzo';copy.deliveryAddress='Via diversa';copy.vehicleTypeId='ALTRO';assert.deepEqual(original,before);
});
test('camion importati non pianificati prima dei nuovi progressivi, con selezione esplicita separata',()=>{
 const items=[source('C1-'),source('C9-',{loadId:null}),source('C2-',{id:'load:2',persisted:false,loadId:'L2',actualDepartureDate:null,shipmentStatus:'DA_PIANIFICARE',operationalStatus:'DA_CARICARE'}),source('C3-',{id:'load:3',persisted:false,loadId:'L3',actualDepartureDate:null,shipmentStatus:'DA_PIANIFICARE',operationalStatus:'DA_CARICARE'})];
 assert.equal(nextShipmentTruck(items,'265410','C1-'),'C2-');assert.equal(duplicateShipmentInput(items[0],items).loadId,null);
 assert.deepEqual(unplannedImportedTrucks(items,'265410').map(p=>p.camion),['C2-','C3-']);
 const saved=source('C2-',{id:'NEW2',loadId:null});assert.equal(nextShipmentTruck([...items,saved],'265410','C2-'),'C3-');
 assert.equal(nextShipmentTruck([...items,saved,source('C3-',{loadId:null})],'265410','C3-'),'C10-');
});
test('duplicati indipendenti da data, filtro, collegamento e normalizzazione manuale',()=>{
 const original=source();assert.equal(shipmentPlanningConflict([original],{commessa:' 265410 ',camion:' c 1 '}).id,original.id);
 assert.equal(shipmentPlanningConflict([original],{commessa:'265410',camion:'C1-'},original.id),undefined);
 assert.equal(shipmentPlanningConflict([original],{commessa:'ALTRA',camion:'C1-'}),undefined);
 assert.equal(canonicalShipmentTruck(' c 12 '),'C12-');assert.equal(canonicalShipmentTruck('SPECIAL-TRUCK'),'SPECIAL-TRUCK');
});
test('periodi lontani e codici non standard non alterano il progressivo',()=>{
 const items=[source('C9-',{plannedDepartureDate:'2025-01-01'}),source('C10-',{plannedDepartureDate:'2028-01-01'}),source('SPECIAL-C99-'),source('C100X'),source('C200-',{commessa:'ALTRA'})];assert.equal(nextShipmentTruck(items,'265410'),'C11-');
});
test('salva e duplica per tre camion: conferme separate, nessuna creazione della bozza successiva',async()=>{
 const gate=createShipmentSubmissionGate(),plans=[],original=source('C1-',{loadId:null});let form=duplicateShipmentInput(original,[]);form.camion='C1-';
 for(let i=1;i<=3;i++){
  await gate.run(async()=>{const saved=source(form.camion,{...form,id:'NEW'+i,persisted:true});plans.push(saved);if(i<3)form=duplicateShipmentInput(saved,plans);});assert.equal(plans.length,i);
 }
 assert.deepEqual(plans.map(p=>p.camion),['C1-','C2-','C3-']);assert.equal(new Set(plans.map(p=>p.id)).size,3);
});
test('annullamento senza conferma non chiama API; doppio clic ammette una sola richiesta',async()=>{
 let calls=0;duplicateShipmentInput(source(),[]);assert.equal(calls,0);
 const gate=createShipmentSubmissionGate();let release;const wait=new Promise(resolve=>release=resolve);
 const first=gate.run(async()=>{calls++;await wait;});assert.equal(gate.busy,true);assert.equal(await gate.run(async()=>{calls++;}),false);assert.equal(calls,1);release();await first;assert.equal(gate.busy,false);
});
test('errore API/conflitto: dati conservati e gate riutilizzabile per correggere camion',async()=>{
 const gate=createShipmentSubmissionGate(),form=duplicateShipmentInput(source(),[]),before=structuredClone(form);
 await assert.rejects(gate.run(async()=>{throw new Error('SHIPMENT_DUPLICATE');}),/SHIPMENT_DUPLICATE/);assert.deepEqual(form,before);assert.equal(gate.busy,false);
 form.camion='C3-';let saved=false;await gate.run(async()=>{saved=true;});assert.equal(saved,true);
});
