# E-mail e redirecionamentos

## Link do convite

Formato: `https://<origem do app>/?convite=<token>#/casa/convite`.

- O link é montado a partir da origem atual do app; não existe parâmetro de retorno, então não há
  como redirecionar para endereço externo (CASA19).
- `src/backend/inviteIntent.ts` lê `convite` **antes** de o backend iniciar, guarda em
  `sessionStorage` (`clareia:pending-invite`) só se tiver o formato esperado e remove apenas esse
  parâmetro da URL. Links de confirmação de e-mail e recuperação de senha (`token_hash`, `type`)
  continuam funcionando no mesmo endereço (CASA05).
- Sem login, a tela de entrada avisa que há um convite. Depois do login ou cadastro o app volta para
  a revisão do convite (`InviteRedirect`).
- Em outra aba ou aparelho (por exemplo, depois de confirmar o e-mail), o convite é encontrado pela
  identidade verificada em **Nossa casa → Convites recebidos**, sem depender do token.

## Envio por e-mail — pendente

Estado atual: cada convite cria uma linha em `house_invite_deliveries` com status
`not_configured`, e a tela mostra "Envio por e-mail não configurado" ao lado do link copiável.
Nenhuma mensagem é enviada.

Para ativar (exige decisão e contratação de provedor pela pessoa responsável):

1. Escolher o provedor de e-mail transacional e verificar o domínio remetente (SPF/DKIM).
2. Criar uma Edge Function que lê a fila, monta o e-mail em português e envia. A chave do provedor
   fica em segredo da Edge Function (`supabase secrets set`), **nunca** em variável `VITE_*`.
3. O link no e-mail precisa do token em texto; como o banco guarda só o digest, a função de
   criação/rotação deve entregar o token à Edge Function no mesmo fluxo servidor (sem passar pelo
   navegador e sem gravar em log).
4. Em Auth → URL Configuration, incluir a URL publicada do app nos redirecionamentos permitidos.
5. Testar só com endereços designados para teste (CASA15/16).
