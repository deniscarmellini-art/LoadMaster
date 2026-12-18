import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {createServer} from 'vite';
import {fileURLToPath} from 'node:url';
import {ThemeProvider,createTheme} from '@mui/material/styles';
import {truckLoadingSummaryKpis,truckLoadingSummaryColors} from '../src/services/truckLoadingSummary.ts';
import {scanningCounterColors as palette} from '../src/services/panelScanningSummary.ts';
import {creaDashboard} from '../src/services/dashboardService.ts';

const scenario=(prepared,loaded)=>({id:'LOAD-TEST',commessa:'TEST-48',cliente:'Cliente test',camion:'C1-',previsti:48,pronti:prepared-loaded,caricati:loaded,mancanti:48-prepared,peso:4800,volume:9.6,stato:loaded===48?'Attesa spedizione':loaded?'In carico':'Da caricare'});
const cases=[['A',35,0,[48,35,0,48],['warning','warning','warning','error']],['B',48,0,[48,48,0,48],['warning','success','warning','error']],['C',48,15,[48,48,15,33],['warning','success','warning','error']],['D',48,48,[48,48,48,0],['success','success','success','success']],['E',35,15,[48,35,15,33],['warning','warning','warning','error']],['F',48,47,[48,48,47,1],['warning','success','warning','error']]];
for(const [name,prepared,loaded,expected,tones] of cases)test('riepilogo camion: scenario '+name,()=>{
 const row=scenario(prepared,loaded),before=structuredClone(row),fields=truckLoadingSummaryKpis(row),colors=truckLoadingSummaryColors(fields);
 assert.deepEqual(fields.map(([,v])=>v),expected);fields.forEach(([label],i)=>assert.deepEqual(colors[label],palette[tones[i]]));assert.deepEqual(row,before);
});
test('riepilogo camion: caricamento/annullamento sintetico, pacco da 15 pannelli e nessun doppio conteggio',()=>{
 const panels=Array.from({length:48},(_,i)=>({loadId:'LOAD-TEST',numeroCamion:'C1-',numeroPannello:String(i+1),preparato:true,caricato:false,peso:100,volume:.2}));
 const order={ordine:'TEST-48',cliente:'Cliente test',pannelli:panels};
 const count=()=>truckLoadingSummaryKpis(creaDashboard([order])[0]).map(([,v])=>v);
 assert.deepEqual(count(),[48,48,0,48]);
 // Loading a package changes each child state once, never adds a package as another panel.
 panels.slice(0,15).forEach(p=>p.caricato=true);assert.deepEqual(count(),[48,48,15,33]);
 panels.forEach(p=>p.caricato=true);assert.deepEqual(count(),[48,48,48,0]);
 const before=structuredClone(panels);panels[47].caricato=false;assert.deepEqual(count(),[48,48,47,1]);
 assert.deepEqual(panels.slice(0,47),before.slice(0,47));assert.equal(panels[47].preparato,true);
 // Undo a whole synthetic package: all 15 children return to the ready stock.
 panels.slice(0,15).forEach(p=>p.caricato=false);assert.deepEqual(count(),[48,48,32,16]);
});
test('riepilogo camion: stesso snapshot anche con consegna asincrona fuori ordine',()=>{
 const snapshots=[scenario(48,0),scenario(48,15),scenario(48,48),scenario(48,47),scenario(48,15)];
 for(const row of snapshots)assert.equal(truckLoadingSummaryKpis(row)[1][1],48);
 assert.deepEqual(truckLoadingSummaryKpis(scenario(48,15)).map(([,v])=>v),[48,48,15,33]);
});
test('riepilogo camion: dati assenti, non validi e zero rimangono neutri',()=>{
 for(const row of [undefined,{previsti:48,pronti:undefined,caricati:0},{previsti:48,pronti:NaN,caricati:0},{previsti:48,pronti:-1,caricati:0}]){
  const fields=truckLoadingSummaryKpis(row);assert(fields.every(([,v])=>v==='—'));assert.deepEqual(truckLoadingSummaryColors(fields),{});
 }
 const zero=truckLoadingSummaryKpis({previsti:0,pronti:0,caricati:0});assert.deepEqual(zero.map(([,v])=>v),[0,0,0,0]);assert.deepEqual(truckLoadingSummaryColors(zero),{});
});
test('riepilogo camion: eccedenze rosse e dati reali non normalizzati',()=>{
 const row={previsti:48,pronti:1,caricati:48},fields=truckLoadingSummaryKpis(row),colors=truckLoadingSummaryColors(fields);
 assert.equal(fields[1][1],49);assert.deepEqual(colors['Elementi disponibili'],palette.error);
 const excess=truckLoadingSummaryKpis({previsti:48,pronti:0,caricati:49}),red=truckLoadingSummaryColors(excess);
 assert.equal(excess[2][1],49);assert.deepEqual(red['Elementi previsti'],palette.error);assert.deepEqual(red['Elementi caricati'],palette.error);
});
test('pagina camion: riepilogo integrato desktop/mobile, snapshot unico e pacchi con figli duplicati nei singoli',async()=>{
 const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),configFile:false,server:{middlewareMode:true,watch:null,ws:false},appType:'custom'});
 try{
  const {default:Page}=await server.ssrLoadModule('/src/pages/TruckLoading.tsx');
  const {default:Summary}=await server.ssrLoadModule('/src/components/shipments/TruckLoadingSummary.tsx');
  const counters=server.ssrLoadModule('/src/services/truckLoadingSummary.ts');await counters;
  let writes=0;const noWrite=()=>{writes++;};
  for(const mobile of [false,true])for(const [name,prepared,loaded,expected] of cases){
   const row=scenario(prepared,loaded),panels=Array.from({length:48},(_,i)=>({backendId:'P'+i,loadId:row.id,numeroPannello:String(i+1),numeroCamion:row.camion,numeroMasterPanel:'MP',preparato:i<prepared,caricato:i<loaded,peso:100,volume:.2}));
   const packages=[{id:'PACK',codice:'PK-TEST',commessa:row.commessa,camion:row.camion,pannelli:panels.slice(0,15),stato:loaded>=15?'CARICATO':'DISPONIBILE',pesoTotale:1500,volumeTotale:3}];
   const props={readOnly:true,onRefresh:async()=>noWrite(),rows:[row],commesse:[{ordine:row.commessa,cliente:row.cliente,pannelli:panels}],singles:panels.filter(p=>p.preparato).map(p=>({commessa:row.commessa,camion:row.camion,numeroPannello:p.numeroPannello})),packages,operators:[],carriers:[],transports:[],shipments:[],clientVehicleTypes:[],thirdPartyTransportModes:[],loads:[],initialLoad:{loadId:'SESSION',commessa:row.commessa,camion:row.camion,stato:'IN_CARICO',scansioni:[]},onResumeLoad:noWrite,onSessionChange:noWrite,onScanUnit:noWrite,onUndoUnit:noWrite,onComplete:noWrite};
   const theme=createTheme({palette:{mode:'dark'},components:{MuiUseMediaQuery:{defaultProps:{ssrMatchMedia:()=>({matches:mobile})}}}});
   const html=renderToStaticMarkup(React.createElement(ThemeProvider,{theme},React.createElement(Page,props)));
   for(const [index,label] of ['Elementi previsti','Elementi disponibili','Elementi caricati','Elementi mancanti'].entries())assert.match(html,new RegExp(label+'</span><p[^>]*>'+expected[index]+'</p>'),`${name}, mobile=${mobile}, ${label}`);
   const summary=renderToStaticMarkup(React.createElement(Summary,{selected:row,commesse:props.commesse,kpis:truckLoadingSummaryKpis(row)}));
   for(const {background,color} of Object.values(truckLoadingSummaryColors(truckLoadingSummaryKpis(row)))){assert(summary.includes(background));assert(summary.includes(color));}
  }
  assert.equal(writes,0,'Rendering must never save, load or undo units');
 }finally{await server.close();}
});
