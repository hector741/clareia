# Arquitetura e permissões

## Separação dos dados

- Os dados da casa ficam fora do Snapshot pessoal, da sincronização pessoal e do backup/exportação
  (teste CASA41). A interface acessa tudo por `backend.house` (`HouseApi` em `src/backend/types.ts`).
- Implementações: `src/backend/memoryHouse.ts` (testes e desenvolvimento local) e
  `src/backend/supabaseHouse.ts` (RPCs). As duas seguem as mesmas regras e códigos de erro
  (`src/domain/house/rules.ts`).
- O servidor é a autoridade: o cliente nunca decide quem é membro, quem administra ou se o convite
  vale. Toda alteração passa por uma função do banco.

## Banco (migração `supabase/migrations/20261130120000_houses.sql`)

- Tabelas: `houses`, `house_members`, `house_invites`, `house_invite_deliveries`, `house_events`.
- RLS ativada em todas, **sem políticas** e com `revoke all` de `anon` e `authenticated`: nenhuma
  leitura ou escrita direta pelo cliente.
- Funções públicas `security definer` com `search_path = ''`, `execute` concedido só a
  `authenticated`: `house_get_state`, `house_create`, `house_invite_create`, `house_invite_rotate`,
  `house_invite_cancel`, `house_invites_received`, `house_invite_preview`, `house_invite_accept`,
  `house_invite_decline`, `house_leave`. Funções internas `house__*` não têm grant para ninguém.
- Identidade: `auth.uid()` + e-mail de `auth.users` com `email_confirmed_at` preenchido. Sem
  e-mail confirmado não há convite recebido nem aceite.
- Erros: `raise exception 'house:<codigo>'`, convertidos em `HouseFailure` no cliente com mensagem
  em português.

## Regras

| Regra | Valor |
| --- | --- |
| Capacidade | 2 pessoas ativas |
| Casas por pessoa | 1 ativa (índice único parcial) |
| Validade do convite | 7 dias |
| Rotação do link | no mínimo 60 s entre rotações; a anterior deixa de valer |
| Limite | 10 convites por casa em 24 h |
| Aceite simultâneo | linha da casa travada com `for update`; o segundo recebe `house_full` |

## Papéis

- **Administra o acesso** (quem criou, ou quem fica quando o administrador sai): cria, gera novo
  link e cancela convites; vê a lista de convites enviados.
- **Participa**: vê a casa e as pessoas; não vê convites nem e-mails convidados.
- Remover pessoa (`house_member_remove`, migração `20261130150000_house_member_remove.sql`): só quem
  administra, nunca a si mesmo. Devolve tarefas e libera acordos como na saída; a participação fica
  `removed`. O convite usado continua `accepted`, então não restaura a entrada.
- Sair: o papel de administração passa para quem entrou primeiro entre quem fica; a última pessoa
  a sair encerra a casa e revoga convites pendentes. Os dados pessoais de cada um não mudam.

## Token do convite

- 32 bytes aleatórios em hexadecimal (64 caracteres). O banco guarda só o SHA-256.
- O token aparece **uma vez**, na criação ou rotação. Não é listado, logado nem exportado.
- Abrir o link só mostra uma prévia (nome da casa, quem convidou, validade, e-mail mascarado).
  Entrar exige a ação explícita "Aceitar convite", autenticada, com a conta do e-mail convidado.

## Tarefas da casa (fase D)

- Tabelas `house_tasks`, `house_task_offers` (no máximo uma pendente por tarefa), `house_task_comments`,
  `house_task_events` e `house_notifications`, com o mesmo padrão: RLS sem políticas e sem grants.
- Funções: `house_tasks_list`, `house_task_get`, `house_task_create`, `house_task_act` (todas as ações,
  com a versão esperada e a linha travada com `for update`), `house_task_comment`, `house_inbox_list` e
  `house_inbox_mark_read`. `house_leave` foi redefinida para devolver as tarefas antes da saída.
- Regras em `src/domain/house/tasks.ts` (`applyTaskAction`), usadas pelo backend em memória e repetidas
  em SQL. Quem pode o quê: assumir e propor numa tarefa livre, qualquer pessoa da casa; responder, só
  quem recebeu o pedido; retirar, só quem pediu; mudar andamento, liberar e transferir, só o responsável;
  cancelar ou reabrir tarefa livre, quem a criou; editar e comentar, qualquer pessoa da casa.
- Partes (fase E, tabela `house_task_parts`): a ação numa parte confere o estado da própria parte, não
  a versão da tarefa, para que duas pessoas possam mexer em partes diferentes ao mesmo tempo. Tarefa
  "Fazemos juntos" não tem responsável único: assumir, propor e liberar a tarefa inteira são recusados.

## Rotinas da casa (fase E, migração `20261130140000_house_routines.sql`)

- Tabelas `house_routines`, `house_routine_occurrences` (chave rotina + data) e `house_routine_events`,
  mesmo padrão de RLS sem políticas e sem grants. `house_notifications` passou a aceitar aviso de
  tarefa **ou** de rotina (exatamente um dos dois).
- Funções: `house_routines_list(de, até)` (janela de no máximo 31 dias, devolve também a data de hoje
  no fuso da casa), `house_routine_create`, `house_routine_respond`, `house_routine_change`,
  `house_routine_end` e `house_occurrence_act`. `house_leave` foi redefinida de novo para também
  liberar os acordos.
- Regras em `src/domain/house/routines.ts`, repetidas em SQL. Só o que alguém fez fica gravado; as
  demais vezes são calculadas a partir da frequência e do início. A vez do revezamento é a posição da
  data no calendário da rotina.
- Quem pode o quê: aceitar ou recusar um acordo, só quem foi chamada a aceitar; concluir ou pular uma
  vez, quem está com a vez (ou quem cobriu), ou qualquer pessoa numa rotina livre; desfazer, quem
  concluiu; cobrir, quem não está com a vez, se ninguém cobriu ainda; mudar ou encerrar, qualquer
  pessoa da casa (mudança material volta o acordo para aceite).
- Concorrência: a rotina é travada com `for update` e a vez traz a própria versão (0 enquanto não
  existir); ação com versão antiga é recusada.
