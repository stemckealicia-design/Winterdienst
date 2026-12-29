#!/usr/bin/env python3
"""Machbarkeitstest: eigene Open-Meteo-Instanz auf diesem Server (einmalig, ca. 30 Minuten).

Wird vom Update-Agenten (root) gestartet, wenn in der App „Test starten“ gewählt wurde
(data/update/openmeteo-test-request). Ablauf:

  1. Vorprüfung: freier Speicher, freier Arbeitsspeicher, App läuft
  2. Docker-Abbild von Open-Meteo laden (ghcr.io/open-meteo/open-meteo)
  3. Instanz starten – begrenzt auf 1 CPU und 1,5 GB RAM, nur lokal erreichbar (127.0.0.1:8085),
     liest die Modelldaten aus Open-Meteos offenem Datenbestand (AWS, CC BY 4.0) mit 2 GB Zwischenspeicher
  4. Sieben Runden im Abstand von 5 Minuten: dieselbe Abfrage wie die App (alle Einsatzgebiete,
     alle Modelle, alle Variablen); gemessen werden Antwortzeit, Vollständigkeit je Modell,
     Arbeitsspeicher, CPU, Datenverkehr, Zwischenspeicher und ob die App weiter normal antwortet
  5. Aufräumen: Instanz, Zwischenspeicher und Abbild werden wieder entfernt

Das Ergebnis steht in data/update/openmeteo-test.json und wird in der App unter „Datenquellen“ angezeigt.
Die laufende App wird nicht verändert. Nur Python-Standardbibliothek.
"""
import json, os, re, shutil, sqlite3, subprocess, tempfile, time, urllib.parse, urllib.request
from datetime import datetime, timezone

APP = os.environ.get('WD_APP', '/opt/winterdienst')
OUT = os.path.join(APP, 'data/update/openmeteo-test.json')
VOLUME = 'wd-openmeteo-test'  # Docker-Volume: gehört dem Benutzer im Abbild (wie in der Open-Meteo-Anleitung)
DB = os.path.join(APP, 'data/winterdienst.db')
IMAGE = os.environ.get('WD_OM_IMAGE', 'ghcr.io/open-meteo/open-meteo:latest')
NAME = 'wd-openmeteo-test'
PORT = int(os.environ.get('WD_OM_PORT', '8085'))
ROUNDS = int(os.environ.get('WD_OM_ROUNDS', '7'))
INTERVAL = int(os.environ.get('WD_OM_INTERVAL', '300'))
MIN_DISK_GB = 6
MIN_MEM_MB = 1500
# wie src/sources/models.js (DEFAULT_MODELS) und src/sources/openmeteo.js (HOURLY_VARS)
MODELS = ['icon_d2', 'icon_eu', 'knmi_harmonie_arome_europe', 'ecmwf_ifs025', 'gfs_seamless', 'meteofrance_seamless', 'ukmo_seamless']
VARS = ['temperature_2m', 'dew_point_2m', 'relative_humidity_2m', 'precipitation', 'rain', 'showers', 'snowfall', 'snow_depth',
        'weather_code', 'precipitation_probability', 'soil_temperature_0cm', 'surface_temperature', 'freezing_level_height',
        'wind_speed_10m', 'cloud_cover']
KEY_VARS = ['temperature_2m', 'dew_point_2m', 'precipitation', 'snowfall']

state = {'status': 'running', 'startedAt': None, 'finishedAt': None, 'step': None, 'error': None,
         'config': {'image': IMAGE, 'rounds': ROUNDS, 'intervalMin': INTERVAL // 60, 'cacheGB': 2, 'memLimitMB': 1500, 'cpus': 1,
                    'models': MODELS, 'variables': len(VARS)},
         'host': {}, 'image': {}, 'rounds': [], 'samples': [], 'summary': None}


def now(): return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def save():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(OUT))
    with os.fdopen(fd, 'w') as f: json.dump(state, f, ensure_ascii=False, indent=1)
    os.chmod(tmp, 0o644)
    try: os.chown(tmp, 1000, 1000)
    except OSError: pass
    os.replace(tmp, OUT)


def step(text):
    state['step'] = text; save(); print(f'{now()} {text}', flush=True)


def run(cmd, timeout=600, check=True):
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if check and p.returncode != 0: raise RuntimeError(f"{' '.join(cmd[:3])}: {(p.stderr or p.stdout).strip()[-300:]}")
    return p.stdout


def mem_available_mb():
    with open('/proc/meminfo') as f:
        for line in f:
            if line.startswith('MemAvailable:'): return int(line.split()[1]) // 1024
    return None


def disk_free_gb(path):
    return round(shutil.disk_usage(path).free / 1e9, 1)


def du_mb():
    # tatsächlich belegter Platz des Zwischenspeichers (Datei ist spärlich angelegt)
    try: return round(int(run(['docker', 'exec', NAME, 'du', '-s', '--block-size=1', '/app/data'], check=False).split()[0]) / 1e6, 1)
    except Exception: return None


