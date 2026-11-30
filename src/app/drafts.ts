/**
 * Rascunhos de formulário guardados neste aparelho. A chave isola cada rascunho por conta,
 * formulário e registro: outra conta ou outro formulário nunca lê o mesmo conteúdo.
 * O rascunho é apoio, não dado da conta: se o armazenamento falhar, o formulário segue normal.
 */
const PREFIX = 'clareia:draft:v1:';

export function draftKey(userId: string, form: string, record = 'new'): string {
  return `${PREFIX}${userId}:${form}:${record}`;
}

/** Lê o rascunho e devolve null se estiver ausente, corrompido ou com formato que não reconhecemos. */
export function readDraft<T>(key: string, parse: (raw: unknown) => T | null): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    return parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeDraft(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Armazenamento cheio ou bloqueado: o formulário continua funcionando sem o rascunho.
  }
}

export function removeDraft(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nada a fazer: o rascunho expira junto com a limpeza do navegador.
  }
}

/** Validação mínima de um objeto com campos de texto conhecidos. */
export function textFields<K extends string>(raw: unknown, keys: readonly K[]): Record<K, string> | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const out = {} as Record<K, string>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value !== 'string') return null;
    out[key] = value;
  }
  return out;
}
