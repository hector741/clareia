/**
 * Link de convite de Nossa casa: `?convite=<token>#/casa/convite`.
 * Usa parâmetro próprio, sem reaproveitar `token_hash`/`type` dos links de conta.
 * O token é lido antes que o app limpe o endereço e fica só nesta aba (sessionStorage),
 * para sobreviver ao login e ao cadastro. Em outra aba ou aparelho, a pessoa encontra o
 * convite em "Convites recebidos" pela identidade verificada, sem precisar do token.
 */

const PARAM = 'convite';
const STORAGE = 'clareia:pending-invite';
const TOKEN_FORMAT = /^[0-9a-f]{64}$/;

export const INVITE_ROUTE = '/casa/convite';

export function captureInviteToken(location: Location = window.location, history: History = window.history): void {
  const query = new URLSearchParams(location.search);
  const token = query.get(PARAM);
  if (token === null) return;
  if (TOKEN_FORMAT.test(token)) {
    try {
      sessionStorage.setItem(STORAGE, token);
    } catch {
      // Sem armazenamento da aba: o convite continua acessível em Convites recebidos.
    }
  }
  query.delete(PARAM);
  const search = query.toString();
  history.replaceState(null, '', `${location.pathname}${search ? `?${search}` : ''}${location.hash}`);
}

export function pendingInviteToken(): string | null {
  try {
    const token = sessionStorage.getItem(STORAGE);
    return token && TOKEN_FORMAT.test(token) ? token : null;
  } catch {
    return null;
  }
}

export function clearPendingInvite(): void {
  try {
    sessionStorage.removeItem(STORAGE);
  } catch {
    // nada a limpar
  }
}

/** Endereço do convite na própria origem do app (nunca de um parâmetro externo). */
export function inviteLink(token: string, location: Pick<Location, 'origin' | 'pathname'> = window.location): string {
  return `${location.origin}${location.pathname}?${PARAM}=${token}#${INVITE_ROUTE}`;
}
