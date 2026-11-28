# zibzo: feature evaluation against competitors

Date: 27 Nov 2026 (second evaluation of the day). This replaces the Portuguese version written this morning. I read the current code (`colab/public/app.js`, about 8,100 lines, plus `export.js`, `images.js`, `shared.js`, `ui.js`, `sw.js`), the in-app help lists and the README of the latest SmaniaD/zibzo `main`.

## Summary

zibzo has moved from "good, but missing basics" to "complete for its niche". Since the first evaluation it gained number fields with align and distribute, an in-app help with button names, a per-object lock, images (PNG, JPG and the first page of a PDF), tool-aware mouse cursors, a much richer pen (tips, smoothing, shape recognition, highlighter), palettes that dock as edge tabs, an MIT license with a logo, English and Portuguese manuals, and a standalone offline PWA at smaniad.github.io/zibzo.

For **scientific figures with LaTeX**, there is still no competitor that combines all of this: it runs in the browser and on a tablet, works offline with no account, has real-time collaboration, LaTeX formulas, and exports the same picture to TikZ, PSfrag, EPS, PDF, SVG, PNG and JPG. The two gaps that still matter most against draw.io, Mathcha and Excalidraw are **arrows attached to shapes** and **two-way clipboard with a right-click menu**. Richer text (alignment, wrapping, inline math) is next.

## Comparison with other editors

| Editor | Where it beats zibzo | Where zibzo beats it |
|---|---|---|
| **Mathcha** | Closest rival: web, math-first, TikZ export; connectors, axes and function plots, text with inline math | Open source and self-hostable; works offline as a PWA; real-time collaboration; EPS and PSfrag export; editable boolean operations; levels; images in every export; GitHub and Dropbox saving |
| **draw.io (diagrams.net)** | Connectors and routing, huge shape libraries, multiple pages, SVG/VSDX import, mature clipboard and context menu | Real LaTeX in vector exports (draw.io only renders MathJax on screen), TikZ, EPS, PSfrag, hatch patterns, natural pen drawing with tips and shape recognition |
| **Excalidraw / tldraw** | Very easy to learn, arrows bound to shapes, full clipboard (paste SVG/text, copy as PNG/SVG), context menu, large community libraries | Publication output: real fonts, LaTeX, exact vector exports to TikZ/EPS/PDF; gradients, patterns, boolean operations, numeric geometry |
| **Inkscape (+ TexText)** | Far more vector power: text on path, filters, SVG/PDF import as editable paths, extensions, multi-page | Web and tablet, collaboration, built-in LaTeX with no plugin, real TikZ and PSfrag output, much simpler UI |
| **Ipe** | Built around LaTeX (all text is LaTeX, inline math everywhere), precise snapping, pages and presentations | Web, tablet, collaboration, gradients, patterns, images, pen tools, more export formats |
| **TikZ editors (TikZiT, TikzEdt, KtikZ)** | Edit `.tikz` source directly, round-trip with the paper's code | Free drawing, styles, images and pen input; TikZiT only does node-and-edge graphs, TikzEdt/KtikZ are code editors with a preview |
| **GeoGebra** | Dependent geometric constructions (midpoint, perpendicular, intersection that update), function plots, CAS | Free drawing, styles and far better LaTeX/TikZ export |
| **Xournal++ / GoodNotes / OneNote** | Mature handwriting with full pressure everywhere, pages, PDF annotation | Turns handwriting into vector figures: shape recognition, editable strokes, exports to TikZ/EPS/PDF |
| **Figma / Penpot** | Very polished UI, components, auto layout, comments, prototyping | Made for science: LaTeX, TikZ, EPS, PSfrag; no account and no mandatory cloud |
| **Xfig** | Decades of LaTeX export | Modern in every way |

## Strengths

- **Exports**: SVG, PDF, EPS, TikZ, standalone LaTeX, LaTeX + PSfrag, PNG and JPG, all with the same bounding box and checked pixel by pixel. Images now go into every format (PDF image XObjects with soft masks, TikZ `\includegraphics` in a zip, EPS with a thresholded mask). No competitor has this set.
- **LaTeX**: formulas rendered offline with MathJax; in TikZ and PSfrag they stay LaTeX code typeset by the paper itself.
- **Standalone PWA**: installable, works offline, internal drawing library in the browser, several tabs on the same drawing kept in sync, plus the optional server for real-time collaboration with per-person undo.
- **Tablet and pen**: pinch zoom, pen draws and finger pans, pen eraser, six pen tips (round, fountain with nib angle, brush with pressure, marker, pencil, highlighter behind other objects), smoothing, and hold-still shape recognition (line, circle, ellipse, rectangle, triangle become perfect editable shapes).
- **Precision**: Info panel with typed X, Y, W, H, angle and level (fields accept sums), align (6 ways) and distribute; smart guides with equal spacing; grid snap; proportion padlock.
- **Rich styles**: linear and radial gradients, 10 hatch patterns with their own color, line types with dash length and gap, opacity, frames on images, style buttons and eyedropper, the same styles on text and formulas.
- **Editable boolean operations** (the shape tree stays alive), which even Inkscape does not do.
- **Arrows**: many heads, thick arrows, curved and circular arrows.
- **11 font families** embedded in PDF and EPS, with bold and italic.
- **Discoverability**: help dialog (`?`) listing every button, shortcut and gesture; "Show button names" for tablets; tool-aware mouse cursors; manuals in English and Portuguese linked from the help.
- **Layout**: palettes that can be moved, resized, named and pushed to an edge to become drawer tabs; themes; sensible defaults with a restore option.
- **Lock**: per-object lock that is still selectable, with a padlock you can drag onto objects.
- **Saving**: GitHub and Dropbox with versions and autosave (one leader tab per drawing), open `.zibzo` JSON format.
- **Open source** under MIT, with a clean public repository.

