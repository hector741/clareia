# Nossa casa — plano e estado real

Módulo para duas pessoas, cada uma com sua conta, compartilharem tarefas da casa sem misturar
os dados pessoais. **O módulo não está concluído.** As fases A–E estão implementadas e testadas
localmente, inclusive o SQL, que roda num Postgres em processo com todas as migrações (ver
`TESTES.md`). Faltam: envio de e-mail, a validação num projeto Supabase de teste e a fase F.

Na publicação o módulo fica desligado: menu, telas, seção em Hoje e captura do link só existem com
`VITE_BACKEND=memory` (local e testes) ou `VITE_FEATURE_HOUSE=1`. Ligar em produção só depois de
aplicar e validar as migrações.

## Estado por fase

| Fase | Conteúdo | Estado |
| --- | --- | --- |
| A | Modelo de domínio, regras, códigos de erro, decisões de segurança | Feito |
| B | Casa, membros, convites (token, rotação, expiração, limite), migração SQL + RLS | Feito; SQL testado em Postgres em processo, **não aplicado em nenhum Supabase** |
| C | Telas: Nossa casa, Convites recebidos, revisão do convite, conta errada, saída, remover pessoa | Feito (e2e a 360 px + axe) |
| C' | Envio de convite por e-mail (Edge Function + provedor) | Pendente: fila `house_invite_deliveries` fica em `not_configured` e a tela avisa |
| D | Tarefas compartilhadas | Feito; SQL em `20261130130000_house_tasks.sql`, testado em Postgres em processo, **não aplicado** |
| E | "Fazemos juntos" com partes, pedir ajuda numa parte, rotinas com responsável fixo ou revezamento | Feito; SQL em `20261130130000_house_tasks.sql` (partes) e `20261130140000_house_routines.sql`, testado em Postgres em processo, **não aplicado** |
| — | Remover pessoa (quem administra) | Feito; SQL em `20261130150000_house_member_remove.sql`, testado em Postgres em processo, **não aplicado** |
| F | Regressão completa, validação com pessoas reais | Não iniciado |

### O que a fase D entrega

- Criar tarefa com **Deixar para dividir**, **Eu faço**, **Propor à outra pessoa** ou
  **Fazemos juntos** (fase E); prazo opcional.
- Assumir (**Eu faço**), propor, **Aceitar**, **Combinar outro momento** (contraproposta de data),
  **Não consigo assumir** (sem justificativa), retirar pedido, pedir para a outra pessoa assumir
  (transferência: o responsável continua o mesmo até o aceite) e **Liberar para dividir**.
- Execução separada da negociação: A fazer, Em andamento, Pausada, Aguardando algo, Concluída,
  Cancelada. Concluir não pede aprovação; desfazer respeita a versão.
- Edição de título, prazo e pista compartilhada. Título e prazo são **materiais** (cancelam o
  pedido pendente e avisam); a pista não é.
- Toda ação informa a versão que a pessoa via; se a tarefa mudou, a ação é recusada e o texto
  digitado é mantido.
- Comentários curtos, histórico por tarefa e **Avisos da casa** (caixa interna) com acúmulo de
  avisos repetidos do mesmo tipo e tarefa; mudanças de andamento não geram aviso.
- Filtros Todas, Comigo, Com a outra pessoa e Para dividir; área **A combinar**; concluídas recolhidas.
- **Hoje**: seção "Nossa casa · com você" com as tarefas aceitas pela pessoa, abertas e com prazo
  até hoje ou sem prazo, por referência (a mesma tarefa; nada é copiado para as tarefas pessoais).
  Proposta pendente não aparece. Não há "Destacar hoje" nem Pomodoro para tarefa da casa, então o
  limite de 3 destaques não é afetado (CASA31 atendido por não oferecer o recurso).
- Saída da casa: o que estava com a pessoa volta a Para dividir e pedidos que a envolvem são
  retirados, com registro no histórico.

### O que a fase E entrega

