'use strict';
const assert=require('node:assert/strict');
const m=require('../solax_dashboard_v2.js');
const t=1700000000000; const row=(min,temp,power,zero=false)=>({ms:t+min*60000,inverterTemperature:temp,potencia_kw:power,zero});
const rows=[row(0,0,0,true),row(5,30,10),row(10,40,20),row(15,null,0),row(30,50,30),row(35,50,0)];
const s=m.summary(rows);assert.equal(s.count,6);assert.equal(s.zero,1);assert.equal(s.valid,4);assert.equal(s.missing,1);assert.equal(s.min,30);assert.equal(s.max,50);assert.equal(s.mean,42.5);assert.equal(s.first,t+30*60000);assert.equal(s.pairCount,3);assert.equal(s.r,1);assert.equal(s.powerMax,30);
assert.equal(m.summary([]).max,null);assert.equal(m.pearson([[1,1],[1,2]]),null);assert.equal(m.analyticalTemp(row(0,0,1)),0);
assert.deepEqual(m.segments(rows,'inverterTemperature',false,5).map(a=>a.length),[2,2]);
assert.deepEqual(m.segments(rows,'inverterTemperature',true,5).map(a=>a.length),[3,2]);
assert.deepEqual(m.segments([row(0,20,1),row(20,21,2)],'inverterTemperature',false,5).map(a=>a.length),[1,1]);
assert.equal(m.nearest(rows,t+12*60000,4*60000),rows[2]);assert.equal(m.nearest(rows,t+23*60000,3*60000),null);assert.equal(m.within(rows,t+5*60000,t+15*60000).length,3);
assert.deepEqual(m.fitRange(-20,20,0,100,10),[0,40]);assert.deepEqual(m.fitRange(70,130,0,100,10),[40,100]);assert.deepEqual(m.fitRange(40,41,0,100,10),[36,46]);
for(const vals of [[50,50],[233.1,234.4],[-1,1],[0,0],[]]){const [lo,hi,step]=m.bounds(vals,'acVoltage1');assert.ok(hi>lo&&step>0);assert.ok(vals.every(v=>v>=lo-1e-8&&v<=hi+1e-8));}
console.log('Dashboard V2: estadísticas, filtros, correlación y discontinuidades OK');
assert.deepEqual(m.effectiveSelection([true,false,true],[false,true,true]),[false,false,true]);
assert.deepEqual(m.plotWindow([5,20],10,100,10),[10,25]);
assert.deepEqual(m.plotWindow(null,10,100,10),[10,100]);
assert.deepEqual(m.zoomAxes([0,100,20,80],[0,100,20,80],.5),[25,75,35,65]);
// Simulate the DOM and actual event wiring, without browser or external dependencies.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
let canvasFactory=null;try{canvasFactory=require('@napi-rs/canvas').createCanvas}catch(_){}
const nullCtx=new Proxy({}, {get:(o,k)=>k in o?o[k]:(()=>{}),set:(o,k,v)=>(o[k]=v,true)});
class Element {
  constructor(tag='div',id=''){this.id=id;this.tag=tag;this.children=[];this.style={setProperty(k,v){this[k]=v;}};this.events={};this.checked=false;this.value='';this.hidden=false;this.canvas=tag==='canvas'&&canvasFactory?canvasFactory(1000,280):null;}
  set textContent(v){this._text=String(v);this.children=[];}get textContent(){return (this._text||'')+this.children.map(x=>x.textContent).join('');}
  append(...els){for(const e of els){if(e.parentNode)e.parentNode.children=e.parentNode.children.filter(c=>c!==e);this.children.push(e);e.parentNode=this;}}replaceChildren(...els){for(const c of this.children)c.parentNode=null;this.children=[];this._text='';this.append(...els);}showModal(){this.open=true;}close(){this.open=false;this.emit('close');}focus(){this.focused=true;}setAttribute(k,v){this[k]=v;}addEventListener(k,f){(this.events[k]||=[]).push(f);}emit(k,e={}){for(const f of this.events[k]||[])f({target:this,preventDefault(){},...e});}
  getBoundingClientRect(){return {width:1000,height:280,left:0,top:0};}getContext(){return this.canvas?this.canvas.getContext('2d'):nullCtx;}set width(v){if(this.canvas)this.canvas.width=v;else this._w=v;}get width(){return this.canvas?.width||this._w;}set height(v){if(this.canvas)this.canvas.height=v;else this._h=v;}get height(){return this.canvas?.height||this._h;}setPointerCapture(){}
}
const template=fs.readFileSync(path.join(__dirname,'../solax_dashboard_v2.py'),'utf8');
const es=Object.fromEntries([...template.matchAll(/<([a-z]+)[^>]*\bid="([^"]+)"/g)].map(x=>[x[2],new Element(x[1],x[2])]));
const fixture=[];for(let i=0;i<3;i++)for(let j=0;j<48;j++)fixture.push({...row(j*5,30+j*.45+i,j+1),eq:i,acVoltage1:230+j*.01,acCurrent2:j/3});
es['gv-dashboard-data'].textContent=JSON.stringify({start:t,end:t+86400000,interval:5,days:1,zone:'America/Santiago',completed:t+86400000,rows:fixture,counters:{sin_fecha:0,fuera_intervalo:0,duplicados_conflictivos:0}});
es.metric.value='acVoltage1';es['scatter-mode'].value='relative';const checks=[0,1,2].map(n=>Object.assign(new Element('input'),{value:String(n),checked:true}));
for(const id of ['temp','power','metric','scatter'])es[id+'-home'].append(es[id+'-article']);
es['compare-first'].value='temp';es['compare-second'].value='power';
const document={documentElement:new Element('html'),getElementById:id=>es[id],querySelectorAll:()=>checks,createElement:tag=>new Element(tag),addEventListener(){}};let pending=[],prints=0;const handlers={};const window={document,devicePixelRatio:1,requestAnimationFrame:f=>pending.push(f),addEventListener(k,f){handlers[k]=f;},print(){prints++;handlers.beforeprint();handlers.afterprint();}};
function flush(){const draws=pending;pending=[];draws.forEach(f=>f());}
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../solax_dashboard_v2.js'),'utf8'),{window,Intl,console});flush();
const control=(plot,index)=>es[plot+'-tools'].children[1].children[index+1];const localCheck=(plot,index)=>es[plot+'-tools'].children[0].children[index+1].children[0];
assert.equal(es.cards.children.length,3);assert.match(es['summary-count'].textContent,/144 registros/);
const globalTime=es['window-label'].textContent,powerScope=es['power-scope'].textContent;
localCheck('temp',0).checked=false;localCheck('temp',0).emit('change');flush();assert.doesNotMatch(es['temp-scope'].textContent,/INV 60 kW/);assert.equal(es['power-scope'].textContent,powerScope);assert.equal(es.cards.children.length,3);
control('temp',0).emit('click');flush();assert.match(es['temp-scope'].textContent,/Zoom independiente/);assert.equal(es['window-label'].textContent,globalTime);assert.equal(es['power-scope'].textContent,powerScope);
control('temp',4).emit('click');flush();assert.match(es['temp-scope'].textContent,/Zoom general/);
es['power-chart'].emit('pointerdown',{clientX:100,button:0,pointerType:'mouse',pointerId:1});es['power-chart'].emit('pointermove',{clientX:360,clientY:100});flush();es['power-chart'].emit('pointerup',{clientX:360,clientY:100});flush();assert.match(es['power-scope'].textContent,/Zoom independiente/);assert.equal(es['window-label'].textContent,globalTime);
es['zoom-in'].emit('click');flush();assert.match(es['power-scope'].textContent,/Zoom general/);assert.notEqual(es['window-label'].textContent,globalTime);es['all-time'].emit('click');flush();assert.equal(es['window-label'].textContent,globalTime);
checks[1].checked=false;checks[1].emit('change');flush();assert.equal(localCheck('temp',1).disabled,true);assert.equal(es.cards.children.length,2);checks[1].checked=true;checks[1].emit('change');flush();assert.equal(localCheck('temp',1).checked,true);
localCheck('scatter',2).checked=false;localCheck('scatter',2).emit('change');flush();assert.equal(es['corr-body'].children.length,2);assert.equal(es.cards.children.length,3);
control('scatter',0).emit('click');flush();assert.match(es['scatter-scope'].textContent,/Ejes:/);control('scatter',2).emit('click');flush();assert.doesNotMatch(es['scatter-scope'].textContent,/Ejes:/);
es['temp-chart'].emit('pointermove',{clientX:108,clientY:80});flush();assert.equal(es['temp-readout'].children[1].children.length,2);assert.match(es['power-readout'].textContent,/INV 60 kW/);
es.metric.value='acCurrent2';es.metric.emit('change');flush();assert.match(es['metric-title'].textContent,/Corriente L2/);
// V2.2: resizing and moving the chart nodes must not touch data ranges or selections.
control('power',0).emit('click');flush();
const localBefore=es['power-scope'].textContent, tempBefore=es['temp-scope'].textContent;
es['visual-scale'].value='1.5';es['visual-scale'].emit('change');flush();
assert.equal(document.documentElement.style['--chart-scale'],'1.5');
assert.equal(es['compare-scale'].value,'1.5');assert.equal(es['window-label'].textContent,globalTime);
assert.equal(es['power-scope'].textContent,localBefore);assert.equal(es['temp-scope'].textContent,tempBefore);
es['chart-layout'].value='single';es['chart-layout'].emit('change');flush();assert.match(es['trend-grid'].className,/single/);
es['compare-open'].emit('click');flush();
assert.equal(es['compare-dialog'].open,true);assert.deepEqual(es['compare-grid'].children.map(e=>e.id),['temp-article','power-article']);
assert.equal(es['temp-home'].children.length,0);
es['compare-scale'].value='0.75';es['compare-scale'].emit('change');flush();
assert.equal(es['visual-scale'].value,'0.75');assert.equal(es['power-scope'].textContent,localBefore);
es['compare-second'].value='scatter';es['compare-second'].emit('change');flush();
assert.deepEqual(es['compare-grid'].children.map(e=>e.id),['temp-article','scatter-article']);
assert.equal(es['power-home'].children[0],es['power-article']);
es['compare-second'].value='temp';es['compare-second'].emit('change');flush();
assert.equal(new Set(es['compare-grid'].children.map(e=>e.id)).size,2);
es['compare-close'].emit('click');flush();
assert.equal(es['compare-dialog'].open,false);
for(const id of ['temp','power','metric','scatter'])assert.equal(es[id+'-home'].children[0],es[id+'-article']);
assert.equal(es['power-scope'].textContent,localBefore);assert.equal(es['temp-scope'].textContent,tempBefore);
control('power',5).emit('click');flush();assert.equal(es['compare-grid'].children[0],es['power-article']);assert.equal(es['compare-grid'].children.length,1);
es['compare-dialog'].emit('cancel');flush();assert.equal(es['power-home'].children[0],es['power-article']);
es['compare-open'].emit('click');flush();handlers.beforeprint();assert.equal(es['compare-dialog'].open,false);assert.equal(es['temp-home'].children[0],es['temp-article']);handlers.afterprint();flush();
const filterBeforePrint=es['temp-scope'].textContent;es['print-pdf'].emit('click');flush();assert.equal(prints,1);assert.equal(es['temp-scope'].textContent,filterBeforePrint);
es['reset'].emit('click');flush();assert.match(es['temp-scope'].textContent,/INV 60 kW/);assert.equal(es['corr-body'].children.length,3);assert.equal(es['window-label'].textContent,globalTime);
if(canvasFactory&&process.env.GV_CHART_PNG)fs.writeFileSync(process.env.GV_CHART_PNG,es['temp-chart'].canvas.toBuffer('image/png'));
console.log('Dashboard V2.1: controles independientes, filtros generales, zoom local, tarjetas, correlación y eventos de impresión OK');

console.log('Dashboard V2.2: escala visual independiente, vista dual, ampliación individual, restauración y PDF OK');

// V2.3: touch holds the reading across pointerleave, horizontal scrub and native scroll.
const touch=(id,x,y)=>({pointerType:'touch',pointerId:id,isPrimary:true,clientX:x,clientY:y,button:0});
const temp=es['temp-chart'];
es['mobile-filters-toggle'].emit('click');
assert.equal(es['mobile-filters-toggle']['aria-expanded'],'true');
assert.doesNotMatch(es['global-filter-grid'].className,/mobile-collapsed/);
es['mobile-filters-toggle'].emit('click');
assert.match(es['global-filter-grid'].className,/mobile-collapsed/);
assert.match(es['mobile-selection'].textContent,/INV 60 kW/);
const mobileTime=es['window-label'].textContent, mobileScope=es['temp-scope'].textContent;
temp.emit('pointerdown',touch(1,110,80));temp.emit('pointerup',touch(1,110,80));
temp.emit('pointerleave',touch(1,110,80));flush();
assert.match(es['temp-readout'].textContent,/Lectura de referencia/);
assert.equal(es['temp-readout']['data-idle'],'false');
assert.match(es['power-readout'].textContent,/Lectura de referencia/);
const pinned=es['temp-readout'].textContent;
temp.emit('pointerdown',touch(2,110,80));temp.emit('pointermove',touch(2,111,165));temp.emit('pointercancel',touch(2,111,165));flush();
assert.equal(es['temp-readout'].textContent,pinned);
temp.emit('pointerdown',touch(3,110,80));temp.emit('pointermove',touch(3,155,81));temp.emit('pointermove',touch(3,175,81));
assert.equal(pending.length,1);
temp.emit('pointerup',touch(3,175,81));flush();
assert.notEqual(es['temp-readout'].textContent,pinned);
assert.equal(es['window-label'].textContent,mobileTime);
assert.equal(es['temp-scope'].textContent,mobileScope);
control('temp',6).emit('click');flush();assert.doesNotMatch(es['temp-readout'].textContent,/Lectura de referencia/);
assert.equal(es['temp-readout']['data-idle'],'true');
// Touch the exact geometry of a fixture point in the scatter plot.
const scale=.75, point=fixture[20], load=point.potencia_kw/60*100;
const [xl,xh]=m.bounds(fixture.map(r=>r.potencia_kw/m.DEVICES[r.eq].nominal*100),'load');
const [yl,yh]=m.bounds(fixture.map(r=>r.inverterTemperature),'inverterTemperature');
const px=66*scale+(load-xl)/(xh-xl)*(1000-15*scale-66*scale);
const py=280-45*scale-(point.inverterTemperature-yl)/(yh-yl)*(280-45*scale-17*scale);
const scat=es['scatter-chart'];
scat.emit('pointerdown',touch(4,px,py));scat.emit('pointerup',touch(4,px,py));scat.emit('pointerleave',touch(4,px,py));flush();
assert.match(es['scatter-readout'].textContent,/Muestra válida/);

es['compare-open'].emit('click');flush();
assert.doesNotMatch(es['compare-grid'].className,/show-details/);
es['compare-details'].emit('click');flush();
assert.match(es['compare-grid'].className,/show-details/);
assert.equal(es['compare-details']['aria-pressed'],'true');
es['compare-details'].emit('click');flush();
assert.doesNotMatch(es['compare-grid'].className,/show-details/);
es['compare-close'].emit('click');flush();
assert.equal(es['window-label'].textContent,mobileTime);
assert.equal(es['temp-scope'].textContent,mobileScope);
// With a narrow screen and high DPR, cap backing canvas resolution for touch.
window.matchMedia=()=>({matches:true});window.devicePixelRatio=3;
window.requestAnimationFrame=f=>pending.push(f);handlers.resize();flush();
assert.equal(es['temp-chart'].width,1500);assert.equal(es['temp-chart'].height,420);
console.log('Dashboard V2.3: filtros móviles, lectura táctil, desplazamiento vertical, comparación compacta y DPR OK');
