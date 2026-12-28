"""XLSX del mismo snapshot SQLite. Sin red, sin credenciales, sin archivos temporales."""
import io
import statistics
import threading
from datetime import datetime, timezone
import xlsxwriter
from solax_historico_store_v52 import FIELDS, RANGES, zero_unverified
from solax_report_v52 import LABELS, TZ, TZ_LABEL, temp, pearson

EXTRA = tuple(k for k in FIELDS if k not in ('inverterTemperature','potencia_kw'))
HEADERS = ('Equipo','Fecha UTC usada','Fecha Chile usada','Fecha local SolaX (original)',
           'Temperatura reportada (°C)','Temperatura análisis (°C)','Calidad térmica',
           'Potencia activa (kW)','Origen potencia') + EXTRA + ('dataTime original (SolaX)','Origen hora')
COLORS = ('#2576AE','#E18125','#368C54')
_lock=threading.Lock()
_cache={}

class ExcelBusy(Exception):
    pass

def dt(ms,zone=timezone.utc):
    return datetime.fromtimestamp(ms/1000,zone).replace(tzinfo=None)

def make_excel(snap,days):
    # One builder per process; at most one cached file per supported period.
    if not _lock.acquire(blocking=False):
        raise ExcelBusy('Exportación en curso')
    try:
        key=(snap.get('completed_ms'),snap['start_ms'],snap['end_ms'])
        if key[0] is not None and days in _cache and _cache[days][0]==key:
            return _cache[days][1]
        data=_build(snap,days)
        if key[0] is not None:_cache[days]=(key,data)
        return data
    finally:_lock.release()

