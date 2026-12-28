"""R7B: cache persistente de ultimas consultas completas Lo Aguirre.
No realiza conexiones de red ni almacena credenciales. Un snapshot por periodo.
"""
import json
import math
import os
import sqlite3
import time
from contextlib import closing
from datetime import datetime
from pathlib import Path

RANGES = {1: 5, 7: 15, 30: 60}
DAY_MS = 86400000
EQUIPOS = frozenset(('INV 60 kW', 'INV 40 kW', 'INV 50 kW'))
FIELDS = ('inverterTemperature', 'totalActivePower', 'acPower1', 'acPower2', 'acPower3',
          'acVoltage1', 'acVoltage2', 'acVoltage3', 'acCurrent1', 'acCurrent2', 'acCurrent3',
          'gridFrequency', 'acFrequency1', 'acFrequency2', 'acFrequency3', 'totalPowerFactor', 'potencia_kw')
LEGACY_COUNTERS = ('sin_fecha', 'fuera_intervalo', 'duplicados_conflictivos')
TIME_COUNTERS = ('horas_corregidas', 'horas_sin_local', 'horas_no_verificables')
COUNTERS = LEGACY_COUNTERS + TIME_COUNTERS
TIME_ORIGINS = ('local_coincidente','local_corregida','utc_sin_local')


def zero_unverified(row):
    return row.get('inverterTemperature') == 0 and all(row.get(k) == 0 for k in (
        'acVoltage1','acVoltage2','acVoltage3','acCurrent1','acCurrent2','acCurrent3',
        'potencia_kw','acFrequency1','totalPowerFactor'))


def _period(days):
    if type(days) is not int or days not in RANGES:
        raise ValueError('Periodo no permitido')
    return days


def _validate(days, start_ms, end_ms, blocks, rows, counters):
    _period(days)
    if type(start_ms) is not int or type(end_ms) is not int or start_ms < 0 or end_ms-start_ms != days*DAY_MS:
        raise ValueError('Ventana invalida')
    if type(blocks) is not int or blocks != days*2:
        raise ValueError('Consulta incompleta: no se reemplaza respaldo')
    if not isinstance(rows,list) or not 0 < len(rows) <= 10000:
        raise ValueError('Cantidad de registros invalida')
    if not isinstance(counters,dict) or set(counters) not in (set(LEGACY_COUNTERS),set(COUNTERS)) or any(type(v) is not int or v < 0 for v in counters.values()):
        raise ValueError('Contadores de calidad invalidos')
    clean=[]; seen=set()
    for row in rows:
        if not isinstance(row,dict) or row.get('equipo') not in EQUIPOS:
            raise ValueError('Equipo no reconocido')
        stamp=row.get('ms'); eq=row['equipo']
        if type(stamp) is not int or not start_ms <= stamp <= end_ms:
            raise ValueError('Fecha fuera de ventana')
        if (eq,stamp) in seen: raise ValueError('Registro duplicado')
        seen.add((eq,stamp))
        local=row.get('local')
        if local not in (None,''):
            if not isinstance(local,str) or len(local)>40: raise ValueError('Fecha local invalida')
            datetime.fromisoformat(local.replace('Z','+00:00'))
        source=row.get('origen_potencia','')
        if source not in ('','totalActivePower','suma_fases'): raise ValueError('Origen de potencia invalido')
        item={'equipo':eq,'ms':stamp,'local':local,'origen_potencia':source}
        if set(TIME_COUNTERS).issubset(counters):
            origin=row.get('origen_hora'); original=row.get('data_time_original')
            if origin not in TIME_ORIGINS or not isinstance(original,str) or len(original)>40:
                raise ValueError('Origen horario invalido')
            original_dt=datetime.fromisoformat(original.replace('Z','+00:00'))
            if original_dt.tzinfo is None:
                raise ValueError('Fecha UTC original sin zona')
            offset=int(original_dt.timestamp()*1000)-stamp
            if offset != (3600000 if origin=='local_corregida' else 0):
                raise ValueError('Desfase horario invalido')
            if origin!='utc_sin_local' and not local:
                raise ValueError('Falta fecha local')
            item.update(origen_hora=origin,data_time_original=original)
        for k in FIELDS:
            v=row.get(k)
            if v is not None and (type(v) not in (int,float) or not math.isfinite(v)):
                raise ValueError('Medicion no numerica')
            item[k]=v
        # Solo campos permitidos; nunca guardar respuesta completa, cabeceras o tokens.
        clean.append(item)
    if set(TIME_COUNTERS).issubset(counters):
        for counter,origin in (('horas_corregidas','local_corregida'),('horas_sin_local','utc_sin_local')):
            if counters[counter]!=sum(r['origen_hora']==origin for r in clean):
                raise ValueError('Contador horario inconsistente')
    clean.sort(key=lambda r:(r['ms'],r['equipo']))
    return clean


