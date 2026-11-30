# Nossa casa — plano e estado real

Módulo para duas pessoas, cada uma com sua conta, compartilharem tarefas da casa sem misturar
os dados pessoais. **O módulo não está concluído.** As fases A–C estão implementadas e testadas
localmente; envio de e-mail e as fases D–F estão pendentes.

Na publicação o módulo fica desligado: menu, telas e captura do link só existem com
`VITE_BACKEND=memory` (local e testes) ou `VITE_FEATURE_HOUSE=1`. Ligar em produção só depois de
aplicar e validar a migração.

## Estado por fase

| Fase | Conteúdo | Estado |
| --- | --- | --- |
| A | Modelo de domínio, regras, códigos de erro, decisões de segurança | Feito |
| B | Casa, membros, convites (token, rotação, expiração, limite), migração SQL + RLS | Feito no backend em memória; SQL escrito, **não aplicado nem testado em banco real** |
| C | Telas: Nossa casa, Convites recebidos, revisão do convite, conta errada, saída | Feito (e2e a 360 px + axe) |
| C' | Envio de convite por e-mail (Edge Function + provedor) | Pendente: fila `house_invite_deliveries` fica em `not_configured` e a tela avisa |
| D | Tarefas compartilhadas: assumir, propor, aceitar, recusar, contrapropor, transferir, estados de execução, comentários, histórico, notificações internas, integração com Hoje por referência | Não iniciado |
| E | Rotinas, rodízio e tarefas conjuntas com partes | Não iniciado |
| F | Regressão completa, validação com pessoas reais | Não iniciado |

## Critérios de aceite cobertos até aqui

Cobertos por teste automatizado (memória + e2e): CASA01, 02, 05, 06, 07, 08, 09, 10, 11, 12,
13, 14, 17, 18, 19, 39, 40, 41, 42. A cobertura de CASA20/21 (RLS e grants) está **escrita** em
`src/backend/supabase.house.integration.test.ts`, mas não foi executada.

Pendentes: CASA15/16 (e-mail real), CASA22 em diante que dependem das fases D–F.

## Ponto de retomada

1. Validar a migração num projeto Supabase **de teste** (nunca o de produção):
   ver `TESTES.md`, seção "Integração real".
2. Fase D: criar `src/domain/house/tasks.ts` (máquina de estados da tarefa compartilhada) com
   testes antes da UI, depois `house_tasks`, `house_task_events` e RPCs na mesma linha da
   migração atual (security definer, sem grants diretos).
3. Próximo comando para confirmar que nada regrediu antes de continuar:

```powershell
npm.cmd run check
$env:PLAYWRIGHT_BROWSERS_PATH="<cache do playwright>"; npx playwright test
```

Última execução (30/11/2026): `npm run check` ok (160 testes, 15 pulados por exigirem Supabase
real); Playwright 42/42.
