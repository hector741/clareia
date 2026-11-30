# Evolução do Clareia — checklist dos 48 IDs e C1–C7

Base: commit `28cb08a` da `main`, mais as alterações locais ainda não publicadas (compras: comparação com a compra anterior no mesmo mercado).
Publicação em produção: fora desta execução.

Legenda: **Feito** = fluxo funcional na interface + dados/regras verificados · **Parcial** = parte entregue, falta o restante · **Pendente** = não iniciado · **Depende de credencial** = o código existe ou será feito, mas a verificação externa precisa de configuração.

## Correções da primeira passagem

| ID | Item | Status | Evidência / pendência |
|----|------|--------|------------------------|
| C1 | Destacar hoje × Iniciar temporizador | Parcial | Nomes, dicas e testes ajustados (`TaskRow`, `TaskTimer`, `TodayPage`, `README`, e2e). Falta: acesso direto ao destaque na tela Hoje quando não há destaques. |
| C2 | Próxima etapa no painel do temporizador | Feito | `PanelStep` em `PomodoroPanel.tsx`; ação de domínio `nextOpenSubtask` / `withSubtaskDone` em `taskInput.ts`. e2e `etapas-painel.spec.ts`. Falta o Modo Agora (item 13), que deve reutilizar a mesma ação. |
| C3 | Destino na captura de Próximas | Feito | `QuickAddTask` com `showDestinations`: Amanhã (padrão), Escolher dia, Guardar na Entrada, com "Vai para: …" antes de salvar. e2e `proximas.spec.ts`. |
| C4 | Modo corredor em "Ir às compras" (360×800) | Feito | No modo mercado: saldo compacto (sticky) e botão "Adicionar item" antes da lista; itens antes do resumo; ferramentas administrativas recolhidas em "Ferramentas da lista" no fim. e2e `corredor.spec.ts` com orçamento, produto e Pomodoro pausado: caixa visível e tocável sem rolar. Não comparei com o layout antigo no mesmo teste. |
| C5 | Rascunho de nova lista | Feito | `src/app/drafts.ts` (chave por conta, formulário e registro); `ListDialog` recupera, avisa e permite "Descartar rascunho"; remove após criar. e2e `rascunho de nova lista`. Demais formulários: item 46. |
| C6 | Foco ao navegar e abrir menu | Feito | Correção em `AppShell.tsx` (transferência de foco cancelada por interação); teste de regressão `e2e/foco-menu.spec.ts` (falhava antes da correção). |
| C7 | Confirmações repetidas no celular | Feito | `feedback.tsx`: só o aviso mais recente de sucesso/informação aparece; aviso com "Desfazer" continua visível enquanto ativo; erros não mudam. e2e a 360 px. Falta teste específico do "Desfazer" preservado. |

## Pacote A — Escolher, começar e retomar

| ID | Item | Status |
|----|------|--------|
| 11 | Destaques de hoje: vagas, remover/substituir no quarto | Pendente |
| 13 | Modo Agora | Pendente |
| 14 | Me ajuda a começar (manual, modelos, IA via servidor) | Pendente · IA depende de credencial de servidor |
| 15 | Só cinco minutos | Pendente |
| 16 | Lembrei de outra coisa (captura durante foco) | Pendente |
| 17 | Visualização do tempo (restante, decorrido, anel) | Pendente |
| 18 | Aviso de transição configurável | Pendente |
| 19 | Onde parei (nota e referência de etapa) | Pendente |
| 22 | Esforço parcial (registro separado de Pomodoros) | Pendente |

## Pacote B — Capturar e escolher o que cabe

| ID | Item | Status |
|----|------|--------|
| 01 | Captura em lote | Pendente |
| 02 | Datas em português | Pendente |
| 03 | Triagem da Entrada | Pendente |
| 04 | Modelos de tarefa | Pendente |
| 05 | Receber links (compartilhamento da PWA) | Pendente · depende de navegador/aparelho |
| 06 | Ditar e revisar | Pendente |
| 07 | Duração aproximada | Pendente |
| 08 | Orçamento de tempo | Pendente |
| 09 | O que cabe agora? | Pendente |
| 10 | Linha do tempo | Pendente |
| 12 | Aguardando resposta | Pendente |

## Pacote C — Replanejamento, progresso e rotinas