def _build(snap,days):
    interval=RANGES[days]
    rows=sorted(snap['rows'],key=lambda r:(r['ms'],r['equipo']))
    groups={label:[r for r in rows if r['equipo']==label] for label in LABELS}
    buf=io.BytesIO()
    wb=xlsxwriter.Workbook(buf,{'in_memory':True,'strings_to_formulas':False,'strings_to_urls':False})
    wb.set_properties({'title':'PFV Lo Aguirre | Histórico térmico y eléctrico','company':'Pecket Energy','comments':'SolaX Developer / snapshot SQLite; no telemetría en vivo.'})
    title=wb.add_format({'bold':True,'font_size':17,'font_color':'#FFFFFF','bg_color':'#15364A','valign':'vcenter'})
    sub=wb.add_format({'font_color':'#496779','text_wrap':True,'valign':'vcenter'})
    hdr=wb.add_format({'bold':True,'bg_color':'#245571','font_color':'#FFFFFF','text_wrap':True,'valign':'vcenter','border':0})
    num=wb.add_format({'num_format':'0.00;-0.00;0.00','font_color':'#174C36'})
    dformat=wb.add_format({'num_format':'dd/mm/yyyy hh:mm:ss','font_color':'#174C36'})
    pct=wb.add_format({'num_format':'0.00%'})
    corr=wb.add_format({'num_format':'0.000'})
    warning=wb.add_format({'bg_color':'#FFF2CC','font_color':'#805400'})
    label_fmt=wb.add_format({'bold':True,'font_color':'#15364A'})
    summary=wb.add_worksheet('RESUMEN'); data=wb.add_worksheet('DATA')
    sheets={label:wb.add_worksheet(label) for label in LABELS}
    graph=wb.add_worksheet('GRÁFICOS'); quality=wb.add_worksheet('CALIDAD DE DATOS')
    def top(ws,text,last=8):
        ws.hide_gridlines(2);ws.merge_range(0,0,0,last,text,title);ws.set_row(0,30)
    def tab(ws,headers,row=3):
        ws.write_row(row,0,headers,hdr);ws.set_row(row,32)
    def dataset(ws,rr):
        top(ws,'LO AGUIRRE | '+ws.name,len(HEADERS)-1)
        ws.merge_range(1,0,1,len(HEADERS)-1,'Fuente: SolaX Developer · Datos reportados; sin interpolación. Fechas UTC y zona '+TZ_LABEL,sub)
        tab(ws,HEADERS);ws.freeze_panes(4,1);ws.autofilter(3,0,3+len(rr),len(HEADERS)-1)
        ws.set_column(0,0,15);ws.set_column(1,3,24);ws.set_column(4,5,20,num);ws.set_column(6,6,19);ws.set_column(7,7,18,num);ws.set_column(8,8,20);ws.set_column(9,len(HEADERS)-3,17,num);ws.set_column(len(HEADERS)-2,len(HEADERS)-1,30)
        for i,r in enumerate(rr,4):
            ws.write(i,0,r['equipo']);ws.write_datetime(i,1,dt(r['ms']),dformat);ws.write_datetime(i,2,dt(r['ms'],TZ),dformat)
            ws.write(i,3,r.get('local'));ws.write(i,4,r['inverterTemperature'],num);ws.write(i,5,temp(r),num)
            state='no verificable' if zero_unverified(r) else 'sin dato' if temp(r) is None else 'reportada'
            ws.write(i,6,state);ws.write(i,7,r['potencia_kw'],num);ws.write(i,8,r.get('origen_potencia'))
            for j,k in enumerate(EXTRA,9):ws.write(i,j,r[k],num)
            ws.write(i,len(HEADERS)-2,r.get('data_time_original'));ws.write(i,len(HEADERS)-1,r.get('origen_hora','utc_legacy'))
        if rr:ws.conditional_format(4,6,3+len(rr),6,{'type':'text','criteria':'containing','value':'no verificable','format':warning})
    dataset(data,rows)
    for label in LABELS:dataset(sheets[label],groups[label])
    top(summary,'PORTAL PECKET ENERGY | LO AGUIRRE')
    summary.set_column('A:A',18);summary.set_column('B:F',17);summary.set_column('G:G',25);summary.set_column('H:I',20)
    summary.merge_range('A2:I2',f'Histórico de {days} día(s) · {interval} min · SolaX Developer · {len(rows)} registros únicos',sub)
    summary.merge_range('A3:I3',f'Ventana UTC: {dt(snap["start_ms"]):%d/%m/%Y %H:%M:%S} — {dt(snap["end_ms"]):%d/%m/%Y %H:%M:%S} · No es telemetría en vivo.',sub)
    summary.set_row(2,27)
    tab(summary,['Equipo','Registros','Temp. mín. °C','Temp. media °C','Temp. máx. °C','Potencia máx. kW','Primer máximo térmico UTC','Muestras en generación','Correlación T/P'])
    pairs_by={}
    for i,label in enumerate(LABELS,4):
        rr=groups[label];valid=[r for r in rr if temp(r) is not None];v=[temp(r) for r in valid];p=[r['potencia_kw'] for r in rr if r['potencia_kw'] is not None]
        pairs=[(r['potencia_kw'],temp(r)) for r in valid if r['potencia_kw'] is not None and r['potencia_kw']>0];pairs_by[label]=pairs
        summary.write_row(i,0,[label,len(rr)])
        for j,val in enumerate([min(v) if v else None,statistics.mean(v) if v else None,max(v) if v else None,max(p) if p else None],2):summary.write(i,j,val,num)
        if v:summary.write_datetime(i,6,dt(min(r['ms'] for r in valid if temp(r)==max(v))),dformat)
        summary.write(i,7,len(pairs));summary.write(i,8,pearson(pairs),corr)
    summary.merge_range('A9:I10','Estadísticas calculadas sobre el snapshot exportado. Los ceros térmicos no verificables se excluyen solo del análisis; se conservan en DATA y en los gráficos de valores reportados.',sub)
    summary.merge_range('A12:I13','Los máximos son de muestras disponibles, no máximos continuos. No hay umbrales de alarma validados. Correlación Pearson con potencia positiva y temperatura válida.',sub)
    top(quality,'CALIDAD | COBERTURA Y REGISTROS')
    quality.set_column('A:A',18);quality.set_column('B:G',22);quality.set_column('H:I',20)
    quality.merge_range('A2:I2','Cobertura nominal = registros / (duración del período ÷ intervalo). No equivale a disponibilidad operacional.',sub)
    quality.set_row(1,30);tab(quality,['Equipo','Muestras nominales','Registros','Cobertura nominal','Ceros no verificables','Temperatura sin dato','Temperatura analizable'])
    expected=days*1440//interval
    for i,label in enumerate(LABELS,4):
        rr=groups[label];quality.write_row(i,0,[label,expected,len(rr)]);quality.write(i,3,len(rr)/expected,pct);quality.write_row(i,4,[sum(zero_unverified(r) for r in rr),sum(r['inverterTemperature'] is None for r in rr),sum(temp(r) is not None for r in rr)])
    quality.write(8,0,'Validación de consulta',label_fmt)
    for i,(k,desc) in enumerate([('sin_fecha','Registros sin fecha válida'),('fuera_intervalo','Registros fuera de intervalo'),('duplicados_conflictivos','Duplicados conflictivos'),('horas_corregidas','Horas ajustadas a fecha local'),('horas_sin_local','Registros sin fecha local'),('horas_no_verificables','Hora inconsistente descartada')],10):
        quality.merge_range(i,0,i,2,desc);quality.write(i,3,snap.get('counters',{}).get(k))
    quality.merge_range('A18:I19','Horario validado con fecha local SolaX; conservar las fechas originales en DATA.' if 'horas_corregidas' in snap.get('counters',{}) else 'Respaldo anterior: sin validación comparativa de fechas SolaX; el horario puede contener desfases.',sub)
    quality.merge_range('A20:I21','Las muestras faltantes no se completan. Un cero térmico se considera no verificable únicamente bajo el criterio eléctrico del portal. La cobertura nominal puede exceder 100% por muestreo en ambos extremos.',sub)
    top(graph,'EVOLUCIÓN TÉRMICA Y ELÉCTRICA | UTC',11);graph.set_column('A:L',12)
    graph.merge_range('A2:L2','Puntos reportados, sin unir faltantes ni interpolar. Correlación: solo pares válidos con generación positiva.',sub)
    for k,(name,col,axis) in enumerate([('Temperatura reportada',4,'Temperatura (°C)'),('Potencia activa',7,'Potencia (kW)')]):
        c=wb.add_chart({'type':'scatter'})
        for label,color in zip(LABELS,COLORS):
            n=len(groups[label]);
            if n:c.add_series({'name':label,'categories':[label,4,1,3+n,1],'values':[label,4,col,3+n,col],'marker':{'type':'circle','size':2,'border':{'none':True},'fill':{'color':color}},'line':{'none':True}})
        if not any(groups.values()):continue
        c.set_title({'name':name});c.set_x_axis({'name':'Fecha UTC','num_format':'dd/mm hh:mm','min':dt(snap['start_ms']),'max':dt(snap['end_ms'])});c.set_y_axis({'name':axis});c.set_legend({'position':'bottom'});c.set_size({'width':900,'height':350});graph.insert_chart(3+k*19,0,c)
    c=wb.add_chart({'type':'scatter'});has_pairs=False
    for i,(label,color) in enumerate(zip(LABELS,COLORS)):
        pairs=pairs_by[label];col=i*2;graph.write_row(63,col,[label+' kW',label+' °C'],hdr)
        for j,pair in enumerate(pairs,64):graph.write_row(j,col,pair,num)
        if pairs:
            has_pairs=True;c.add_series({'name':label,'categories':[graph.name,64,col,63+len(pairs),col],'values':[graph.name,64,col+1,63+len(pairs),col+1],'marker':{'type':'circle','size':3,'border':{'none':True},'fill':{'color':color}},'line':{'none':True}})
    if has_pairs:
        c.set_title({'name':'Correlación temperatura / potencia'});c.set_x_axis({'name':'Potencia (kW)'});c.set_y_axis({'name':'Temperatura (°C)'});c.set_legend({'position':'bottom'});c.set_size({'width':900,'height':350});graph.insert_chart(41,0,c)
    else:graph.write(41,0,'Sin pares válidos en generación')
    wb.close();return buf.getvalue()
