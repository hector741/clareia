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
- Sair: o papel de administração passa para quem entrou primeiro entre quem fica; a última pessoa
  a sair encerra a casa e revoga convites pendentes. Os dados pessoais de cada um não mudam.

## Token do convite

- 32 bytes aleatórios em hexadecimal (64 caracteres). O banco guarda só o SHA-256.
- O token aparece **uma vez**, na criação ou rotação. Não é listado, logado nem exportado.
- Abrir o link só mostra uma prévia (nome da casa, quem convidou, validade, e-mail mascarado).
  Entrar exige a ação explícita "Aceitar convite", autenticada, com a conta do e-mail convidado.
