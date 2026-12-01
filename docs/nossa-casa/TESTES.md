# Testes

## Executados (30/11/2026)

Os arquivos marcados com "simulador + Postgres" rodam os mesmos cenários duas vezes: no backend em
memória e num **Postgres real em processo** (PGlite) com todas as migrações de `supabase/migrations`
aplicadas e o adaptador Supabase de verdade (`createSupabaseHouse`) falando com ele. O ambiente
imita o Supabase no que as migrações usam: papéis `anon`/`authenticated` com os privilégios padrão do
Supabase (tudo nasce liberado; as migrações precisam revogar), `auth.users` e `auth.uid()`.

| Arquivo | O que cobre | Resultado |
| --- | --- | --- |
| `src/backend/memoryHouse.test.ts` | Simulador: criação, convite, rotação, expiração, cancelamento, recusa, capacidade, aceites simultâneos, conta errada, saída e transferência, snapshot sem dados da casa | 12/12 |
| `src/backend/inviteIntent.test.ts` | Captura do token, preservação de confirmação/recuperação, token inválido, link sem origem externa | 3/3 |
| `src/backend/houseTasks.test.ts` | Simulador + Postgres: assumir simultâneo, proposta pendente fora de Hoje, aceitar/recusar/contrapropor, mudança material invalida resposta, transferência e liberação, concluir/desfazer com versão, mesma tarefa em Hoje e na casa, acesso de quem não é da casa, saída devolve tarefas, avisos acumulados, partes e pedido de ajuda (CASA27/29) | 26/26 |
| `src/backend/houseRoutines.test.ts` | Calendário; simulador + Postgres: aceite único do revezamento, recusa, mudança material pede novo aceite, cobrir/pular/concluir fora de ordem sem mudar a próxima vez (CASA32–34), versão da vez, saída libera acordos, rotina encerrada; data no fuso da casa (só no simulador, que controla o relógio) | 12 ok, 1 pulado de propósito |
| `src/backend/houseMembers.test.ts` | Simulador + Postgres: só quem administra remove; não remove a si; quem foi removido perde o acesso; o que estava com a pessoa volta a Para dividir; convite antigo não restaura, convite novo sim | 2/2 |
| `src/backend/houseSecurity.test.ts` | Postgres: RLS ligada nas 14 tabelas da casa e nenhum select/delete/update direto, nem por membro nem por anônimo; toda função `house*` sem execução para anon/PUBLIC, internas sem execução para ninguém, `search_path` fixo; token só como SHA-256 e em nenhuma outra coluna; e-mail não confirmado não recebe nem aceita; terceiro com o link não entra; rotação com intervalo e link anterior invalidado; expirado não entra; capacidade e uma casa por pessoa | 5/5 |
| `e2e/nossa-casa.spec.ts` | Fluxo completo a 360 px com duas contas, conta errada, cadastro, confirmação em outra aba, aceite, papéis, isolamento das tarefas pessoais, saída; axe nas telas | 2/2 |
| `e2e/nossa-casa-tarefas.spec.ts` | A 360 px: propor, contrapropor, aceitar, assumir, concluir pela tela Hoje, comentário, histórico, nada copiado para Todas; fazemos juntos com partes; remover a outra pessoa; edição concorrente mantém o texto; axe | 4/4 |
| `e2e/nossa-casa-rotinas.spec.ts` | A 360 px: revezamento proposto, aviso, aceite único, cobrir a vez de hoje sem mudar as próximas, concluir pela tela Hoje, a outra pessoa vê o resultado; axe | 1/1 |
| Suíte completa | `npm run check` (tipos, lint, Vitest, build) e Playwright | 205 ok (18 pulados) e 47/47 |

O teste de segurança foi conferido com uma mutação: retirar um único `revoke` da migração faz o teste
falhar apontando a função exposta.

### O que o Postgres em processo não comprova

- Concorrência entre conexões: o PGlite tem uma conexão só, então as chamadas "simultâneas" são
  serializadas e os `for update` não são disputados de verdade.
- O Auth real do Supabase (JWT, confirmação de e-mail) e o PostgREST.

Isso fica para a integração real abaixo.

## Integração real — escrito, não executado

`src/backend/supabase.house.integration.test.ts` testa, contra um Supabase real, RLS/grants,
convite por identidade, terceiro sem acesso, capacidade, assumir simultâneo, revezamento com ação
concorrente na mesma vez e saída. Ficou sem executar porque o único projeto disponível é o de
produção e a migração não deve ser aplicada lá automaticamente.

Para rodar, num projeto **de teste**:

1. Aplicar, nesta ordem, `supabase/migrations/20261130120000_houses.sql`,
   `20261130130000_house_tasks.sql`, `20261130140000_house_routines.sql` e
   `20261130150000_house_member_remove.sql`.
2. Criar três contas confirmadas de teste.
3. Definir `CLAREIA_IT_URL`, `CLAREIA_IT_KEY` (chave publishable), `CLAREIA_IT_USERS` (JSON com
   as três contas) e `CLAREIA_IT_HOUSE=1`, e rodar
   `npx vitest run src/backend/supabase.house.integration.test.ts`.

Sem `CLAREIA_IT_HOUSE=1` e três contas o arquivo é pulado, inclusive pelo
`scripts/integration-test.mjs` atual, que cria só duas.
