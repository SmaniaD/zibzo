# Third-party notices

zibzo itself is © 2026 Daniel Smania and released under the MIT License (see `LICENSE`).
It bundles the components below, which keep their own licenses. Their full license texts
ship next to the files.

| Component | Where | Copyright | License | License text |
|---|---|---|---|---|
| MathJax 3.2.2 | `colab/public/vendor/mathjax/` | © The MathJax Consortium | Apache License 2.0 | `colab/public/vendor/mathjax/LICENSE` |
| Paper.js 0.12.18 (core) | `colab/public/vendor/paper/` | © 2011–2020 Jürg Lehni & Jonathan Puckey | MIT | `colab/public/vendor/paper/LICENSE.txt` |
| opentype.js | `colab/public/vendor/opentype/` | © 2020 Frederik De Bleser | MIT | `colab/public/vendor/opentype/LICENSE.txt` |
| pdf.js 4.10.38 (legacy build, with its cmaps and standard fonts) | `colab/public/vendor/pdfjs/` | © Mozilla Foundation | Apache License 2.0 | `colab/public/vendor/pdfjs/LICENSE` |
| fflate 0.8.2 | `colab/public/vendor/fflate/` | © 2023 Arjun Barrett | MIT | `colab/public/vendor/fflate/LICENSE` |
| TeX Gyre Pagella, Bonum, Schola, Adventor, Chorus, Heros, Termes, Cursor | `colab/public/fonts/` (`palatino-*`, `bookman-*`, `schoolbook-*`, `avantgarde-*`, `chancery-r`, `outline-*`) | © GUST e-foundry | GUST Font License (LPPL 1.3c) | `colab/public/fonts/GUST-FONT-LICENSE.txt` |
| Latin Modern Roman 10 | `colab/public/fonts/lmodern-*` | © GUST e-foundry | GUST Font License (LPPL 1.3c) | `colab/public/fonts/GUST-FONT-LICENSE.txt` |
| URW base 35: Standard Symbols PS, D050000L | `colab/public/fonts/symbol.otf`, `greek.otf`, `dingbats.otf` | © (URW)++ Design & Development | AGPL-3.0 with font exception | https://github.com/ArtifexSoftware/urw-base35-fonts |

Notes

- The fonts are subsets made by `colab/tools/build-fonts.py` (Latin-1 + Windows-1252 letters, and
  Type 1 `.pfa` copies for EPS). The files have their own names, as the GUST Font License asks of
  modified versions; the fonts' internal names are the originals. Details in `colab/public/fonts/README.md`.
- The URW font exception lets these fonts be embedded in PDF and PostScript documents (zibzo's
  PDF and EPS exports) without those documents falling under the AGPL.
- Drawings you make with zibzo, and the files it exports, are yours; the MIT license of zibzo does not
  apply to them. Fonts embedded in exported PDF/EPS files stay under the font licenses above.
