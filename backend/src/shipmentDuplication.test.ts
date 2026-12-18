import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { openSqliteDatabase } from "./database/sqliteDatabase.js";
import { ShipmentRepository } from "./repositories/shipmentRepository.js";

const input = { commessa: "DUP-TEST", cliente: "Cliente fittizio", camion: "C1-", transportType: "RITIRA_CLIENTE" as const, plannedDepartureDate: "2026-12-18", customerId: null };
function fixture(path = ":memory:") {
  const c = openSqliteDatabase(path), db = c.database;
  db.prepare("INSERT INTO Loads(id,commessa,cliente,camion,createdAt,updatedAt) VALUES('LOAD',?,'Cliente fittizio','C1-','2026-12-18','2026-12-18')").run(input.commessa);
  return { ...c, repo: new ShipmentRepository(db) };
}
test("duplicazione: creazione normale indipendente, origine e dati operativi invariati", () => {
  const f = fixture();
  try {
    const original = f.repo.create({ ...input, loadId: "LOAD", orderReference: "Rif", deliveryAddress: "Via Test 1", notes: "Contatto fittizio" });
    const loadBefore = f.database.prepare("SELECT * FROM Loads").all();
    const eventsBefore = f.database.prepare("SELECT * FROM OperationalEvents").all();
    const copy = f.repo.create({ ...input, camion: "C2-", orderReference: original.orderReference, deliveryAddress: original.deliveryAddress, notes: original.notes });
    assert.notEqual(copy.id, original.id); assert.equal(copy.loadId, null); assert.equal(copy.actualDepartureDate, null); assert.equal(copy.operationalStatus, null);
    assert.equal(copy.shipmentStatus, "PIANIFICATA");assert.equal(copy.trailerId, null);assert.equal(copy.carrierId, null);
    assert.deepEqual(f.repo.find(original.id, false), original);assert.deepEqual(f.database.prepare("SELECT * FROM Loads").all(), loadBefore);assert.deepEqual(f.database.prepare("SELECT * FROM OperationalEvents").all(), eventsBefore);
    assert.equal(f.database.prepare("SELECT count(*) n FROM LoadingSessions").get()!.n, 0);
  } finally { f.close(); }
});
for (const linkedFirst of [true, false]) test(`duplicati transazionali: manuale/collegata, linkedFirst=${linkedFirst}`, () => {
  const f = fixture();try {
    const first = f.repo.create({ ...input, ...(linkedFirst ? { loadId: "LOAD" } : {}) });
    assert.throws(() => f.repo.create({ ...input, commessa: " dup-test ", camion: " c 1 - ", plannedDepartureDate: "2027-01-20", ...(!linkedFirst ? { loadId: "LOAD" } : {}) }), /SHIPMENT_DUPLICATE/);
    assert.equal(f.database.prepare("SELECT count(*) n FROM ShipmentPlans").get()!.n, 1);
    assert.deepEqual(f.repo.find(first.id, false), first);
    assert.equal(f.database.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally { f.close(); }
});
test("concorrenza: due operatori sullo stesso progressivo, una sola creazione e nessuna sovrascrittura", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sislog-duplicate-")), path = join(dir, "fixture.sqlite");const f = fixture(path);f.close();
  const barrier = new SharedArrayBuffer(4), repoUrl = new URL("./repositories/shipmentRepository.js", import.meta.url).href;
  const code = `const {parentPort,workerData}=require('node:worker_threads');(async()=>{const {DatabaseSync}=require('node:sqlite');const {ShipmentRepository}=await import(workerData.repoUrl);const db=new DatabaseSync(workerData.path);db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');parentPort.postMessage({ready:true});Atomics.wait(new Int32Array(workerData.barrier),0,0);try{const p=new ShipmentRepository(db).create(workerData.input);parentPort.postMessage({ok:true,id:p.id})}catch(e){parentPort.postMessage({ok:false,error:e.message})}finally{db.close()}})().catch(e=>{throw e});`;
  const workers: Worker[] = [];let ready = 0;
  try {
    const run = (camion: string) => new Promise<{ ok: boolean; id?: string; error?: string }>((resolve, reject) => {
      const w = new Worker(code, { eval: true, workerData: { path, repoUrl, barrier, input: { ...input, camion } } });workers.push(w);
      w.on("error", reject);w.on("message", (m: { ready?: boolean; ok: boolean; id?: string; error?: string }) => {
        if (m.ready) { if (++ready === 2) { Atomics.store(new Int32Array(barrier), 0, 1);Atomics.notify(new Int32Array(barrier), 0, 2); } }
        else resolve(m);
      });
    });
    const results = await Promise.all([run("C2-"), run(" c2 ")]);assert.equal(results.filter(r => r.ok).length, 1);assert.equal(results.find(r => !r.ok)!.error, "SHIPMENT_DUPLICATE");
    const check = openSqliteDatabase(path);try { assert.equal(check.database.prepare("SELECT count(*) n FROM ShipmentPlans").get()!.n, 1); } finally { check.close(); }
  } finally { await Promise.all(workers.map(w => w.terminate()));rmSync(dir, { recursive: true, force: true }); }
});
