/** Nossa casa: espaço compartilhado por contas individuais. Nada daqui entra no snapshot pessoal nem no backup. */

export type HouseRole = 'admin' | 'member';
export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'revoked' | 'expired';
/** Estado de entrega do e-mail, separado do estado do convite. */
export type DeliveryStatus = 'not_configured' | 'queued' | 'sent' | 'failed';

export interface House {
  id: string;
  name: string;
  timeZone: string;
  capacity: number;
  createdAt: string;
}

export interface HouseMember {
  userId: string;
  displayName: string;
  role: HouseRole;
  joinedAt: string;
  isYou: boolean;
}

/** Convite visto por quem administra a casa. Nunca traz o token nem o digest. */
export interface SentInvite {
  id: string;
  email: string;
  status: InviteStatus;
  deliveryStatus: DeliveryStatus;
  expiresAt: string;
  createdAt: string;
  version: number;
}

export interface HouseState {
  house: House | null;
  myRole: HouseRole | null;
  members: HouseMember[];
  invites: SentInvite[];
}

/** Convite destinado à identidade verificada da pessoa conectada. */
export interface ReceivedInvite {
  id: string;
  houseName: string;
  inviterName: string;
  expiresAt: string;
}

/** Revisão de um convite aberto por link. Abrir não consome o convite. */
export interface InvitePreview {
  inviteId: string;
  houseName: string;
  inviterName: string;
  expiresAt: string;
  status: InviteStatus;
  /** O convite é para o e-mail da conta conectada. */
  forYou: boolean;
  /** E-mail convidado, mascarado (ex.: "a***@exemplo.com"). */
  emailHint: string;
}

/** Resultado da criação ou rotação: o link bruto só é devolvido nesta resposta. */
export interface IssuedInvite {
  invite: SentInvite;
  token: string;
}

export const EMPTY_HOUSE_STATE: HouseState = { house: null, myRole: null, members: [], invites: [] };