- **Fazemos juntos**: tarefa sem responsável único, com até 12 partes. Cada parte tem a sua pessoa:
  **Eu faço esta parte**, **Pedir ajuda a …** (a outra pessoa aceita ou diz que não consegue),
  **Liberar parte**, marcar como feita. Concluir todas as partes não conclui a tarefa; concluir a
  tarefa com partes abertas pede confirmação.
- **Rotinas da casa** (seção na página Nossa casa): todo dia, dias da semana ou a cada N dias, com
  data de início e **Quem puder**, **Sempre eu**, **Sempre a outra pessoa** ou **Revezamos** (com quem
  começa). Pôr a outra pessoa como responsável pede **um** aceite; não há aceite diário. Mudar
  frequência, início ou quem faz pede novo aceite; mudar o nome, não.
- Cada vez da rotina: **Feito**, **Desfazer**, **Pular esta vez**, **Voltar a valer**, **Eu cubro esta
  vez** e **Devolver a vez**. A vez do revezamento vem da posição da data no calendário: cobrir,
  pular, concluir de novo ou fora de ordem não muda de quem é a próxima. "Feito" não vale para datas
  futuras; a data de hoje é a do fuso da casa.
- Em **Hoje**, as vezes de rotina da pessoa (ou livres) de hoje e dos últimos 7 dias, ao lado das
  tarefas.
- Saída da casa: acordos que incluem a pessoa viram "Quem puder", sem passar a vez dela para quem
  fica; o histórico das vezes é mantido.

### Remover pessoa

- Só quem administra vê **Remover da casa** ao lado da outra pessoa, com confirmação que explica o
  efeito. É igual à saída para tarefas e acordos; a participação fica como removida e a pessoa perde
  o acesso na hora. Convite antigo não a traz de volta; um convite novo, aceito por ela, sim.

### Limites conhecidos

- Atualização entre pessoas por releitura ao voltar à janela e pelo botão "Atualizar"; não há
  tempo real (CASA36 parcial: conflitos são detectados pela versão, sem mesclagem).
- Sem fila offline para ações da casa: sem rede, a ação falha e a tela mantém o texto (CASA35).
- A lista carrega todas as tarefas e rotinas da casa, sem paginação; as vezes de rotina são
  pedidas em janelas de no máximo 31 dias.
- Quem foi removido não recebe aviso: ao abrir Nossa casa, vê a tela de criar casa.
- Aviso da rotina leva à seção de rotinas da página, não a uma tela própria; rotina não tem
  comentários nem histórico visível (os eventos são gravados).

## Critérios de aceite cobertos até aqui

Cobertos por teste automatizado (memória + Postgres em processo + e2e): CASA01, 02, 05, 06, 07,
08, 09, 10, 11, 12, 13, 14, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31 (por ausência
do recurso), 32, 33, 34, 37, 39, 40, 41, 42, 43, e parte de 35/36/44/45. CASA20/21 agora são
comprovados contra o Postgres com as migrações e os privilégios padrão do Supabase; a concorrência
real entre conexões e o Auth do Supabase continuam só na integração real, escrita e não executada.

Pendentes: CASA15/16 (e-mail real), 38 (sem cache doméstico a limpar hoje, mas sem teste
específico), 46 (validação com pessoas) e a execução da integração real.

## Ponto de retomada

1. Validar as quatro migrações num projeto Supabase **de teste** (nunca o de produção):
   ver `TESTES.md`, seção "Integração real".
2. Fase F: regressão completa com o módulo ligado (`VITE_FEATURE_HOUSE=1`) contra o banco de teste
   e validação com duas pessoas reais; depois decidir sobre o envio de e-mail (C').
3. Comandos para confirmar que nada regrediu antes de continuar:

```powershell
npm.cmd run check
$env:PLAYWRIGHT_BROWSERS_PATH="<cache do playwright>"; npx playwright test
```

Última execução (30/11/2026): `npm run check` ok (205 testes, 18 pulados: 17 exigem Supabase
real e 1 só roda no simulador); Playwright 47/47.
