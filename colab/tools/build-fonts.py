"""Gera as fontes do Mexendo (public/fonts) e as métricas para shared.js / export.js.

Uso: python3 tools/build-fonts.py public/fonts   (precisa do fontTools e das fontes do TeX Live:
tex-gyre, lm, psnfss; e das urw-base35). As métricas saem em tools/fonts-meta.json: as larguras
vão para W_TABLES (shared.js) e o resto para FACES (export.js).

Para cada face: <id>.otf (subconjunto latino, sem kerning nem ligaduras: tela, PNG, SVG e,
o CFF de dentro, o PDF) e <id>.pfa (Type 1 com só esses glifos: o EPS).
symbol.otf / dingbats.otf: as fontes de símbolos (código do caractere = glifo, como no PDF).
greek.otf: os glifos da Symbol com Unicode de verdade (α, ∑, ≤): reserva das outras fontes.
"""
import json, os, re, subprocess, sys, copy
from fontTools.ttLib import TTFont
from fontTools import subset, t1Lib, agl
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
GY = '/usr/share/texmf/fonts/opentype/public/tex-gyre/'
LM = '/usr/share/texmf/fonts/opentype/public/lm/'
URW = '/usr/share/fonts/opentype/urw-base35/'
kp = lambda n: subprocess.run(['kpsewhich', n], capture_output=True, text=True).stdout.strip()

# os caracteres da tabela de larguras de shared.js (Latin-1 + os extras do Windows-1252)
_src = open(os.path.join(os.path.dirname(__file__), '..', 'public', 'shared.js'), encoding='utf-8').read()
W_CHARS = json.loads('"' + re.search(r"const W_CHARS = '(.*)';", _src).group(1).replace("\\'", "'").replace('"', '\\"') + '"')
UNIS = sorted({ord(c) for c in W_CHARS} | {0x20})

STY = ['r', 'b', 'i', 'bi']
FAMS = {
    'palatino': ([GY + f'texgyrepagella-{s}.otf' for s in ('regular', 'bold', 'italic', 'bolditalic')], ['qplr', 'qplb', 'qplri', 'qplbi']),
    'bookman': ([GY + f'texgyrebonum-{s}.otf' for s in ('regular', 'bold', 'italic', 'bolditalic')], ['qbkr', 'qbkb', 'qbkri', 'qbkbi']),
    'schoolbook': ([GY + f'texgyreschola-{s}.otf' for s in ('regular', 'bold', 'italic', 'bolditalic')], ['qcsr', 'qcsb', 'qcsri', 'qcsbi']),
    'avantgarde': ([GY + f'texgyreadventor-{s}.otf' for s in ('regular', 'bold', 'italic', 'bolditalic')], ['qagr', 'qagb', 'qagri', 'qagbi']),
    'chancery': ([GY + 'texgyrechorus-mediumitalic.otf'], ['qzcmi']),
    'lmodern': ([LM + f'lmroman10-{s}.otf' for s in ('regular', 'bold', 'italic', 'bolditalic')], ['lmr10', 'lmbx10', 'lmri10', 'lmbxi10']),
}


def subset_otf(src, dst, unicodes=None, glyphs=None):
    opt = subset.Options()
    opt.layout_features = []
    opt.drop_tables += ['GPOS', 'GSUB', 'GDEF', 'kern', 'DSIG', 'BASE', 'MATH', 'JSTF']
    opt.name_IDs = ['*']
    opt.name_languages = ['*']
    opt.notdef_outline = True
    opt.glyph_names = True
    opt.hinting = True
    f = TTFont(src)
    s = subset.Subsetter(opt)
    s.populate(unicodes=unicodes or [], glyphs=glyphs or [])
    s.subset(f)
    f.save(dst)
    return TTFont(dst)


def descriptor(f):
    cff = f['CFF '].cff
    top = cff[cff.fontNames[0]]
    hm, cm = f['hmtx'].metrics, f.getBestCmap()
    os2, post, head = f['OS/2'], f['post'], f['head']
    upm = head.unitsPerEm
    k = 1000 / upm
    stemv = getattr(top.Private, 'StdVW', None) or 80
    flags = 32 | (64 if post.italicAngle else 0) | (1 if post.isFixedPitch else 0)
    return {
        'name': cff.fontNames[0],
        'bbox': [round(v * k) for v in (head.xMin, head.yMin, head.xMax, head.yMax)],
        'asc': round(os2.sTypoAscender * k), 'desc': round(os2.sTypoDescender * k),
        'cap': round((getattr(os2, 'sCapHeight', 0) or 700) * k),
        'ia': post.italicAngle, 'stemv': round(stemv), 'flags': flags,
    }, [round(hm[cm[ord(c)]][0] * k) if ord(c) in cm else 0 for c in W_CHARS]


