# Avaliação do Mexendo frente aos concorrentes

Data: 27/11/2026. Avaliei a cópia do MacBook Air (`colab/`) rodando de verdade no navegador (Chromium, tela 1440×900): desenhei formas, criei texto, selecionei objetos e li o código e o README. Esta avaliação atualiza a lista de 26/11 ("Comparar com outros editores vetoriais").

## Resumo

O app é bom. No nicho de **figuras científicas com LaTeX** não existe um concorrente que junte tudo o que ele junta: roda na web e no tablet, tem colaboração em tempo real, fórmulas LaTeX e exporta para TikZ, PSfrag, EPS, PDF, SVG e PNG com o mesmo resultado da tela. O que mais falta para competir de igual com draw.io e Mathcha são **setas presas às formas** e **imagens**. A usabilidade é razoável, mas os botões só com ícone e a falta de ajuda atrapalham quem chega pela primeira vez.

## Comparação com outros editores

| Editor | Onde é melhor que o Mexendo | Onde o Mexendo é melhor |
|---|---|---|
| **Inkscape + TexText** | Muito mais recursos de vetor (texto em caminho, filtros, importação de PDF/SVG, extensões), maduro | Web, tablet, colaboração; TikZ e PSfrag de verdade; LaTeX integrado sem plugin; bem mais simples |
| **Ipe** | Feito em torno do LaTeX (o texto inteiro é LaTeX), encaixe muito preciso, páginas e apresentações | Web, tablet, colaboração, degradês, padrões, mais formatos de exportação |
| **Mathcha** | Concorrente mais próximo: web, matemática, exporta TikZ; tem conectores, eixos, gráficos de funções, texto com matemática no meio | Código aberto e seu; colaboração em tempo real; exporta EPS e PSfrag; operações booleanas; níveis; GitHub/Dropbox |
| **draw.io (diagrams.net)** | Conectores, bibliotecas enormes de formas, páginas, importação | LaTeX de verdade (draw.io só usa MathJax na tela), TikZ, EPS, PSfrag, padrões de hachura, desenho à mão em tablet |
| **TikZiT** | Edita direto um `.tikz` (nós e arestas) | Desenho livre de verdade; TikZiT só faz grafos |
| **Excalidraw / tldraw** | Muito fáceis de usar, setas presas às formas, colar imagens | Figuras para artigo (fontes de verdade, LaTeX, exportações vetoriais precisas) |
| **Figma** | Interface muito polida, componentes, auto layout | Feito para ciência: LaTeX, TikZ, EPS; sem conta e sem nuvem obrigatória |
| **GeoGebra** | Construções geométricas com dependência (ponto médio, perpendicular que se refaz), gráficos de funções | Desenho livre e exportação para LaTeX muito melhor |
| **Xfig** | Exporta para LaTeX há décadas | Moderno em tudo |

## Pontos fortes

- **Exportação**: SVG, PDF, EPS, TikZ, LaTeX standalone, LaTeX + PSfrag, PNG e JPG, todas com a mesma caixa e testadas pixel a pixel. Nenhum concorrente tem esse conjunto.
- **LaTeX**: fórmulas com MathJax offline, que no TikZ e no PSfrag vão como código LaTeX e são compostas pelo próprio documento.
- **Colaboração em tempo real** com desfazer por pessoa, e "abrir em outra aba" para editar só um objeto ou grupo.
- **Tablet**: dois dedos para zoom, caneta desenha e dedo só move, borracha da caneta, botões grandes, arrastar o botão da forma para o desenho.
- **Estilos ricos**: degradê linear e radial, 10 padrões de hachura com cor própria, 10 tipos de linha, opacidade, botões de estilo e conta-gotas, estilos também em texto e fórmula.
- **Operações booleanas editáveis** (a árvore de formas continua viva), coisa que nem o Inkscape faz.
- **Setas muito completas**: pontas, setas grossas, curvas e circulares.
- **Guias inteligentes** (Align) com espaçamento igual, grade com encaixe, níveis com destaque.
- **11 famílias de fontes** embutidas no PDF e EPS, com negrito e itálico.
- **Salvar no GitHub e no Dropbox** com versões e auto-save; arquivo `.mexendo` aberto e legível.
- **Paletas reorganizáveis** e temas.

## Pontos fracos (usabilidade)

