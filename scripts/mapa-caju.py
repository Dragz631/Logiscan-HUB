"""Monta src/web/mapa/caju.json a partir do OpenStreetMap (dados publicos, ODbL: a tela credita a fonte).
uso: python scripts/mapa-caju.py osm.json   (osm.json = resposta da Overpass para o retangulo do Caju, `out geom`)
Coordenadas viram metros a partir do canto de cima, a esquerda: conta de distancia e de area fica direta."""
import json, math, sys
N, S, O, L = -22.8690, -22.8900, -43.2330, -43.2040
KX = 111320 * math.cos(math.radians(22.88)); KY = 110574
xy = lambda p: (round((p['lon'] - O) * KX, 1), round((N - p['lat']) * KY, 1))
W, H = round((L - O) * KX), round((N - S) * KY)
d = json.load(open(sys.argv[1], encoding='utf-8'))['elements']
def dentro(p, poli):
    c = False; j = len(poli) - 1
    for i in range(len(poli)):
        (xi, yi), (xj, yj) = poli[i], poli[j]
        if (yi > p[1]) != (yj > p[1]) and p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi: c = not c
        j = i
    return c
def simples(pts, tol):
    if len(pts) < 3: return pts
    (ax, ay), (bx, by) = pts[0], pts[-1]; n = math.hypot(bx - ax, by - ay); m, k = 0, 0
    for i in range(1, len(pts) - 1):
        x, y = pts[i]; e = abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / n if n else math.hypot(x - ax, y - ay)
        if e > m: m, k = e, i
    return simples(pts[:k + 1], tol)[:-1] + simples(pts[k:], tol) if m > tol else [pts[0], pts[-1]]
plano = lambda pts: [v for p in pts for v in p]
fora = lambda pts: all(x < -80 or y < -80 or x > W + 80 or y > H + 80 for x, y in pts)
cemiterios = [[xy(p) for p in e['geometry']] for e in d if e.get('tags', {}).get('landuse') == 'cemetery' and 'geometry' in e]
TIPO = {'motorway': 0, 'trunk': 0, 'motorway_link': 0, 'trunk_link': 0, 'busway': 0, 'primary': 1, 'secondary': 1, 'tertiary': 1, 'secondary_link': 1,
        'residential': 2, 'unclassified': 2, 'living_street': 2, 'pedestrian': 2, 'service': 3, 'footway': 3, 'steps': 3, 'path': 3, 'track': 3}
ruas, casas, agua, bairros = [], [], [], []
for e in d:
    t, g = e.get('tags', {}), e.get('geometry')
    if e['type'] != 'way' or not g: continue
    pts = [xy(p) for p in g]
    if fora(pts): continue
    if t.get('highway') in TIPO:
        k, nome = TIPO[t['highway']], t.get('name')
        if t.get('bridge') and k == 0: k = 0
        meio = pts[len(pts) // 2]
        if not nome and any(dentro(meio, c) for c in cemiterios): continue
        if not nome and t.get('footway') in ('crossing', 'sidewalk'): continue
        r = {'i': str(e['id']), 't': k, 'p': plano(simples(pts, 0.8))}
        if nome: r['n'] = nome
        ruas.append(r)
    elif 'building' in t: casas.append(plano(simples(pts, 0.8)))
    elif t.get('natural') in ('water', 'coastline'): agua.append(plano(simples(pts, 2)))
    elif t.get('landuse') == 'residential' and t.get('name') and not t['name'].startswith('Rua '):
        bairros.append({'n': t['name'].split(' (')[0], 'p': plano(simples(pts, 1.5))})
bairros = [b for b in bairros if 'UFRJ' not in b['n']]
json.dump({'w': W, 'h': H, 'ruas': ruas, 'casas': casas, 'agua': agua, 'verde': [plano(simples(c, 2)) for c in cemiterios], 'bairros': bairros},
          open('src/web/mapa/caju.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(W, H, len(ruas), 'ruas', sum('n' in r for r in ruas), 'com nome', len(casas), 'casas', [b['n'] for b in bairros])