def subset_pfa(pfb, glyph_names, dst):
    """Type 1 só com os glifos pedidos; as sub-rotinas que ninguém usa viram um 'return'."""
    t = t1Lib.T1Font(kp(pfb + '.pfb'))
    t.parse()
    font = t.font
    cs = font['CharStrings']
    keep = [g for g in cs.keys() if g in glyph_names or g == '.notdef']
    subrs = font['Private']['Subrs']
    used, todo = {0, 1, 2, 3}, []

    def scan(c):
        c.decompile()
        prog = c.program
        for i, tok in enumerate(prog):
            if tok == 'callsubr' and i and isinstance(prog[i - 1], int):
                n = prog[i - 1]
                if n not in used:
                    used.add(n)
                    todo.append(n)
    for g in keep:
        scan(cs[g])
    for n in (0, 1, 2, 3):
        if n < len(subrs):
            todo.append(n)
    while todo:
        n = todo.pop()
        if n < len(subrs):
            scan(subrs[n])
    ret = copy.deepcopy(subrs[0])
    ret.program = ['return']
    ret.bytecode = None
    for n in range(len(subrs)):
        if n not in used:
            subrs[n] = copy.deepcopy(ret)
    newcs = {g: cs[g] for g in keep}
    # o dicionário CharStrings do t1Lib é um objeto próprio: troca o conteúdo
    for g in list(cs.keys()):
        if g not in newcs:
            del cs[g]
    data = t.createData()
    head, tail = data.split(b'currentfile eexec ', 1)
    tail = tail.split(b'\n' + b'0' * 64)[0]
    hx = tail.hex()
    body = '\n'.join(hx[i:i + 64] for i in range(0, len(hx), 64))
    head = b'\n'.join(l for l in head.split(b'\n') if not l.startswith(b'%%'))
    txt = head.decode('latin-1') + '\ncurrentfile eexec\n' + body + '\n' + '\n'.join(['0' * 64] * 8) + '\ncleartomark\n'
    open(dst, 'w').write(txt)
    return len(keep)


meta = json.load(open(os.path.join(os.path.dirname(__file__), 'fonts-meta.json')))['faces'] if os.environ.get('ONLY_GREEK') else {}
for fam, (otfs, pfbs) in ({} if os.environ.get('ONLY_GREEK') else FAMS).items():
    for i, (src, pfb) in enumerate(zip(otfs, pfbs)):
        fid = f'{fam}-{STY[i]}'
        f = subset_otf(src, f'{OUT}/{fid}.otf', unicodes=UNIS)
        d, w = descriptor(f)
        names = set(f.getGlyphOrder())
        n = subset_pfa(pfb, names, f'{OUT}/{fid}.pfa')
        # o nome da Type 1 (pode ser diferente do da OTF)
        t = t1Lib.T1Font(kp(pfb + '.pfb')); t.parse()
        d['t1name'] = t.font['FontName']
        d['w'] = w
        meta[fid] = d
        print(fid, d['name'], d['t1name'], os.path.getsize(f'{OUT}/{fid}.otf'), os.path.getsize(f'{OUT}/{fid}.pfa'), n, file=sys.stderr)

# fontes de símbolos: por código (0..255), como a Symbol e a ZapfDingbats do PDF
sym = {}
# outline-<fam>-<estilo>.otf: só para "converter texto em formas" (o editor lê o contorno das
# letras). Helvetica, Times e Courier não vêm com o editor (são as padrão do PDF); aqui vão as
# TeX Gyre de mesmas métricas (Heros, Termes, Cursor).
OUTLINE = {'sans': 'heros', 'serif': 'termes', 'mono': 'cursor'}
for fam, gy in OUTLINE.items():
    for sty, name in zip(STY, ('regular', 'bold', 'italic', 'bolditalic')):
        subset_otf(GY + f'texgyre{gy}-{name}.otf', f'{OUT}/outline-{fam}-{sty}.otf', unicodes=UNIS)

for key, otf in (('symbol', 'StandardSymbolsPS'), ('dingbats', 'D050000L')):
    f = TTFont(URW + otf + '.otf')
    cm, hm = f.getBestCmap(), f['hmtx'].metrics
    sub = subset_otf(URW + otf + '.otf', f'{OUT}/{key}.otf', unicodes=[u for u in cm if u < 256])
    sym[key] = {'w': [hm[cm[c]][0] if c in cm else 0 for c in range(256)], 'names': [cm.get(c) for c in range(256)]}
    print(key, os.path.getsize(f'{OUT}/{key}.otf'), file=sys.stderr)

# greek.otf: glifos da Symbol com o Unicode verdadeiro (o que o PDF também acha na Symbol)
f = TTFont(URW + 'StandardSymbolsPS.otf')
cm = f.getBestCmap()
uni2code = {}
for code in range(33, 256):
    n = cm.get(code)
    if not n:
        continue
    u = agl.toUnicode(n)
    if len(u) != 1:
        continue
    u = ord(u)
    if u < 0x370 or u in uni2code:  # o que já é latino fica com a fonte do texto
        continue
    uni2code[u] = code
# letras gregas com outro nome na Symbol
for u, code in ((0x3c2, 0x56), (0x3d1, 0x4a), (0x3d5, 0x6a), (0x3d6, 0x76), (0x2126, 0x57), (0x2206, 0x44), (0x2211, 0xe5), (0x220f, 0xd5), (0x2212, 0x2d), (0x2217, 0x2a), (0x221a, 0xd6), (0x2223, 0x7c)):
    uni2code.setdefault(u, code)
g = TTFont(URW + 'StandardSymbolsPS.otf')
st = CmapSubtable.newSubtable(4)
st.platformID, st.platEncID, st.language = 3, 1, 0
st.cmap = {u: cm[c] for u, c in uni2code.items() if c in cm}
g['cmap'].tables = [st]
for rec in g['name'].names:
    if rec.nameID in (1, 3, 4, 6, 16):
        rec.string = 'MexendoGreek'
g.save(f'{OUT}/greek-full.otf')
subset_otf(f'{OUT}/greek-full.otf', f'{OUT}/greek.otf', unicodes=list(uni2code))
os.remove(f'{OUT}/greek-full.otf')
print('greek', len(uni2code), os.path.getsize(f'{OUT}/greek.otf'), file=sys.stderr)

json.dump({'faces': meta, 'sym': sym, 'uni2code': uni2code}, open(os.path.join(os.path.dirname(__file__), 'fonts-meta.json'), 'w'))