1. **Botões só com ícone.** O nome aparece só passando o mouse, o que não existe no tablet. Vários ícones são difíceis de adivinhar: unir, subtrair e intersectar, abrir em outra aba, alinhar, encaixe na grade e fundo.
2. **Sem ajuda dentro do app**: nenhuma tela de boas-vindas, nenhuma lista de atalhos (algo como a tecla `?`).
3. **A ferramenta de texto fica ativa depois de usada.** Tocar fora para terminar um texto abre outro texto ali, e a próxima tecla digitada vai parar nele (no teste, apertar `V` para voltar à seleção escreveu "v" num texto novo). O Excalidraw volta para a seleção depois de cada texto, a não ser que a ferramenta esteja travada.
4. **Botão direito bloqueado** e sem menu de contexto, o que no computador é o caminho natural para agrupar, ordenar e copiar estilo.
5. **Copiar e colar só funciona dentro do app**: não dá para colar uma imagem, um SVG ou um texto vindo de outro programa, nem copiar a seleção para colar no Word ou no PowerPoint.
6. **Nenhum campo numérico**: não dá para digitar posição, largura, altura ou ângulo, o que é comum em figura técnica.
7. **Muitos painéis abertos ao mesmo tempo** (Styles, Levels, Info) ocupam boa parte da tela num notebook. Ajudaria se Info e Styles se juntassem, ou se os painéis se recolhessem sozinhos.
8. **O nome "Mexendo" e a interface em inglês** podem confundir o público (o README e o código misturam inglês e português).

## O que falta, por prioridade

### Alta
1. **Setas presas às formas (conectores).** Hoje a ponta da seta fica num ponto fixo da tela: se você move o retângulo, a seta fica para trás e precisa ser arrumada à mão. Com conectores, a ponta da seta "gruda" na forma (num lado, num canto ou no centro) e, quando a forma se move, gira ou muda de tamanho, a seta acompanha sozinha e se redesenha. É o que faz draw.io, Mathcha, Excalidraw, tldraw, Ipe e TikZiT servirem para diagramas, fluxogramas, grafos e esquemas. No TikZ isso vira `\draw (A) -- (B)` entre nós com nome, o que deixaria a exportação ainda melhor. Esforço médio a grande.
2. **Imagens**: colar ou arrastar PNG, JPG ou PDF para o desenho (por exemplo um gráfico do matplotlib para anotar por cima). Esforço médio, o trabalho maior é guardar o arquivo e exportar.
3. **Área de transferência do sistema e menu do botão direito**: colar imagem, SVG e texto; copiar a seleção como SVG/PNG. Esforço pequeno a médio.
4. **Campos numéricos e alinhar/distribuir**: x, y, largura, altura e ângulo digitáveis; botões de alinhar à esquerda, centro, topo e distribuir com espaço igual (as guias já existem, faltam os botões para vários objetos de uma vez). Esforço pequeno.
5. **Texto mais completo**: alinhamento (esquerda, centro, direita), quebra automática dentro de uma largura, texto dentro de formas e **fórmula no meio do texto** (`a área é $\pi r^2$`). Este último é o que Ipe e Mathcha fazem e que mais pesa para quem escreve artigo. Esforço médio.
6. **Ajuda e nomes nos botões**: opção de mostrar o nome embaixo do ícone, tela de atalhos, e corrigir a ferramenta de texto que fica ativa. Esforço pequeno.

### Média
7. **Eixos e gráficos de funções**: eixos com marcas e números, curva `y = f(x)` ou a partir de dados (CSV), exportando para TikZ/pgfplots. Muito usado em artigos; Mathcha e GeoGebra têm. Esforço médio a grande.
8. **Importar SVG e PDF** (abrir figuras feitas no Inkscape ou no matplotlib como objetos editáveis). Esforço médio.
9. **Travar um objeto** sozinho (hoje só o nível inteiro). Esforço pequeno.
10. **Grupos dentro de grupos** (hoje agrupar um grupo com outro gera um grupo só). Esforço médio.
11. **Pontos de construção**: ponto médio, interseção, perpendicular, tangente, cotas com medida. Útil em geometria e física. Esforço médio.
12. **Versão standalone (PWA)**, já planejada em `plans.md`.

### Baixa
13. **Login, permissões e link só para ver**, necessários antes de abrir o servidor fora da rede local.
14. **Bibliotecas de formas** (circuitos, óptica, física, química) e **modelos**.
15. **Pressão da caneta** no tablet.
16. **Comentários** presos ao desenho, **seguir alguém** e **ponteiro laser**.
17. **Várias páginas ou pranchetas** no mesmo arquivo e **minimapa**.
18. **Sombra e desfoque**.

## Outras observações

- **Ordem sugerida**: começar pelos itens 4, 6 e 9 (rápidos, todo usuário sente), depois 1 e 2, que são os que mais pesam frente ao draw.io e ao Mathcha, e então 5.
- **Pendências técnicas já conhecidas**: as exportações pelo servidor (`/api/room/...`) estimam a largura do texto e podem gerar página larga demais; a caixa exportada pode variar 1 px com o zoom; o EPS não tem transparência.
- **Segurança**: hoje qualquer pessoa na rede local edita qualquer sala. Tudo bem para uso doméstico, mas é a primeira coisa a resolver antes de publicar o servidor.
- **README**: a seção de exportação ainda diz que o texto do PDF/EPS é sempre Helvetica; depois das 11 fontes isso mudou e vale atualizar.
- **Arquivo `app.js` com ~320 KB**: crescer mais nesse ritmo vai dificultar manutenção; dividir em módulos (ferramentas, painéis, colaboração, nuvem) ajudaria antes dos conectores.
