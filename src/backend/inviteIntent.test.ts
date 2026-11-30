import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureInviteToken, clearPendingInvite, inviteLink, pendingInviteToken } from './inviteIntent';
import { readUrlIntent } from './urlIntent';

const TOKEN = 'a'.repeat(64);

function fakeLocation(search: string, hash: string) {
  return { pathname: '/', search, hash } as Location;
}

function fakeHistory() {
  const calls: string[] = [];
  const history = {
    replaceState: (_s: unknown, _t: string, url: string) => {
      calls.push(url);
    },
  } as unknown as History;
  return { history, calls };
}

describe('link de convite (CASA05/CASA19)', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('guarda o token, tira só o parâmetro do convite e mantém a rota', () => {
    const { history, calls } = fakeHistory();
    captureInviteToken(fakeLocation(`?convite=${TOKEN}`, '#/casa/convite'), history);
    expect(pendingInviteToken()).toBe(TOKEN);
    expect(calls).toEqual(['/#/casa/convite']);
    clearPendingInvite();
    expect(pendingInviteToken()).toBeNull();
  });

  it('não interfere nos links de confirmação e recuperação de senha', () => {
    const { history, calls } = fakeHistory();
    const location = fakeLocation(`?token_hash=abc&type=recovery&convite=${TOKEN}`, '');
    captureInviteToken(location, history);
    expect(calls).toEqual(['/?token_hash=abc&type=recovery']);
    expect(readUrlIntent({ search: '?token_hash=abc&type=recovery', hash: '' })).toEqual({
      kind: 'verify',
      tokenHash: 'abc',
      type: 'recovery',
    });

    const untouched = fakeHistory();
    captureInviteToken(fakeLocation('?token_hash=abc&type=email', ''), untouched.history);
    expect(untouched.calls).toEqual([]);
    expect(pendingInviteToken()).toBe(TOKEN);
  });

  it('ignora token fora do formato e não usa endereço externo no link', () => {
    clearPendingInvite();
    const { history } = fakeHistory();
    captureInviteToken(fakeLocation('?convite=https://malicioso.example/x', ''), history);
    expect(pendingInviteToken()).toBeNull();
    expect(inviteLink(TOKEN, { origin: 'https://clareia.app', pathname: '/' })).toBe(
      `https://clareia.app/?convite=${TOKEN}#/casa/convite`,
    );
  });
});
