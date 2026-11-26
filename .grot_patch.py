import re,sys
def rep(path, old, new, count=1):
    s=open(path).read()
    n=s.count(old)
    if n!=count: sys.exit(f"{path}: expected {count} got {n} for: {old[:60]!r}")
    s=s.replace(old,new); open(path,'w').write(s)

rep('shared.js', """  // Grupo: objetos com o mesmo `group` andam juntos ('' = sem grupo). O grupo não tem
  // registro próprio: é só esse vínculo. Quando o grupo puder ser girado como um todo,
  // o ângulo da moldura dele vai precisar de um lugar (um registro por grupo no documento).
  group: (v) => v === '' || isId(v),
""", """  // Grupo: objetos com o mesmo `group` andam juntos ('' = sem grupo). O grupo não tem
  // registro próprio: é só esse vínculo.
  group: (v) => v === '' || isId(v),
  // Ângulo da moldura do grupo (graus), repetido em cada membro: depois de girar o grupo,
  // a moldura continua inclinada, como a de um objeto girado. Só a direção importa; o
  // tamanho e o centro saem dos membros.
  grot: num(-360, 360),
""")
