<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="colab/public/icons/zibzo-logo-white.svg">
    <img src="colab/public/icons/zibzo-logo.svg" alt="zibzo" width="240">
  </picture>
</p>

<p align="center">
  A vector drawing editor for figures: shapes, arrows, LaTeX formulas, styled text and
  images, exported to SVG, PDF, EPS, TikZ, LaTeX, PNG and JPG.
</p>

<p align="center">
  <a href="https://smaniad.github.io/zibzo/"><b>▶&nbsp; Open zibzo in your browser: smaniad.github.io/zibzo</b></a><br>
  <sub>Nothing to install, no account, no server. Works offline after the first visit.</sub>
</p>

<p align="center">
  📖 User manual (PDF):
  <a href="https://smaniad.github.io/zibzo/zibzo-manual.pdf"><b>English</b></a> ·
  <a href="https://smaniad.github.io/zibzo/zibzo-manual-pt.pdf"><b>português</b></a>
</p>

<p align="center">
  <img src="docs/screenshots/overview.jpg" alt="zibzo with a drawing: a charged sphere with gradient fill, field lines, a hatched plate and a LaTeX formula" width="800">
</p>

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/selection.jpg" alt="Selected circle with gradient handles, the Info panel and the Styles panel"></td>
    <td width="33%"><img src="docs/screenshots/pen-tips.jpg" alt="Pen tips: round, fountain pen, brush, marker, pencil and highlighter"></td>
    <td width="33%"><img src="docs/screenshots/images.jpg" alt="Images pasted into a drawing, one rotated with a dashed frame, and a PDF page"></td>
  </tr>
  <tr>
    <td align="center"><sub>Styles, gradients, exact position fields</sub></td>
    <td align="center"><sub>Pen tips</sub></td>
    <td align="center"><sub>Images and PDF pages</sub></td>
  </tr>
</table>

<p align="center">
  © 2026 Daniel Smania · <a href="LICENSE">MIT License</a> · <a href="THIRD-PARTY-NOTICES.md">third-party notices</a>
</p>

## The standalone app (no server)

The easiest way to use zibzo is the static site, <https://smaniad.github.io/zibzo/>. It
runs entirely in the browser (Chrome, Edge, Firefox, Safari; Mac, Windows, Linux, iPad,
Android):

- **Installable** as an app: the install icon in Chrome / Edge, *Add to Dock* in Safari,
  *Add to Home Screen* on iPad / iPhone.
- **Works offline**: code, fonts and MathJax are kept by the browser; new versions arrive on
  the next visit with internet.
- **Drawing library** inside the browser (*Drawings* button): previews, new, open, rename,
  duplicate, trash for 30 days, open `.zibzo` files, back up everything as a `.zip`.
- **Several tabs** (or app windows) of the same drawing stay in sync; if the leading tab
  closes, another takes over.
- **Cloud saving** to **GitHub** and **Dropbox**, with auto-save, straight from the browser.
- **Exports**: zibzo file, SVG (levels as Inkscape layers), vector PDF, EPS, TikZ, standalone
  LaTeX, LaTeX + PSfrag, PNG and JPG (1× and 3×, transparent PNG).
- **Drawing tools**: pen with **pen tips** (round, fountain pen, pressure brush, marker,
  pencil, highlighter), lines, arrows (straight, curved, thick), rectangles, ellipses,
  polygons, Bézier curves with point editing, text in 11 font families, LaTeX formulas.
- **Styles**: solid or gradient fills, patterns, outlined and filled text, line types with
  adjustable dashes, copy style, saved style buttons.
- **Images**: paste or drop PNG, JPG or the first page of a PDF; they go into every export.
- **Organizing**: levels, groups, lock, unite / intersect / subtract, align and distribute,
  smart guides, snap to grid, exact position and size fields.
- **Touch and pen** friendly (two-finger zoom, pen eraser), movable palettes that dock as
  edge tabs, themes, a help page and a user manual
  ([English](https://smaniad.github.io/zibzo/zibzo-manual.pdf), [português](https://smaniad.github.io/zibzo/zibzo-manual-pt.pdf)).

What it does not do: real-time collaboration between devices or people. For that, use the
server version below.

## The collaborative version (with the server)

The same files also run with a small Node server (Node 18+, no `npm install`): everyone on
the local network edits the same drawing at the same time.

```
cd colab
node --watch server.mjs
```

Then open <http://localhost:3000> (or the `http://192.168.x.x:3000` address the server
prints, on a tablet on the same wi-fi).

## More

- [colab/README.md](colab/README.md): full documentation (every tool, export formats,
  GitHub and Dropbox saving, how collaboration and LaTeX work, files).
- [colab/manual/](colab/manual/): LaTeX source of the user manual.
- The site is published by GitHub Actions (`.github/workflows/pages.yml`) from
  `colab/public` on every push to `main`.

## License

zibzo is released under the [MIT License](LICENSE), © 2026 Daniel Smania. Bundled
components keep their own licenses; see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