class HistoryStore:
    def __init__(self, directory=None, clock=time.time):
        if directory is None: directory=os.environ.get('SOLAX_DEV_CACHE_DIR','')
        if not directory or not Path(directory).is_absolute():
            raise ValueError('Configurar SOLAX_DEV_CACHE_DIR como ruta absoluta privada')
        root=Path(directory).resolve()
        repo=Path(__file__).resolve().parent
        if root==repo or repo in root.parents:
            raise ValueError('Cache debe quedar fuera del repositorio')
        root.mkdir(parents=True,exist_ok=True,mode=0o700)
        self.path=root/'lo_aguirre_v52.sqlite3'
        if self.path.is_symlink(): raise ValueError('Archivo de cache no permitido')
        self.clock=clock
        with closing(self._connect()) as db, db:
            db.execute('''CREATE TABLE IF NOT EXISTS snapshots (
                days INTEGER PRIMARY KEY CHECK(days IN (1,7,30)),
                end_ms INTEGER NOT NULL, completed_ms INTEGER NOT NULL,
                payload TEXT NOT NULL)''')
        if os.name=='posix': self.path.chmod(0o600)

    def _connect(self):
        return sqlite3.connect(str(self.path),timeout=10)

    def save_complete(self, days, start_ms, end_ms, blocks, rows, counters):
        """Guardar solo despues de recibir todos los bloques y validar registros.
        La cobertura real puede ser parcial: los faltantes no se inventan.
        """
        clean=_validate(days,start_ms,end_ms,blocks,rows,counters)
        completed_ms=int(self.clock()*1000)
        if completed_ms < end_ms: raise ValueError('Fecha de finalizacion invalida')
        payload=json.dumps({'schema':1,'days':days,'interval_min':RANGES[days],
             'start_ms':start_ms,'end_ms':end_ms,'blocks':blocks,'completed_ms':completed_ms,
             'counters':dict(counters),'rows':clean},ensure_ascii=False,allow_nan=False,separators=(',',':'))
        with closing(self._connect()) as db, db:
            cur=db.execute('''INSERT INTO snapshots(days,end_ms,completed_ms,payload) VALUES(?,?,?,?)
               ON CONFLICT(days) DO UPDATE SET end_ms=excluded.end_ms,completed_ms=excluded.completed_ms,payload=excluded.payload
               WHERE excluded.end_ms>=snapshots.end_ms AND excluded.completed_ms>=snapshots.completed_ms''',
               (days,end_ms,completed_ms,payload))
            return cur.rowcount==1

    def load(self, days):
        _period(days)
        with closing(self._connect()) as db:
            result=db.execute('SELECT payload FROM snapshots WHERE days=?',(days,)).fetchone()
        if result is None: return None
        data=json.loads(result[0])
        if data.get('schema')!=1 or data.get('days')!=days or data.get('interval_min')!=RANGES[days]:
            raise ValueError('Version de cache incompatible')
        data['rows']=_validate(days,data['start_ms'],data['end_ms'],data['blocks'],data['rows'],data['counters'])
        return data

    def fresh(self, days, ttl_seconds=900):
        snapshot=self.load(days)
        if snapshot is None: return False
        age=self.clock()-snapshot['completed_ms']/1000
        return 0 <= age < ttl_seconds
