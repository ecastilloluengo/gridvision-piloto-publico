"""V5.2 R7F: renderizar exclusivamente snapshots validados, sin consultas ni credenciales."""
import csv
import html as htm
import io
import math
import statistics
from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from solax_historico_store_v52 import RANGES, FIELDS, zero_unverified

LABELS=('INV 60 kW','INV 40 kW','INV 50 kW')
try:
    TZ=ZoneInfo('America/Santiago'); TZ_LABEL='Chile continental'
except ZoneInfoNotFoundError:
    TZ=timezone.utc; TZ_LABEL='UTC (zona America/Santiago no disponible)'

def iso(ms):return datetime.fromtimestamp(ms/1000,timezone.utc).isoformat(timespec='seconds')

def fmt_csv(v):return '' if v is None else (format(v,'.6f').rstrip('0').rstrip('.').replace('.',',') if isinstance(v,float) else str(v))

def localtime(ms):return datetime.fromtimestamp(ms/1000,TZ).strftime('%d/%m/%Y %H:%M:%S')

def temp(r):return None if zero_unverified(r) else r['inverterTemperature']

def pearson(pairs):
    if len(pairs)<2:return None
    x,y=zip(*pairs); a=statistics.mean(x); b=statistics.mean(y)
    d=math.sqrt(sum((v-a)**2 for v in x)*sum((v-b)**2 for v in y))
    return sum((v-a)*(w-b) for v,w in pairs)/d if d else None

def rounded_bounds(vals,field):
    low, high=min(vals),max(vals)
    step=20 if field=='temperature' else 10
    while (max(0,high)-min(0,low))/step>12:step*=2
    lo=min(0,math.floor(low/step)*step)
    hi=max(step,math.ceil(high/step)*step)
    return lo,hi,step

def chart(rows,start,end,interval,field,title,unit):
    getter=(lambda r:r['inverterTemperature']) if field=='temperature' else lambda r:r['potencia_kw']
    vals=[getter(r) for r in rows if getter(r) is not None]
    if not vals:return '<p>Sin datos para este gráfico.</p>'
    lo,hi,step=rounded_bounds(vals,field)
    X=lambda t:70+(t-start)/(end-start)*890
    Y=lambda v:250-(v-lo)/(hi-lo)*210
    svg=['<svg viewBox="0 0 1000 290" role="img" aria-label="'+htm.escape(title)+'">']
    for v in range(lo,hi+1,step):
        y=Y(v);svg.append(f'<path d="M70 {y:.2f}H960" stroke="#dce5e9"/><text x="62" y="{y+4:.2f}" text-anchor="end">{v:d}</text>')
    for j in range(7):
        t=start+(end-start)*j/6; x=X(t);lab=datetime.fromtimestamp(t/1000,TZ).strftime('%d/%m %H:%M');svg.append(f'<text x="{x:.2f}" y="275" text-anchor="middle">{lab}</text>')
    svg.append(f'<text x="70" y="22">{htm.escape(title)} ({unit})</text>')
    colors=['#2576ae','#e18125','#368c54']
    for label,color in zip(LABELS,colors):
        seq=sorted((r for r in rows if r['equipo']==label),key=lambda r:r['ms']);parts=[];prev=None
        for r in seq:
            v=getter(r);t=r['ms']
            if v is None:prev=None;continue
            if prev is None or t-prev>interval*60000*1.5:parts.append(f'M{X(t):.2f} {Y(v):.2f}l.01 0')
            else:parts.append(f'L{X(t):.2f} {Y(v):.2f}')
            prev=t
        svg.append(f'<path d="{" ".join(parts)}" stroke="{color}" stroke-width="1.8" stroke-linecap="round" fill="none"/>')
    return ''.join(svg)+'</svg>'