def logs():
    p = subprocess.run(['docker', 'logs', '--tail', '8', NAME], capture_output=True, text=True, timeout=60)
    return ' | '.join(x.strip() for x in (p.stdout + p.stderr).splitlines() if x.strip())[-400:] or 'keine Ausgabe'


def running():
    return run(['docker', 'inspect', '-f', '{{.State.Running}}', NAME], check=False).strip() == 'true'


def size_mb(text):
    m = re.match(r'([\d.]+)\s*([kKMG]i?B|B)', text.strip())
    if not m: return None
    v, u = float(m.group(1)), m.group(2).lower()
    return round(v * {'b': 1e-6, 'kb': 1e-3, 'kib': 1.024e-3, 'mb': 1, 'mib': 1.048576, 'gb': 1e3, 'gib': 1073.741824}[u], 1)


def docker_stats():
    out = run(['docker', 'stats', '--no-stream', '--format', '{{json .}}', NAME], timeout=60, check=False).strip()
    if not out: return None
    s = json.loads(out.splitlines()[0])
    rx = s.get('NetIO', '0B / 0B').split('/')[0]
    return {'at': now(), 'memMB': size_mb(s.get('MemUsage', '0B').split('/')[0]), 'cpuPct': float(s.get('CPUPerc', '0%').rstrip('%') or 0),
            'netRxMB': size_mb(rx), 'memAvailHostMB': mem_available_mb()}


def locations():
    con = sqlite3.connect(f'file:{DB}?mode=ro', uri=True, timeout=10)
    rows = con.execute('SELECT id, name, lat, lon FROM locations WHERE active = 1 ORDER BY id').fetchall()
    con.close()
    return [{'id': r[0], 'name': r[1], 'lat': r[2], 'lon': r[3]} for r in rows]


def get(url, timeout=120):
    t = time.monotonic()
    with urllib.request.urlopen(url, timeout=timeout) as r: body = r.read()
    return time.monotonic() - t, body


def app_ok():
    try:
        sec, body = get('http://127.0.0.1:8080/livez', 10)
        return {'ok': b'"ok":true' in body, 'sec': round(sec, 2)}
    except Exception as e:
        return {'ok': False, 'error': str(e)[:120]}


def query(loc):
    p = urllib.parse.urlencode({'latitude': loc['lat'], 'longitude': loc['lon'], 'hourly': ','.join(VARS), 'models': ','.join(MODELS),
                                'timezone': 'GMT', 'timeformat': 'unixtime', 'past_days': 1, 'forecast_days': 7, 'wind_speed_unit': 'kmh'})
    res = {'name': loc['name']}
    try:
        sec, body = get(f'http://127.0.0.1:{PORT}/v1/forecast?{p}')
        res.update({'sec': round(sec, 2), 'kb': round(len(body) / 1024, 1)})
        data = json.loads(body)
        h = data.get('hourly', {})
        t0 = time.time()
        idx = [i for i, t in enumerate(h.get('time', [])) if t0 <= t < t0 + 48 * 3600]
        models = {}
        for m in MODELS:
            def filled(v):
                arr = h.get(f'{v}_{m}') or []
                return sum(1 for i in idx if i < len(arr) and arr[i] is not None)
            key = {v: filled(v) for v in KEY_VARS}
            models[m] = {'hours': len(idx), 'key': key,
                         'varsWithData': sum(1 for v in VARS if filled(v) > 0)}
        res['models'] = models
    except Exception as e:
        res['error'] = str(e)[:200]
    return res


def per_day(rounds):
    # laufender Datenverkehr nach dem ersten Laden (Runde 1 → letzte Runde), hochgerechnet auf 24 Stunden
    pts = [(datetime.strptime(r['stats']['at'], '%Y-%m-%dT%H:%M:%SZ').timestamp(), r['stats']['netRxMB']) for r in rounds if r.get('stats') and r['stats'].get('netRxMB') is not None]
    if len(pts) < 2 or pts[-1][0] - pts[0][0] < 60: return None
    return round(max(0, pts[-1][1] - pts[0][1]) / (pts[-1][0] - pts[0][0]) * 86400)


