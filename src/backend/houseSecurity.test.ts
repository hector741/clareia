import { createHash } from 'node:crypto';
import type { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { HouseFailure, type HouseErrorCode } from '../domain/house/rules';
import { addUser, rpcClient, runAs } from '../test/pgHouse';
import { pgDb, postgresWorld } from '../test/houseWorlds';
import { createSupabaseHouse } from './supabaseHouse';

/**
 * Garantias de segurança de Nossa casa no Postgres com as migrações e os privilégios padrão do
 * Supabase (CASA06/09/12/13/20/21). Expiração e intervalo de rotação são simulados mudando datas
 * direto no banco, já que o Postgres usa o relógio real.
 */

async function failsWith(promise: Promise<unknown>, code: HouseErrorCode) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(HouseFailure);
  expect((error as HouseFailure).code).toBe(code);
}

async function denied(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(String((error as Error | null)?.message)).toMatch(/permission denied/);
}

let db: PGlite;
beforeAll(async () => {
  db = await pgDb();
}, 60_000);

describe('Nossa casa: segurança no Postgres', { timeout: 60_000 }, () => {
  it('CASA21: RLS ligada e nenhum acesso direto às tabelas da casa, nem para quem é da casa', async () => {
    const w = await postgresWorld.shared();
    await w.a.createTask({ title: 'Trocar o gás', notes: '', dueDate: null, mode: 'free' });
    const member = (await db.query<{ id: string }>("select id from auth.users where email = 'ana@exemplo.com'")).rows[0]!.id;
    const { rows: tables } = await db.query<{ name: string; rls: boolean }>(
      "select relname as name, relrowsecurity as rls from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'house%'",
    );
    expect(tables).toHaveLength(14);
    for (const t of tables) {
      expect(t.rls, `RLS em ${t.name}`).toBe(true);
      for (const uid of [member, null]) {
        await denied(runAs({ db, uid }, `select * from public.${t.name} limit 1`));
        await denied(runAs({ db, uid }, `delete from public.${t.name}`));
      }
    }
    await denied(runAs({ db, uid: member }, "update public.house_members set role = 'admin'"));
  });

  it('CASA20/CASA21: funções internas não executáveis; públicas só para quem entrou; todas com search_path fixo', async () => {
    const { rows } = await db.query<{ name: string; definer: boolean; config: string[] | null; anon: boolean; auth: boolean; pub: boolean }>(
      `select p.oid::regprocedure::text as name, p.prosecdef as definer, p.proconfig as config,
         has_function_privilege('anon', p.oid, 'execute') as anon,
         has_function_privilege('authenticated', p.oid, 'execute') as auth,
         exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0 and x.privilege_type = 'EXECUTE') as pub
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'house%'`,
    );
    expect(rows.length).toBeGreaterThan(40);
    for (const f of rows) {
      expect(f.anon, `anon executa ${f.name}`).toBe(false);
      expect(f.pub, `PUBLIC executa ${f.name}`).toBe(false);
      expect(f.auth, `authenticated e ${f.name}`).toBe(!f.name.startsWith('house__'));
      if (f.definer) expect(f.config, `search_path de ${f.name}`).toContain('search_path=""');
    }
    const anon = createSupabaseHouse(rpcClient(db, null));
    await expect(anon.getState()).rejects.toThrow(/permission denied/);
  });

  it('CASA06/CASA12/CASA13: token só como digest; prévia não consome; só a identidade destinatária aceita', async () => {
    const w = await postgresWorld.shared();
    const d = await addUser(db, 'dora@exemplo.com', false);
    const dora = createSupabaseHouse(rpcClient(db, d));
    await w.c.createHouse('Casa da Carla', 'Carla', 'America/Sao_Paulo');
    const issued = await w.c.createInvite('  Dora@Exemplo.com ');
    expect(issued.token).toMatch(/^[0-9a-f]{64}$/);
    const digest = createHash('sha256').update(issued.token).digest('hex');
    const stored = await db.query<{ n: number; leaked: number }>(
      `select count(*) filter (where token_digest = $1)::int as n,
         count(*) filter (where i::text like '%' || $2 || '%')::int as leaked from public.house_invites i`,
      [digest, issued.token],
    );
    expect(stored.rows[0]).toEqual({ n: 1, leaked: 0 });
    const elsewhere = await db.query<{ n: number }>(
      `select (select count(*) from public.house_events e where e::text like '%' || $1 || '%')
            + (select count(*) from public.house_invite_deliveries x where x::text like '%' || $1 || '%') as n`,
      [issued.token],
    );
    expect(Number(elsewhere.rows[0]!.n)).toBe(0);
    expect(JSON.stringify(await w.c.getState())).not.toContain(issued.token);

    // E-mail não confirmado: nada de convite recebido nem aceite.
    await failsWith(dora.listReceivedInvites(), 'email_unverified');
    await failsWith(dora.acceptInvite(issued.invite.id, 'Dora'), 'email_unverified');
    await db.query('update auth.users set email_confirmed_at = now() where id = $1', [d]);

    // Terceiro (Ana, já em outra casa) com o link vê só a prévia e não entra.
    const preview = await w.a.previewInvite(issued.token);
    expect(preview.forYou).toBe(false);
    expect(preview.emailHint).toBe('d***@exemplo.com');
    await failsWith(w.a.acceptInvite(issued.invite.id, 'Ana'), 'invite_not_found');
    await failsWith(w.a.previewInvite('0'.repeat(64)), 'invite_not_found');

    expect((await dora.previewInvite(issued.token)).forYou).toBe(true);
    expect((await dora.getState()).house).toBeNull();
    const joined = await dora.acceptInvite(issued.invite.id, 'Dora');
    expect(joined.members.map((m) => m.displayName)).toEqual(['Carla', 'Dora']);
    expect((await dora.acceptInvite(issued.invite.id, 'Dora')).members).toHaveLength(2);
  });

  it('CASA09: rotação com intervalo mínimo invalida o link anterior; expirado não entra', async () => {
    const w = await postgresWorld.shared();
    await w.b.leaveHouse();
    const issued = await w.a.createInvite('bruno@exemplo.com');
    await failsWith(w.a.rotateInvite(issued.invite.id), 'rate_limited');
    await db.query("update public.house_invites set created_at = now() - interval '2 minutes', rotated_at = null where id = $1", [issued.invite.id]);
    const rotated = await w.a.rotateInvite(issued.invite.id);
    expect(rotated.token).not.toBe(issued.token);
    await failsWith(w.b.previewInvite(issued.token), 'invite_not_found');
    expect((await w.b.previewInvite(rotated.token)).forYou).toBe(true);

    await db.query("update public.house_invites set expires_at = now() - interval '1 second' where id = $1", [issued.invite.id]);
    await failsWith(w.b.acceptInvite(issued.invite.id, 'Bruno'), 'invite_expired');
    expect(await w.b.listReceivedInvites()).toEqual([]);
  });

  it('CASA10/CASA40: capacidade, uma casa por pessoa e convite antigo não restaura quem saiu', async () => {
    const w = await postgresWorld.shared();
    await failsWith(w.a.createInvite('carla@exemplo.com'), 'house_full');
    const { rows } = await db.query<{ id: string }>("select id from public.house_invites where email = 'bruno@exemplo.com'");
    await w.b.leaveHouse();
    await failsWith(w.b.acceptInvite(rows[0]!.id, 'Bruno'), 'invite_used');
    await failsWith(w.b.listTasks(), 'no_house');
    await w.c.createHouse('Casa da Carla', 'Carla', 'America/Sao_Paulo');
    const forA = await w.c.createInvite('ana@exemplo.com');
    await failsWith(w.a.acceptInvite(forA.invite.id, 'Ana'), 'has_house');
  });
});