def make_outputs(rows,start,end,days,notes):
    interval=RANGES[days];table=[]
    def fmt(v,d=1):return '—' if v is None else f'{v:.{d}f}'.replace('.',',')
    for label in LABELS:
        rr=[r for r in rows if r['equipo']==label];valid=[r for r in rr if temp(r) is not None];v=[temp(r) for r in valid]
        pairs=[(r['potencia_kw'],temp(r)) for r in valid if r['potencia_kw'] is not None and r['potencia_kw']>0]
        first=min((r['ms'] for r in valid if temp(r)==max(v)),default=None) if v else None
        cells=[label,fmt(min(v) if v else None),fmt(statistics.mean(v) if v else None),fmt(max(v) if v else None),localtime(first) if first else '—',str(len(pairs)),fmt(pearson(pairs),3)]
        table.append('<tr>'+''.join(f'<td>{htm.escape(c)}</td>' for c in cells)+'</tr>')
    note=f'{len(rows)} registros únicos. {sum(zero_unverified(r) for r in rows)} ceros térmicos con tensión, corriente, potencia, frecuencia L1 y FP en cero excluidos del cálculo térmico, pero visibles en el gráfico como valores reportados, no como temperatura física confirmada. No se interpolan faltantes. Pearson calculado con pares válidos y potencia positiva. Potencia histórica: total informado o suma de las tres fases, según origen del CSV.'
    if rows and all(r.get('origen_hora') for r in rows):
        note += f" Horario: {sum(r.get('origen_hora')=='local_corregida' for r in rows)} registros ajustados a la fecha local SolaX; {sum(r.get('origen_hora')=='utc_sin_local' for r in rows)} sin fecha local. Ambas fechas de origen constan en CSV."
    else:
        note += ' Respaldo anterior: sin validación comparativa de fechas SolaX; el horario puede contener desfases.'
    legend='<span style="color:#2576ae">● INV 60 kW</span>　<span style="color:#e18125">● INV 40 kW</span>　<span style="color:#368c54">● INV 50 kW</span>'
    doc=f'''<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lo Aguirre · Histórico R7F.1</title><style>body{{font:14px system-ui;background:#ecf1f4;color:#153246;margin:28px auto;max-width:1100px;padding:0 18px}}section{{background:white;border:1px solid #d3dfe5;border-radius:10px;padding:18px;margin:16px 0}}h1{{font-size:25px}}h2{{font-size:18px}}table{{border-collapse:collapse;width:100%;min-width:640px}}th,td{{padding:11px 8px;text-align:left;border-bottom:1px solid #dce5e9}}th{{font-size:12px}}td{{font-size:13px}}.scroll{{overflow-x:auto}}svg{{width:100%;height:auto}}svg text{{font-size:11px;fill:#153246}}p{{line-height:1.5}}small{{color:#526875}}</style><small>PORTAL PECKET ENERGY · DIAGNÓSTICO TÉCNICO · V5.2 R7F.1</small><h1>PFV ICV Lo Aguirre | Revisión térmica de {'24 h' if days==1 else str(days)+' días'}</h1><p>{localtime(start)} — {localtime(end)} · {TZ_LABEL} · Intervalo: {interval} min · SolaX Developer</p><p>Histórico consultado; no representa telemetría en vivo. Los máximos son de muestras disponibles, no máximos continuos.</p><section><h2>Resumen depurado</h2><div class="scroll"><table><thead><tr>{''.join('<th>'+x+'</th>' for x in ['Inversor','Temp. mín. (°C)','Temp. media (°C)','Temp. máx. (°C)','Hora del primer máximo','Muestras en generación','Correlación T/P (r)'])}</tr></thead><tbody>{''.join(table)}</tbody></table></div><p>{note}</p><p>{htm.escape(notes)}</p></section><section><h2>Evolución térmica y eléctrica</h2>{legend}{chart(rows,start,end,interval,'temperature','Temperatura de inversores · valores reportados','°C')}{chart(rows,start,end,interval,'power','Potencia AC','kW')}</section><section><small>Sin umbrales térmicos de alarma validados. Los datos de intervalos distintos no son directamente comparables para máximos y cantidad de muestras.</small></section></html>'''
    out=io.StringIO();fields=['equipo','fecha_utc','fecha_local_solax','temperatura_c','temperatura_para_analisis_c','calidad_termica','potencia_kw','origen_potencia']+[k for k in FIELDS if k not in ('inverterTemperature','potencia_kw')]+['data_time_original','origen_hora'];w=csv.DictWriter(out,fieldnames=fields,delimiter=';');w.writeheader()
    for r in rows:
        record={'equipo':r['equipo'],'fecha_utc':iso(r['ms']),'fecha_local_solax':r['local'],'temperatura_c':fmt_csv(r['inverterTemperature']),'temperatura_para_analisis_c':fmt_csv(temp(r)),'calidad_termica':'no verificable' if zero_unverified(r) else 'sin dato' if temp(r) is None else 'reportada','potencia_kw':fmt_csv(r['potencia_kw']),'origen_potencia':r['origen_potencia']};record.update({k:fmt_csv(r[k]) for k in fields[8:-2]});record.update(data_time_original=r.get('data_time_original'),origen_hora=r.get('origen_hora','utc_legacy'));w.writerow(record)
    return doc.encode('utf-8'),out.getvalue().encode('utf-8-sig')
