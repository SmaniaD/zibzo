# Fontes do Mexendo

Fontes que vêm com o editor, para a tela, o PNG, o SVG, o PDF e o EPS mostrarem a mesma letra.
Geradas por `tools/build-fonts.py` a partir das fontes do TeX Live e das URW base 35.

| Arquivos | Fonte | Origem | Licença |
|---|---|---|---|
| `palatino-*` | TeX Gyre Pagella (Palatino) | TeX Gyre, GUST e-foundry | GUST Font License |
| `bookman-*` | TeX Gyre Bonum (Bookman) | TeX Gyre | GUST Font License |
| `schoolbook-*` | TeX Gyre Schola (New Century Schoolbook) | TeX Gyre | GUST Font License |
| `avantgarde-*` | TeX Gyre Adventor (Avant Garde) | TeX Gyre | GUST Font License |
| `chancery-r` | TeX Gyre Chorus (Zapf Chancery) | TeX Gyre | GUST Font License |
| `lmodern-*` | Latin Modern Roman 10 | GUST e-foundry | GUST Font License |
| `outline-sans-*`, `outline-serif-*`, `outline-mono-*` | TeX Gyre Heros, Termes, Cursor (Helvetica, Times, Courier) | TeX Gyre | GUST Font License |
| `symbol.otf`, `greek.otf` | Standard Symbols PS (Symbol) | URW base 35 | AGPL-3 com exceção para fontes |
| `dingbats.otf` | D050000L (Zapf Dingbats) | URW base 35 | AGPL-3 com exceção para fontes |

Sufixos: `-r` normal, `-b` negrito, `-i` itálico, `-bi` negrito itálico.

- `.otf`: só as letras latinas (Latin-1 e os extras do Windows-1252), sem kerning nem ligaduras,
  para a tela e o PDF darem as mesmas larguras. O PDF leva o CFF de dentro do arquivo.
- `.pfa`: a mesma fonte em Type 1, só com essas letras, para ir dentro do EPS.
- `outline-*.otf`: só para "Convert to shapes" (texto vira forma): o contorno das letras de
  Helvetica, Times e Courier, que na tela e no PDF são as fontes do sistema / padrão do PDF.
- `greek.otf`: os glifos da Symbol com o Unicode verdadeiro (α, ∑, ≤), reserva das outras fontes.

A GUST Font License é a LPPL 1.3c (texto em `GUST-FONT-LICENSE.txt`); ela pede, sem exigir, que
versões modificadas tenham outro nome de arquivo (aqui os arquivos têm nomes próprios; os nomes
internos das fontes ficaram os originais). As fontes URW são AGPL-3 com a exceção que permite
pô-las dentro de documentos PDF e PostScript: https://github.com/ArtifexSoftware/urw-base35-fonts
