# zibzo user manual
#   make          compile zibzo-manual.pdf (English) and zibzo-manual-pt.pdf (Portuguese)
#                 and copy them to ../public (served by the app, also offline)
#   make clean    remove the auxiliary files
NAMES = zibzo-manual zibzo-manual-pt
DEPS = zibzo.ist $(wildcard img/*) $(wildcard icons/*)

all: $(NAMES:%=%.pdf)
	for n in $(NAMES); do cp $$n.pdf ../public/$$n.pdf; done

zibzo-manual.pdf: zibzo-manual.tex buttons.tex $(DEPS)
zibzo-manual-pt.pdf: zibzo-manual-pt.tex buttons-pt.tex $(DEPS)

%.pdf: %.tex
	pdflatex -interaction=nonstopmode $*
	pdflatex -interaction=nonstopmode $*
	pdflatex -interaction=nonstopmode $*

clean:
	for n in $(NAMES); do rm -f $$n.aux $$n.log $$n.out $$n.toc $$n.idx $$n.ind $$n.ilg $$n.lof; done

.PHONY: all clean
