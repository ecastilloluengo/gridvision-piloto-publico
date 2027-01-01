'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const src=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const window={},document={createElement(){return {textContent:''}},head:{appendChild(){}}};
vm.runInNewContext(src('components/gridvision-nav/gridvision-electric-hover.js'),{window,document});
const {closest,lineHits,choices}=window.GridVisionElectricHover._test;
const xy=(x,y)=>({x,y});
const e=(name,parts)=>({name,layer:{_parts:parts,_pxBounds:{min:{x:-100,y:-100},max:{x:200,y:200}}}});
const a=e('A',[[xy(0,0),xy(100,0)]]),b=e('B',[[xy(0,12),xy(100,12)]]);
const multi=e('Multi',[[xy(0,50),xy(100,50)],[xy(0,70),xy(100,70)]]);
assert.equal(closest(xy(50,17),xy(0,0),xy(100,0)).distance,17);
assert.equal(closest(xy(-5,0),xy(0,0),xy(100,0)).point.x,0);
assert.equal(lineHits(xy(50,20),[a],24).length,1);
assert.equal(lineHits(xy(50,25),[a],24).length,0);
assert.equal(choices(lineHits(xy(50,1),[a,b],24)).length,1);
assert.equal(choices(lineHits(xy(50,6),[a,b],24)).length,2);
assert.equal(lineHits(xy(50,68),[multi],24)[0].point.y,70);
assert.equal(lineHits(xy(50,60),[multi],9).length,0);
const html=src('index.html'),sw=src('gridvision-sw.js'),terrain=src('components/gridvision-nav/gridvision-terreno-v1.js');
for(const f of ['gridvision-terreno-v1.js','gridvision-terreno-v1.css']){assert(html.includes(f));assert(sw.includes(f));}
assert(terrain.includes('saved.extra.push'));assert(terrain.includes('restore.extra'));assert(terrain.includes('setSuspended?.(false)'));
console.log('OK: radio táctil, discriminación de paralelas, multicircuito y restauración de vista/paquete.');
// Integration: real listener receives a touch tap 19px away, but ignores a
// different gesture (drag), a point hit, and active measurement.
const listeners={},layers=new Set(),calls=[];
const host={id:'mapa',classList:{contains:()=>false},addEventListener(n,fn){(listeners[n]??=[]).push(fn)}};
const map={getContainer:()=>host,hasLayer:l=>layers.has(l),removeLayer:l=>layers.delete(l),
  on(){},closePopup(){},getZoom:()=>15,mouseEventToLayerPoint:e=>xy(e.clientX,e.clientY),
  latLngToLayerPoint:p=>p,layerPointToLatLng:p=>p,dragging:{moved:()=>false}};
class Polyline{
  constructor(parts){this._parts=parts;this._pxBounds={min:xy(-100,-100),max:xy(200,200)}}
  getPopup(){return {}} getLatLngs(){return this._parts}
  openPopup(ll){calls.push(ll)} bringToFront(){} on(){}
}
class Polygon extends Polyline{}
const lib={Polyline,Polygon,tooltip:()=>({}),point:xy,polyline(){return {addTo(){return this;}}}};
const w={};
vm.runInNewContext(src('components/gridvision-nav/gridvision-electric-hover.js'),{window:w,document,L:lib,requestAnimationFrame:()=>1,cancelAnimationFrame(){}});
const l=new Polyline([[xy(0,0),xy(100,0)]]);layers.add(l);
w.GridVisionElectricHover.register(map,l,'Línea test');
function fire(type,opts={}){
 const ev={pointerType:'touch',pointerId:1,clientX:50,clientY:19,target:{closest:()=>null},preventDefault(){},stopImmediatePropagation(){this.stopped=true},...opts};
 for(const fn of listeners[type]||[])fn(ev);return ev;
}
fire('pointerdown');fire('pointerup');const tapped=fire('click');assert(tapped.stopped);assert.equal(calls.length,1);assert.equal(calls[0].y,0);
fire('pointerdown');fire('pointermove',{clientX:65});fire('pointerup');assert(!fire('click').stopped);assert.equal(calls.length,1);
const point={getLatLng:()=>xy(50,19),getRadius:()=>8,on(){}};layers.add(point);
w.GridVisionElectricHover.register(map,point,'Punto');fire('pointerdown');fire('pointerup');assert(!fire('click').stopped);
layers.delete(point);w.GridVisionMedicionUnificada={getMode:()=> 'distancia'};fire('pointerdown');fire('pointerup');assert(!fire('click').stopped);
console.log('OK: toque realista desplazado 19 px abre ficha; arrastre, punto y medición conservan su interacción.');
