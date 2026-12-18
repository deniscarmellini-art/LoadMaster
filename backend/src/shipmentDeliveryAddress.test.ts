import { ShipmentRepository } from "./repositories/shipmentRepository.js";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildApp, seedDepartureDdtForApp } from "./fixtures/departureDdt.js";
import type { AppConfig } from "./config/environment.js";
import { migrateShipmentDeliveryAddress } from "./database/shipmentDeliveryAddressMigration.js";

const config = (): AppConfig => ({environment:"test",databasePath:join(mkdtempSync(join(tmpdir(),"sislog-address-")),"test.sqlite"),port:3198,host:"127.0.0.1",frontendOrigin:"http://localhost",frontendDistPath:null,httpsKeyPath:null,httpsCertPath:null});
const input = {commessa:"ADDRESS-TEST",cliente:"Cliente distinto",camion:"C1",transportType:"RITIRA_CLIENTE",plannedDepartureDate:"2026-10-20"};
const address = "Cantiere Hotel\nVia Roma 12\n38010 Andalo (TN)";

test("indirizzo: migration legacy nullable, idempotente e senza inferenze dal cliente", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE ShipmentPlans(id TEXT PRIMARY KEY,manualCliente TEXT); INSERT INTO ShipmentPlans VALUES('old','Cliente storico')");
    migrateShipmentDeliveryAddress(db);
    assert.deepEqual({...db.prepare("SELECT * FROM ShipmentPlans").get()}, {id:"old",manualCliente:"Cliente storico",deliveryAddress:null});
    db.prepare("UPDATE ShipmentPlans SET deliveryAddress=? WHERE id='old'").run(address);
    migrateShipmentDeliveryAddress(db);
    assert.equal(db.prepare("SELECT deliveryAddress FROM ShipmentPlans").get()!.deliveryAddress,address);
    assert.equal(db.prepare("PRAGMA table_info(ShipmentPlans)").all().filter(row=>row.name==="deliveryAddress").length,1);
  } finally { db.close(); }
});

for (const mode of ["BILICO_ESSEPI", "RITIRA_CLIENTE", "TERZI_PER_ESSEPI"] as const) {
  test(`indirizzo obbligatorio API: creazione e modifica ${mode}`, async () => {
    const app = await buildApp(config());
    try {
      for (const deliveryAddress of [undefined, null, "", "   ", " \n\t "]) {
        const rejected=await app.inject({method:"POST",url:"/api/shipments",payload:{...input,transportType:mode,deliveryAddress}});
        assert.equal(rejected.statusCode,400,rejected.body);assert.equal(rejected.json().error.code,"VALIDATION_ERROR");
        assert.equal(rejected.json().error.message,"L'indirizzo di consegna è obbligatorio per l'emissione del DDT.");
      }
      const saved=await app.inject({method:"POST",url:"/api/shipments",payload:{...input,transportType:mode,deliveryAddress:`  ${address}  `}});
      assert.equal(saved.statusCode,200,saved.body);assert.equal(saved.json().deliveryAddress,address);const id=saved.json().id;
      const current=async()=>(await app.inject({method:"GET",url:"/api/shipments"})).json().find((p:{id:string})=>p.id===id)!;
      for(const value of [null,""," \n "]){const p=await current();const result=await app.inject({method:"PUT",url:`/api/shipments/${id}`,payload:{...input,transportType:mode,deliveryAddress:value,expectedUpdatedAt:p.updatedAt}});assert.equal(result.statusCode,400,result.body);assert.equal((await current()).deliveryAddress,address);}
      let p=await current();const omission=await app.inject({method:"PUT",url:`/api/shipments/${id}`,payload:{...input,transportType:mode,notes:"Modifica manuale senza ripetere indirizzo",expectedUpdatedAt:p.updatedAt}});assert.equal(omission.statusCode,200,omission.body);assert.equal(omission.json().deliveryAddress,address);
      p=await current();const badType=await app.inject({method:"PUT",url:`/api/shipments/${id}`,payload:{...input,transportType:mode,deliveryAddress:{street:"invalid"},expectedUpdatedAt:p.updatedAt}});assert.equal(badType.statusCode,400);
      p=await current();const moved=await app.inject({method:"PUT",url:`/api/shipments/${id}`,payload:{plannedDepartureDate:"2026-10-21",expectedUpdatedAt:p.updatedAt}});assert.equal(moved.statusCode,200,moved.body);assert.equal(moved.json().deliveryAddress,address);
    } finally {await app.close();}
  });
}
test("indirizzo storico nullo: consultazione e cambio data compatibili, modifica manuale richiede indirizzo",async()=>{
  const cfg=config(),app=await buildApp(cfg);let id="";
  try{
    // Historical fixture only: the API no longer creates this incomplete record.
    const db=new DatabaseSync(cfg.databasePath);
    try{const before=db.prepare("SELECT sql FROM sqlite_master ORDER BY name").all();const repo=new ShipmentRepository(db);id=repo.create({...input,transportType:"RITIRA_CLIENTE",deliveryAddress:null}).id;assert.deepEqual(db.prepare("SELECT sql FROM sqlite_master ORDER BY name").all(),before);}finally{db.close();}
    const current=async()=>(await app.inject({method:"GET",url:"/api/shipments"})).json().find((p:{id:string})=>p.id===id)!;
    let p=await current();assert.equal(p.deliveryAddress,null);
    const moved=await app.inject({method:"PUT",url:`/api/shipments/${id}`,payload:{plannedDepartureDate:"2026-10-22",expectedUpdatedAt:p.updatedAt}});assert.equal(moved.statusCode,200,moved.body);assert.equal(moved.json().deliveryAddress,null);
    p=await current();const manual=await app.inject({method:"PUT",url:`/api/shipments/${id}`,payload:{...input,notes:"Modifica manuale",expectedUpdatedAt:p.updatedAt}});assert.equal(manual.statusCode,400,manual.body);assert.equal((await current()).deliveryAddress,null);
    p=await current();const repaired=await app.inject({method:"PUT",url:`/api/shipments/${id}`,payload:{...input,deliveryAddress:address,expectedUpdatedAt:p.updatedAt}});assert.equal(repaired.statusCode,200,repaired.body);assert.equal(repaired.json().deliveryAddress,address);
  }finally{await app.close();}
});

