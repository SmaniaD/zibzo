# Writes ../buttons.tex (Appendix A) from help-local.json, made by help-local.cjs.
import json, re
a = json.load(open('help-local.json'))
def esc(s):
    s = s.replace('\\', '\\textbackslash{}').replace('&', '\\&').replace('%', '\\%').replace('#', '\\#').replace('_', '\\_')
    s = s.replace('—', '---')
    s = re.sub(r'\(([^()]*?(Ctrl|Shift|Delete|\b[A-Z]\b)[^()]*)\)', lambda m: '(\\keys{' + m.group(1) + '})' if len(m.group(1)) < 22 else m.group(0), s)
    return s.replace('(?)', '(\\keys{?})')
groups = [('Objects palette', ['Select', 'Pan', 'Eraser', 'Pen', 'Ellipse', 'Line', 'Arrow', 'Rectangle', 'Polygon', 'Star', 'Polyline', 'Curve', 'Text', 'Formula', 'Image', 'Tiling']),
          ('Modify palette', ['Undo', 'Redo', 'Delete', 'Duplicate', 'Group', 'Ungroup', 'Flip H', 'Flip V', 'Unite', 'Subtract', 'Intersect', 'To front', 'To back', 'Open alone', 'Lens', 'Lock', 'Copy style', 'Copy object']),
          ('Config palette', ['Fit', 'Grid', 'Snap', 'Guides', 'Draft', 'Background', 'Finger', 'Library', 'Cloud', 'Open', 'Export', 'Help', 'Theme'])]
by = {x['name']: x for x in a}
out = []
for g, names in groups:
    out.append('\\subsection*{%s}\n\\begin{btnlist}' % g)
    for n in names:
        out.append('\\btnrow{%s}{%s}{%s}' % (re.sub(r'[^A-Za-z0-9]+', '_', n), esc(n), esc(by[n]['text'])))
    out.append('\\end{btnlist}\n')
open('../buttons.tex', 'w').write('\n'.join(out))
