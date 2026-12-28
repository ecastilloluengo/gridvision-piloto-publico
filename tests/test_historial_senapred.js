const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {hsRange,hsWeek,hsReport,hsSheets,hsXlsx}=require('../senapred-historial.js');
const data=JSON.parse(fs.readFileSync(require('node:path').join(__dirname,'../data/historial_senapred.json')));
test('periodos y semana ISO',()=>{assert.deepEqual(hsRange('week','2026-12-28'),['2026-12-28','2027-01-03']);assert.deepEqual(hsWeek('2026-12-21'),[52,2026]);assert.deepEqual(hsRange('month','2028-02-15'),['2028-02-01','2028-02-29'])});
test('un evento compartido se cuenta una vez',()=>{
 const fixture={eventos:{a:{inicio:'2026-12-16',region:'Los Lagos',dias:{'2026-12-21':{Capullo:'ATP',Pulelfu:'ATP'},'2026-12-22':{Capullo:'AMARILLA',Pulelfu:'ATP'}},publicaciones:{}}},cobertura:{}};
 const r=hsReport(fixture,'2026-12-21','2026-12-27');
 assert.equal(r.total.total,1);assert.equal(r.total.AMARILLA,1);assert.equal(r.byAsset.Capullo.total,1);assert.equal(r.byAsset.Pulelfu.ATP,1);assert.equal(r.arrastre,1);
 assert.equal(hsReport(fixture,'2026-12-21','2026-12-27','Pulelfu').total.ATP,1);
});
test('exportacion XLSX',()=>{const r=hsReport(data,'2026-12-21','2026-12-27');const bytes=hsXlsx(hsSheets(r,'2026-12-21','2026-12-27',{},data));assert.equal(Buffer.from(bytes).readUInt32LE(0),0x04034b50);assert.ok(bytes.length>1000)});