test("indirizzo: pianificazione manuale, collegamento al carico, partenza reale e riavvio", async () => {
  const cfg = config();let app = await buildApp(cfg);
  try {
    const planResponse = await app.inject({method:"POST",url:"/api/shipments",payload:{...input,deliveryAddress:address}});
    assert.equal(planResponse.statusCode,200);const id = planResponse.json().id;
    const imported = await app.inject({method:"POST",url:"/api/loads/import",payload:{commessa:input.commessa,cliente:input.cliente,numeroCliente:"",riferimentoOrdine:"Ordine separato",pannelli:[{numeroPannello:"1",numeroCliente:"",numeroMasterPanel:"1",camion:"C1",lato1:"",lato2:"",tipoPannello:"TEST",quantita:1,spessore:100,lunghezza:1000,altezza:1000,superficie:1,volume:.1,peso:50}]}});
    assert.equal(imported.statusCode,201);const load = imported.json()[0];
    assert.equal((await app.inject({method:"GET",url:"/api/shipments"})).json().find((p:{id:string})=>p.id===id).loadId,null);
    assert.equal((await app.inject({method:"PATCH",url:`/api/shipments/${id}/link`,payload:{loadId:load.id}})).statusCode,200);
    let plans = (await app.inject({method:"GET",url:"/api/shipments"})).json();
    assert.equal(plans.find((p:{id:string})=>p.id===id).loadId,load.id);
    assert.equal(plans.find((p:{id:string})=>p.id===id).deliveryAddress,address);
    const operatorId = (await app.inject({method:"GET",url:"/api/operators"})).json().find((o:{active:boolean})=>o.active).id;
    assert.equal((await app.inject({method:"PATCH",url:`/api/panels/${load.pannelli[0].id}/close-single`,payload:{operatorId}})).statusCode,200);
    const session = await app.inject({method:"POST",url:`/api/loads/${load.id}/loading-session`,payload:{operatorId,destinationType:"TRASPORTATORE",transportMode:"RITIRA_CLIENTE"}});
    assert.equal(session.statusCode,201);
    const sessionId = session.json().id;
    assert.equal((await app.inject({method:"POST",url:`/api/loading-sessions/${sessionId}/units`,payload:{operatorId,unitType:"PANEL",panelId:load.pannelli[0].id}})).statusCode,200);
    seedDepartureDdtForApp(app,sessionId);
    const shipped = await app.inject({method:"POST",url:`/api/loading-sessions/${sessionId}/ship`,payload:{operatorId}});
    assert.equal(shipped.statusCode,200);assert.equal(shipped.json().stato,"SPEDITO");
    await app.close();app = await buildApp(cfg);
    plans = (await app.inject({method:"GET",url:"/api/shipments"})).json();
    const final = plans.find((p:{id:string})=>p.id===id);
    assert.equal(final.deliveryAddress,address);assert.equal(final.cliente,input.cliente);
    assert.equal(final.shipmentStatus,"CONCLUSA");assert.ok(final.actualDepartureDate);
    const current=(await app.inject({method:"GET",url:"/api/shipments"})).json().find((plan:{id:string})=>plan.id===id)!;
    assert.equal((await app.inject({method:"PUT",url:`/api/shipments/${id}`,payload:{...input,loadId:load.id,deliveryAddress:"Alterazione dopo partenza",expectedUpdatedAt:current.updatedAt}})).statusCode,409);
    assert.equal((await app.inject({method:"GET",url:"/api/shipments"})).json().find((p:{id:string})=>p.id===id).deliveryAddress,address);
  } finally { await app.close(); }
});
