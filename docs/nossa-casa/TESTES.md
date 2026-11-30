# Testes

## Executados (30/11/2026)

| Arquivo | O que cobre | Resultado |
| --- | --- | --- |
| `src/backend/memoryHouse.test.ts` | Criação, convite, rotação, expiração, cancelamento, recusa, capacidade, aceites simultâneos, conta errada, saída e transferência, snapshot sem dados da casa | 12/12 |
| `src/backend/inviteIntent.test.ts` | Captura do token, preservação de confirmação/recuperação, token inválido, link sem origem externa | 3/3 |
| `e2e/nossa-casa.spec.ts` | Fluxo completo a 360 px com duas contas, conta errada, cadastro, confirmação em outra aba, aceite, papéis, isolamento das tarefas pessoais, saída; axe nas telas | 2/2 |
| Suíte completa | `npm run check` (tipos, lint, Vitest, build) e Playwright | 160 ok (15 pulados) e 42/42 |

## Integração real — escrito, não executado

`src/backend/supabase.house.integration.test.ts` testa RLS/grants (CASA20/21), convite por
identidade, terceiro sem acesso, capacidade e saída contra um Supabase real. Ficou sem executar
porque o único projeto disponível é o de produção e a migração não deve ser aplicada lá
automaticamente.

Para rodar, num projeto **de teste**:

1. Aplicar `supabase/migrations/20261130120000_houses.sql`.
2. Criar três contas confirmadas de teste.
3. Definir `CLAREIA_IT_URL`, `CLAREIA_IT_KEY` (chave publishable), `CLAREIA_IT_USERS` (JSON com
   as três contas) e `CLAREIA_IT_HOUSE=1`, e rodar
   `npx vitest run src/backend/supabase.house.integration.test.ts`.

Sem `CLAREIA_IT_HOUSE=1` e três contas o arquivo é pulado, inclusive pelo
`scripts/integration-test.mjs` atual, que cria só duas.