def summarize():
    rounds = state['rounds']
    times = [q['sec'] for r in rounds for q in r['queries'] if 'sec' in q]
    first = [q['sec'] for q in rounds[0]['queries'] if 'sec' in q] if rounds else []
    warm = [q['sec'] for r in rounds[1:] for q in r['queries'] if 'sec' in q]
    errors = sum(1 for r in rounds for q in r['queries'] if 'error' in q)
    mem = [s['memMB'] for s in state['samples'] if s and s.get('memMB') is not None]
    cpu = [s['cpuPct'] for s in state['samples'] if s and s.get('cpuPct') is not None]
    rx = [s['netRxMB'] for s in state['samples'] if s and s.get('netRxMB') is not None]
    completeness = {}
    last = rounds[-1]['queries'] if rounds else []
    for m in MODELS:
        vals = [q['models'][m] for q in last if 'models' in q]
        if not vals: continue
        hours = max(v['hours'] for v in vals) or 1
        completeness[m] = {'tempPct': round(100 * min(v['key']['temperature_2m'] for v in vals) / hours),
                           'precipPct': round(100 * min(v['key']['precipitation'] for v in vals) / hours),
                           'varsWithData': min(v['varsWithData'] for v in vals)}
    app = [r['app'] for r in rounds]
    state['summary'] = {
        'queries': len(times), 'errors': errors,
        'firstSec': round(max(first), 1) if first else None,
        'warmSecAvg': round(sum(warm) / len(warm), 1) if warm else None, 'warmSecMax': round(max(warm), 1) if warm else None,
        'memPeakMB': max(mem) if mem else None, 'cpuAvgPct': round(sum(cpu) / len(cpu), 1) if cpu else None, 'cpuPeakPct': max(cpu) if cpu else None,
        'netRxMB': max(rx) if rx else None,
        'netRxPerDayMB': per_day(rounds),
        'cacheMB': max((r.get('cacheMB') or 0) for r in rounds) if rounds else None,
        'imageMB': state['image'].get('sizeMB'),
        'appOk': all(a.get('ok') for a in app), 'appSecMax': max((a.get('sec') or 0) for a in app) if app else None,
        'memAvailMinMB': min((s.get('memAvailHostMB') or 0) for s in state['samples'] if s) if state['samples'] else None,
        'completeness': completeness,
    }


def cleanup():
    run(['docker', 'rm', '-f', NAME], check=False, timeout=120)
    run(['docker', 'volume', 'rm', '-f', VOLUME], check=False, timeout=120)
    run(['docker', 'rmi', IMAGE], check=False, timeout=300)


def main():
    state['startedAt'] = now()
    step('Vorprüfung')
    state['host'] = {'arch': os.uname().machine, 'cpus': os.cpu_count(), 'memAvailMB': mem_available_mb(), 'diskFreeGB': disk_free_gb(APP)}
    if state['host']['diskFreeGB'] < MIN_DISK_GB: raise RuntimeError(f"Zu wenig freier Speicher ({state['host']['diskFreeGB']} GB, nötig {MIN_DISK_GB} GB)")
    if (state['host']['memAvailMB'] or 0) < MIN_MEM_MB: raise RuntimeError(f"Zu wenig freier Arbeitsspeicher ({state['host']['memAvailMB']} MB, nötig {MIN_MEM_MB} MB)")
    if not app_ok().get('ok'): raise RuntimeError('Die App antwortet nicht – Test nicht gestartet')
    locs = locations()
    if not locs: raise RuntimeError('Keine aktiven Einsatzgebiete')

    step('Lade Open-Meteo-Abbild')
    t = time.monotonic()
    run(['docker', 'pull', '-q', IMAGE], timeout=1200)
    state['image'] = {'pullSec': round(time.monotonic() - t), 'sizeMB': round(int(run(['docker', 'image', 'inspect', '-f', '{{.Size}}', IMAGE]).strip()) / 1e6)}

    step('Starte Testinstanz')
    run(['docker', 'rm', '-f', NAME], check=False)
    run(['docker', 'volume', 'rm', '-f', VOLUME], check=False)
    run(['docker', 'run', '-d', '--name', NAME, '--memory', '1500m', '--memory-swap', '1500m', '--cpus', '1',
         '-v', f'{VOLUME}:/app/data', '-e', 'REMOTE_DATA_DIRECTORY=https://openmeteo.s3.amazonaws.com/data/', '-e', 'CACHE_SIZE=2GB',
         '-p', f'127.0.0.1:{PORT}:8080', IMAGE])
    last = None
    for _ in range(40):
        time.sleep(5)
        if not running(): raise RuntimeError('Testinstanz beendet sich: ' + logs())
        try:
            get(f'http://127.0.0.1:{PORT}/v1/forecast?latitude=52.27&longitude=10.52&hourly=temperature_2m&models=icon_d2', 60); break
        except Exception as e: last = str(e)[:120]
    else:
        raise RuntimeError(f'Testinstanz antwortet nicht ({last}): ' + logs())

    for n in range(ROUNDS):
        step(f'Runde {n + 1} von {ROUNDS}')
        r = {'at': now(), 'queries': [query(l) for l in locs]}
        r['stats'] = docker_stats(); r['cacheMB'] = du_mb(); r['app'] = app_ok()
        state['rounds'].append(r); state['samples'].append(r['stats']); save()
        if n < ROUNDS - 1:
            end = time.monotonic() + INTERVAL
            while time.monotonic() < end:
                time.sleep(min(30, max(1, end - time.monotonic())))
                state['samples'].append(docker_stats())
    summarize()
    state['status'] = 'ok'


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        state['status'] = 'failed'; state['error'] = str(e)[:400]
        if state['rounds']:
            try: summarize()
            except Exception: pass
    finally:
        step('Aufräumen')
        try: cleanup()
        except Exception as e: print('Aufräumen:', e, flush=True)
        state['finishedAt'] = now(); state['step'] = None
        state['host']['diskFreeAfterGB'] = disk_free_gb(APP)
        save()
        print(f"{now()} Ergebnis: {state['status']} {state['error'] or ''}", flush=True)
