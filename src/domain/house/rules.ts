/** Regras de Nossa casa compartilhadas pelo backend em memória e espelhadas nas funções SQL. */

export const HOUSE_CAPACITY = 2;
export const INVITE_TTL_DAYS = 7;
/** Intervalo mínimo entre duas gerações de link do mesmo convite. */
export const INVITE_ROTATE_MIN_SECONDS = 60;
/** Convites criados por casa em 24 horas. */
export const INVITE_DAILY_LIMIT = 10;
export const HOUSE_NAME_MAX = 60;
export const DISPLAY_NAME_MAX = 40;

export type HouseErrorCode =
  | 'not_authenticated'
  | 'email_unverified'
  | 'invalid_name'
  | 'invalid_display_name'
  | 'invalid_email'
  | 'invalid_time_zone'
  | 'self_invite'
  | 'already_member'
  | 'invite_pending'
  | 'has_house'
  | 'no_house'
  | 'not_admin'
  | 'house_full'
  | 'house_closed'
  | 'invite_not_found'
  | 'invite_expired'
  | 'invite_revoked'
  | 'invite_declined'
  | 'invite_used'
  | 'rate_limited';

export const HOUSE_ERROR_MESSAGES: Record<HouseErrorCode, string> = {
  not_authenticated: 'Entre na sua conta para continuar.',
  email_unverified: 'Confirme o e-mail da sua conta antes de usar convites.',
  invalid_name: `Dê um nome à casa, com até ${HOUSE_NAME_MAX} caracteres.`,
  invalid_display_name: `Escreva como você quer aparecer, com até ${DISPLAY_NAME_MAX} caracteres.`,
  invalid_email: 'Digite um e-mail válido, como nome@exemplo.com.',
  invalid_time_zone: 'O fuso horário informado não é válido.',
  self_invite: 'Este é o e-mail da sua própria conta.',
  already_member: 'Esta pessoa já participa da casa.',
  invite_pending: 'Já existe um convite pendente para este e-mail. Use “Gerar novo link” nele.',
  has_house: 'Você já participa de uma casa. Saia dela antes de entrar em outra; suas tarefas pessoais ficam como estão.',
  no_house: 'Você ainda não participa de uma casa.',
  not_admin: 'Só quem administra o acesso da casa pode fazer isso.',
  house_full: 'A casa já está com o número máximo de pessoas.',
  house_closed: 'Esta casa foi encerrada.',
  invite_not_found: 'Convite não encontrado. Ele pode ter sido cancelado ou ser destinado a outra conta.',
  invite_expired: 'O convite expirou. Peça um novo.',
  invite_revoked: 'Este convite foi cancelado ou substituído por um link novo.',
  invite_declined: 'Este convite foi recusado.',
  invite_used: 'Este convite já foi usado.',
  rate_limited: 'Muitas tentativas em pouco tempo. Espere um pouco e tente de novo.',
};

export class HouseFailure extends Error {
  readonly code: HouseErrorCode;
  constructor(code: HouseErrorCode) {
    super(HOUSE_ERROR_MESSAGES[code]);
    this.name = 'HouseFailure';
    this.code = code;
  }
}

const CODES = new Set(Object.keys(HOUSE_ERROR_MESSAGES));

/** Lê "house:<código>" das exceções das funções SQL. */
export function houseFailureFromMessage(message: string): HouseFailure | null {
  const match = /house:([a-z_]+)/.exec(message);
  const code = match?.[1];
  return code && CODES.has(code) ? new HouseFailure(code as HouseErrorCode) : null;
}

/**
 * Normalização compatível com o provedor de identidade: só espaços e caixa.
 * Pontos e sufixos "+" são preservados; não inventamos equivalência de endereços.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

export function cleanName(value: string, max: number): string | null {
  const v = value.trim().replace(/\s+/g, ' ');
  return v.length >= 1 && v.length <= max ? v : null;
}

/** Sugestão editável de nome de exibição a partir do e-mail. */
export function suggestDisplayName(email: string): string {
  const local = email.split('@')[0] ?? '';
  const first = local.split(/[._+-]/)[0] ?? '';
  const name = first.slice(0, DISPLAY_NAME_MAX);
  return name ? name.charAt(0).toLocaleUpperCase('pt-BR') + name.slice(1) : '';
}

export const INVITE_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendente',
  accepted: 'Aceito',
  declined: 'Recusado',
  revoked: 'Cancelado',
  expired: 'Expirado',
};

export const DELIVERY_STATUS_LABELS: Record<string, string> = {
  not_configured: 'Envio por e-mail não configurado',
  queued: 'E-mail na fila de envio',
  sent: 'E-mail aceito pelo provedor',
  failed: 'O envio do e-mail não foi concluído',
};