| ID | Item | Status |
|----|------|--------|
| 20 | Meu dia mudou (lote com prévia e desfazer) | Pendente |
| 21 | Retorno após ausência | Pendente |
| 23 | Fechamento do dia | Pendente |
| 24 | Revisão semanal | Pendente |
| 25 | Recorrência flexível | Pendente |
| 26 | Rotinas guiadas | Pendente |
| 27 | Versão curta da rotina | Pendente |
| 28 | Hora de se preparar (cálculo para trás) | Pendente |
| 29 | Espera entre etapas | Pendente |
| 30 | Modelos de dia | Pendente |
| 33 | Desfazer depois do aviso | Pendente |

## Pacote D — Preferências, acesso inicial e rascunhos

| ID | Item | Status |
|----|------|--------|
| 31 | Aparência com prévia | Pendente |
| 32 | Quantidade de informação | Pendente |
| 35 | Experimentar antes do cadastro | Pendente |
| 36 | Ouvir a próxima etapa | Pendente |
| 46 | Rascunhos recuperáveis | Parcial · nova lista feita (C5); tarefas e itens de compra pendentes |

## Pacote E — Compras no dia a dia

| ID | Item | Status |
|----|------|--------|
| 37 | Vincular compra e tarefa | Pendente |
| 38 | Modo corredor | Parcial · C4 entregue (pendentes, saldo, botão contextual, ferramentas recolhidas). Falta previsão e preços desconhecidos em destaque no próprio corredor. |
| 39 | Ordem dos corredores | Pendente |
| 40 | Essenciais e opcionais | Pendente |
| 41 | Reposição habitual | Pendente |

Já existente antes desta execução: comparação de gasto com a compra anterior no mesmo mercado (somente itens comuns), na tela de detalhes da compra.

## Pacote F — Desempenho, sincronização e integrações

| ID | Item | Status |
|----|------|--------|
| 48 | Abrir Hoje rapidamente | Parcial · medição de linha de base feita (bundle 958 kB, 276,8 kB gzip); sem otimização ainda |
| 44 | Edições concorrentes | Pendente |
| 43 | Uso sem sinal (fila persistente) | Pendente |
| 34 | Lembretes e Web Push | Pendente · depende de chaves VAPID e servidor |
| 42 | Lista compartilhada da casa | Pendente · depende de Supabase com dois usuários para validar permissões |
| 45 | Agenda externa em leitura (.ics) | Pendente |
| 47 | Continuar o foco em outro aparelho | Pendente |

## Verificações

Executadas nesta passagem:

- `npm run typecheck`, `npm run lint`: sem erros.
- `npm run test` (Vitest): 145 passaram, 10 de integração real puladas (exigem Supabase configurado).
- `npm run build`: passou; bundle principal 958 kB (276,8 kB gzip). Linha de base da auditoria: 951 kB / 275 kB.
- `npx playwright test` (chromium): 40 de 40 passaram.

Não executadas nesta passagem:

- Testes de integração com Supabase real (`node scripts/integration-test.mjs`): precisam de `.env.supabase` local com credenciais de teste; não foram rodados aqui.
- Testes em outros navegadores, leitor de tela real e teste manual em aparelho.

## Migrações

Nenhuma migração nova nesta passagem. As mudanças desta etapa são só de interface e de regras no cliente (`PanelStep`, `QuickAddTask`, `feedback`, `drafts`). Quando os itens de persistência (1, 19, 22, 11, 44 etc.) forem implementados, cada migração deve ser incremental e compatível com contas antigas e backups v1/v2.

## Configuração necessária (para itens dependentes)

- Supabase de teste: `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` (cliente, já usadas pelo app); `.env.supabase` para o script de integração. Nenhuma chave de serviço deve ir ao cliente.
- Item 14 (IA): URL e chave do provedor, somente no servidor; nomes a definir.
- Item 34 (Web Push): par de chaves VAPID, somente no servidor.
- Item 42: dois usuários de teste no Supabase para validar permissões e revogação.

Não há segredo neste arquivo.

## Roteiro de validação com pessoas

Observar, por pessoa:

1. Tempo até o primeiro passo ("Entregar as fotos do apartamento" com três etapas, destacar, iniciar o temporizador).
2. Acerto na retomada após fechar e reabrir o app.
3. Preservação do prazo ao replanejar em lote (item 20, ainda pendente).
4. Toques até marcar o primeiro produto no modo "Ir às compras" (depende de C4).
