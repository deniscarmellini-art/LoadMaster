import assert from 'node:assert/strict';
import test from 'node:test';
import { panelScanningSummaryFields } from '../src/services/panelScanningSummary.ts';

test('riepilogo scansione: ordine richiesto e riferimento reale della commessa',()=>{
  const data={target:{cliente:'Linea Forma Srl',commessa:'SL-2604',camion:'DELTA-04'},commessa:{riferimento:'ORD-DEMO-2603'},expected:12,available:9,missing:3,packages:2};
  const before=JSON.stringify(data);
  assert.deepEqual(panelScanningSummaryFields(data),[
    ['Cliente','Linea Forma Srl'],['Riferimento ordine','ORD-DEMO-2603'],['Commessa','SL-2604'],['Camion','DELTA-04'],
    ['Previsti',12],['Disponibili',9],['Mancanti',3],['Pacchi creati',2],
  ]);
  assert.equal(JSON.stringify(data),before);
});

test('riepilogo scansione: informazioni assenti e conteggi zero conservati',()=>{
  const fields=panelScanningSummaryFields({target:{cliente:'',commessa:' ',camion:undefined},commessa:{riferimento:undefined},expected:0,available:0,missing:0,packages:0});
  assert.deepEqual(fields.map(([,value])=>value),['—','—','—','—',0,0,0,0]);
});

test('riepilogo scansione: cambiando commessa cambia il riferimento, senza sostituzioni',()=>{
  const data={target:{cliente:'Cliente A',commessa:'A',camion:'C1'},commessa:{riferimento:'Ordine A'},expected:4,available:2,missing:2,packages:1};
  assert.equal(panelScanningSummaryFields(data)[1][1],'Ordine A');
  assert.equal(panelScanningSummaryFields({...data,commessa:{riferimento:'Ordine B'}})[1][1],'Ordine B');
  assert.equal(panelScanningSummaryFields({...data,commessa:{riferimento:''}})[1][1],'—');
});

import { panelScanningSummaryColors, scanningCounterColors } from '../src/services/panelScanningSummary.ts';

const counters=(expected=15,available=9,missing=6)=>({target:{cliente:'Cliente test',commessa:'TEST',camion:'C1'},commessa:{riferimento:'Solo presentazione'},expected,available,missing,packages:3});
for(const [name,data,tone,missingTone] of [
 ['incompleto',counters(), 'warning','error'],
 ['completo',counters(15,15,0), 'success','success'],
 ['anomalia',counters(15,16,0), 'error','success'],
]) test('colori scansione: '+name+', senza alterare i valori',()=>{
 const before=JSON.stringify(data),styles=panelScanningSummaryColors(data);
 assert.deepEqual(styles.Previsti,scanningCounterColors[tone]);assert.deepEqual(styles.Disponibili,scanningCounterColors[tone]);
 assert.deepEqual(styles.Mancanti,scanningCounterColors[missingTone]);assert.deepEqual(styles['Pacchi creati'],scanningCounterColors.packages);
 assert.equal(JSON.stringify(data),before);
});
test('colori scansione: zero previsti non rappresenta un completamento',()=>{
 const styles=panelScanningSummaryColors(counters(0,0,0));assert.equal(styles.Previsti,undefined);assert.equal(styles.Disponibili,undefined);assert.equal(styles.Mancanti,undefined);
 assert.deepEqual(styles['Pacchi creati'],scanningCounterColors.packages);
 assert.deepEqual(panelScanningSummaryColors(counters(0,1,0)).Previsti,scanningCounterColors.error);
});
for(const value of [undefined,null,NaN,Infinity,-1])test('colori scansione: conteggi non disponibili o non validi '+String(value),()=>{
 const data={...counters(),expected:value,available:value,missing:value},styles=panelScanningSummaryColors(data);
 assert.equal(styles.Previsti,undefined);assert.equal(styles.Disponibili,undefined);assert.equal(styles.Mancanti,undefined);
 if(!Number.isFinite(value)||value===null)assert.equal(panelScanningSummaryFields(data)[4][1],'—');
});
test('colori scansione: aggiornamento derivato dai nuovi valori, senza stato memorizzato',()=>{
 const data=counters();assert.deepEqual(panelScanningSummaryColors(data).Previsti,scanningCounterColors.warning);
 data.available=15;data.missing=0;assert.deepEqual(panelScanningSummaryColors(data).Previsti,scanningCounterColors.success);
 data.available=16;assert.deepEqual(panelScanningSummaryColors(data).Previsti,scanningCounterColors.error);
});
test('colori scansione: numeri ed etichette con contrasto almeno 7:1',()=>{
 const luminance=hex=>{const [r,g,b]=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b;};
 for(const {background,color} of Object.values(scanningCounterColors)){const a=luminance(background),b=luminance(color);assert((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=7);}
});
