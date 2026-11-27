# Writes ../buttons.tex (Appendix A) from help-local.json, made by help-local.cjs.
import json, re
a = json.load(open('help-local.json'))
def esc(s):
    s = s.replace('\\', '\\textbackslash{}').replace('&', '\\&').replace('%', '\\%').replace('#', '\\#').replace('_', '\\_')
    s = s.replace('—', '---')
    s = re.sub(r'\(([^()]*?(Ctrl|Shift|Delete|\b[A-Z]\b)[^()]*)\)', lambda m: '(\\keys{' + m.group(1) + '})' if len(m.group(1)) < 22 else m.group(0), s)
    return s.replace('(?)', '(\\keys{?})')
groups = [('Tools', ['Select', 'Pan', 'Pen', 'Eraser', 'Line', 'Arrow', 'Rectangle', 'Ellipse', 'Polygon', 'Star', 'Polyline', 'Curve', 'Text', 'Formula']),
          ('Actions on the selection', ['Undo', 'Redo', 'Duplicate', 'Delete', 'Group', 'Ungroup', 'Flip H', 'Flip V', 'Unite', 'Subtract', 'Intersect', 'To front', 'To back', 'Lock', 'Open alone', 'Copy style']),
          ('View, files and settings', ['Fit', 'Grid', 'Snap', 'Guides', 'Background', 'Finger', 'Library', 'Cloud', 'Import', 'Export', 'Theme', 'Help'])]
by = {x['name']: x for x in a}
out = []
for g, names in groups:
    out.append('\\subsection*{%s}\n\\begin{btnlist}' % g)
    for n in names:
        out.append('\\btnrow{%s}{%s}{%s}' % (re.sub(r'[^A-Za-z0-9]+', '_', n), esc(n), esc(by[n]['text'])))
    out.append('\\end{btnlist}\n')
open('../buttons.tex', 'w').write('\n'.join(out))
