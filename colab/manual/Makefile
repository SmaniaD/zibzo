# zibzo user manual
#   make          compile zibzo-manual.pdf and copy it to ../public (served by the app, also offline)
#   make clean    remove the auxiliary files
NAME = zibzo-manual

all: $(NAME).pdf
	cp $(NAME).pdf ../public/$(NAME).pdf

$(NAME).pdf: $(NAME).tex buttons.tex zibzo.ist $(wildcard img/*) $(wildcard icons/*)
	pdflatex -interaction=nonstopmode $(NAME)
	pdflatex -interaction=nonstopmode $(NAME)
	pdflatex -interaction=nonstopmode $(NAME)

clean:
	rm -f $(NAME).aux $(NAME).log $(NAME).out $(NAME).toc $(NAME).idx $(NAME).ind $(NAME).ilg $(NAME).lof

.PHONY: all clean