## Weaknesses (usability)

1. **No right-click menu.** The canvas blocks the context menu. On a computer that is the natural place for group, order, lock, copy style and export selection.
2. **Clipboard is one-way.** Pasting a screenshot or an image file works now, but pasting SVG or plain text from another program does not, and copying a selection to paste into Word, PowerPoint, Slack or Inkscape only puts a placeholder text on the clipboard.
3. **Arrows do not follow shapes.** Moving a box leaves its arrows behind, which makes diagrams and graphs tedious to edit.
4. **Text is basic.** No left/center/right alignment, no wrapping inside a width, no text inside shapes, and formulas cannot sit inside a sentence (`the area is $\pi r^2$`).
5. **Groups are flat.** Grouping a group with another object makes one big group, so nested structure is lost.
6. **PDF import is a raster of page 1.** Figures from matplotlib or Inkscape cannot be brought in as editable vectors.
7. **`app.js` is about 400 KB in one file.** It keeps growing and several threads edit it at once; splitting it into modules (tools, panels, collaboration, cloud, help) would make connectors and text work safer.

Fixed since the first evaluation: icon-only buttons (button names and help), no in-app help, text tool staying active after a text, no number fields, too many open panels (edge tabs), and the confusing name (now zibzo).

## What is missing, by priority

### High
1. ~~**Arrows attached to shapes (connectors).**~~ **Done 28 Nov 2026** (see below). The arrow end snaps to a side, corner or center of a shape and follows it when the shape moves, rotates or resizes. This is what makes draw.io, Mathcha, Excalidraw, tldraw, Ipe and TikZiT good for flowcharts, graphs and schematics. In TikZ it becomes named nodes and `\draw (A) -- (B)`. Medium to large effort.
2. **Two-way system clipboard and a right-click menu.** Paste SVG (as editable objects) and plain text (as a text object); copy the selection as SVG and PNG for other programs; a context menu with the common actions. Small to medium effort.
3. **Richer text.** Alignment, wrapping inside a width, text inside shapes, and **inline math in text**. Inline math is what Ipe and Mathcha offer and what paper authors miss most. Medium effort.

### Medium
4. **Axes and function plots.** Axes with ticks and numbers, `y = f(x)` curves or CSV data, exported to TikZ/pgfplots. Mathcha and GeoGebra have it. Medium to large effort.
5. **SVG import and vector PDF import** as editable objects. Medium effort (SVG first; vector PDF is much harder).
6. **Nested groups.** Medium effort.
7. **Construction points.** Midpoint, intersection, perpendicular, tangent, dimension lines with measurements. Useful in geometry and physics. Medium effort.
8. **Shape libraries and templates** (circuits, optics, physics, chemistry, plot frames). Medium effort, mostly content.

### Low
9. **Login, permissions and view-only links** before exposing the collaboration server outside a home network.
10. **Pressure on every pen tip** (today only the brush uses it).
11. **Comments, follow a collaborator, laser pointer.**
12. **Several pages or artboards** in one file, and a minimap.
13. **Shadow and blur.**

## Done since the first evaluation (27 Nov 2026)

- Number fields (X, Y, W, H, angle, level) with align and distribute (old item 4).
- Help dialog with `?`, button names option, text tool returns to selection (old item 6).
- Per-object lock, selectable, with a draggable padlock (old item 9).
- Images: paste or drop PNG, JPG, GIF, WebP and PDF page 1, with frames and in all exports (old item 2).
- Standalone offline PWA with an internal library and synced tabs (old item 12).
- Mouse cursors that show the tool and target.
- Pen tips, smoothing, shape recognition and highlighter.
- Palette edge tabs, resizable palettes, named tabs.
- MIT license, third-party notices, logo and splash; English and Portuguese manuals; new README.
- Arrows linked to shapes (connectors), 28 Nov 2026 (old item 1): nothing links by itself; a selected arrow shows a magnet beyond each end, and dragging it onto an object links that end without moving it; the end then follows move, resize and rotate keeping its distance, with undo, collaboration and copies; hover a green magnet to see the cut, click to unlink. Exports draw the line where it is; TikZ does not yet name nodes.

## Other notes

- **Suggested order**: clipboard and context menu first (quick and felt by every desktop user), then connectors (the biggest gap against draw.io and Mathcha), then inline math and text alignment.
- **Known technical limits**: EPS has no transparency (images are thresholded and opacity is mixed with white); the exported box may differ by 1 px with zoom.
- **Security**: anyone on the local network can edit any room on the collaboration server. Fine at home; the public PWA has no server, so this only matters if the server is exposed.
- **Repository history** was cleaned of old secrets on 27 Nov; the old Dropbox token and server secrets still need to be revoked or rotated.
