import {
  HOUSE_CAPACITY,
  HouseFailure,
  INVITE_DAILY_LIMIT,
  INVITE_ROTATE_MIN_SECONDS,
  INVITE_TTL_DAYS,
  DISPLAY_NAME_MAX,
  HOUSE_NAME_MAX,
  cleanName,
  isValidEmail,
  maskEmail,
  normalizeEmail,
} from '../domain/house/rules';
import type {
  DeliveryStatus,
  HouseRole,
  HouseState,
  InvitePreview,
  InviteStatus,
  IssuedInvite,
  ReceivedInvite,
  SentInvite,
} from '../domain/house/types';
import {
  applyTaskAction,
  cleanComment,
  newTask,
  returnOnLeave,
  type ActionResult,
  type HouseTask,
  type HouseTaskDetail,
  type InboxItem,
  type InboxKind,
  type TaskEventKind,
} from '../domain/house/tasks';
import { diffDays, isValidDateString, localDateOf } from '../domain/dates';
import {
  actOnOccurrence as applyOccurrence,
  changeRoutine as applyChange,
  endRoutine as applyEnd,
  newRoutine,
  releaseRoutineOnLeave,
  respondRoutine as applyResponse,
  RANGE_MAX_DAYS,
  type HouseRoutine,
  type OccurrenceRecord,
  type RoutineEventKind,
  type RoutineNotice,
} from '../domain/house/routines';
import type { KeyValue } from './memory';
import type { HouseApi } from './types';

/**
 * Simulador de Nossa casa para testes e `VITE_BACKEND=memory`. O armazenamento é comum a
 * todas as contas do navegador, como um servidor; as regras espelham as funções SQL.
 * Não comprova RLS nem concorrência real do Postgres.
 */

interface DbHouse {
  id: string;
  name: string;
  timeZone: string;
  capacity: number;
  status: 'active' | 'closed';
  createdBy: string;
  createdAt: string;
}

interface DbMember {
  houseId: string;
  userId: string;
  email: string;
  displayName: string;
  role: HouseRole;
  status: 'active' | 'left' | 'removed';
  joinedAt: string;
  leftAt: string | null;
}

interface DbInvite {
  id: string;
  houseId: string;
  email: string;
  invitedBy: string;
  tokenDigest: string;
  version: number;
  status: InviteStatus;
  expiresAt: string;
  createdAt: string;
  rotatedAt: string | null;
  acceptedBy: string | null;
}

interface DbDelivery {
  inviteId: string;
  version: number;
  status: DeliveryStatus;
}

interface DbEvent {
  houseId: string;
  actorId: string;
  kind: string;
  subjectId: string | null;
  at: string;
}

type DbTask = HouseTask & { houseId: string };

interface DbComment {
  id: string;
  taskId: string;
  authorId: string;
  body: string;
  createdAt: string;
}

interface DbTaskEvent {
  taskId: string;
  actorId: string;
  kind: TaskEventKind;
  at: string;
}

type DbRoutine = HouseRoutine & { houseId: string };

interface DbRoutineEvent {
  routineId: string;
  actorId: string;
  kind: RoutineEventKind;
  date: string | null;
  at: string;
}

interface DbInbox {
  id: string;
  houseId: string;
  recipientId: string;
  actorId: string;
  kind: InboxKind;
  taskId: string | null;
  routineId?: string | null;
  count: number;
  updatedAt: string;
  readAt: string | null;
}

interface Db {
  houses: DbHouse[];
  members: DbMember[];
  invites: DbInvite[];
  deliveries: DbDelivery[];
  events: DbEvent[];
  tasks: DbTask[];
  comments: DbComment[];
  taskEvents: DbTaskEvent[];
  inbox: DbInbox[];
  routines: DbRoutine[];
  occurrences: OccurrenceRecord[];
  routineEvents: DbRoutineEvent[];
}

export interface MemoryIdentity {
  id: string;
  email: string;
  verified: boolean;
}

const KEY = 'clareia-memory:houses';
const DAY_MS = 86_400_000;

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('pt-BR', { timeZone: tz });
    return tz.length > 0;
  } catch {
    return false;
  }
}

export function createMemoryHouse(
  kv: KeyValue,
  identity: () => MemoryIdentity | null,
  now: () => Date = () => new Date(),
): HouseApi {
  const load = (): Db => ({
    houses: [],
    members: [],
    invites: [],
    deliveries: [],
    events: [],
    tasks: [],
    comments: [],
    taskEvents: [],
    inbox: [],
    routines: [],
    occurrences: [],
    routineEvents: [],
    ...(JSON.parse(kv.get(KEY) ?? '{}') as Partial<Db>),
  });
  const save = (db: Db) => kv.set(KEY, JSON.stringify(db));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const iso = () => now().toISOString();

  const me = () => {
    const u = identity();
    if (!u) throw new HouseFailure('not_authenticated');
    if (!u.verified) throw new HouseFailure('email_unverified');
    return { id: u.id, email: normalizeEmail(u.email) };
  };

  const expireStale = (db: Db) => {
    const t = iso();
    for (const i of db.invites) if (i.status === 'pending' && i.expiresAt <= t) i.status = 'expired';
  };

  const activeMember = (db: Db, userId: string) =>
    db.members.find((m) => m.userId === userId && m.status === 'active') ?? null;

  const activeHouseOf = (db: Db, userId: string) => {
    const member = activeMember(db, userId);
    const house = member ? db.houses.find((h) => h.id === member.houseId && h.status === 'active') : undefined;
    return member && house ? { member, house } : null;
  };

  const requireAdmin = (db: Db, userId: string) => {
    const found = activeHouseOf(db, userId);
    if (!found) throw new HouseFailure('no_house');
    if (found.member.role !== 'admin') throw new HouseFailure('not_admin');
    return found;
  };

  const activeCount = (db: Db, houseId: string) =>
    db.members.filter((m) => m.houseId === houseId && m.status === 'active').length;

  const event = (db: Db, houseId: string, actorId: string, kind: string, subjectId: string | null = null) =>
    db.events.push({ houseId, actorId, kind, subjectId, at: iso() });

  const sentView = (db: Db, i: DbInvite): SentInvite => ({
    id: i.id,
    email: i.email,
    status: i.status,
    deliveryStatus:
      db.deliveries.find((d) => d.inviteId === i.id && d.version === i.version)?.status ?? 'not_configured',
    expiresAt: i.expiresAt,
    createdAt: i.createdAt,
    version: i.version,
  });

  const nameOf = (db: Db, houseId: string, userId: string) =>
    db.members.find((m) => m.houseId === houseId && m.userId === userId)?.displayName ?? 'Alguém';

  const stateFor = (db: Db, userId: string): HouseState => {
    const found = activeHouseOf(db, userId);
    if (!found) return { house: null, myRole: null, members: [], invites: [] };
    const { house, member } = found;
    return {
      house: { id: house.id, name: house.name, timeZone: house.timeZone, capacity: house.capacity, createdAt: house.createdAt },
      myRole: member.role,
      members: db.members
        .filter((m) => m.houseId === house.id && m.status === 'active')
        .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
        .map((m) => ({ userId: m.userId, displayName: m.displayName, role: m.role, joinedAt: m.joinedAt, isYou: m.userId === userId })),
      invites:
        member.role === 'admin'
          ? db.invites
              .filter((i) => i.houseId === house.id)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
              .map((i) => sentView(db, i))
          : [],
    };
  };

  /** Busca por ID apenas entre os convites destinados à identidade conectada. */
  const ownInvite = (db: Db, inviteId: string, email: string) => {
    const invite = db.invites.find((i) => i.id === inviteId && i.email === email);
    if (!invite) throw new HouseFailure('invite_not_found');
    return invite;
  };

  /** Token e digest são calculados antes de ler o estado: entre ler e gravar não há espera. */
  const newToken = async () => {
    const token = randomToken();
    return { token, digest: await sha256Hex(token) };
  };

  const issue = (db: Db, invite: DbInvite, digest: string) => {
    invite.tokenDigest = digest;
    db.deliveries.push({ inviteId: invite.id, version: invite.version, status: 'not_configured' });
  };

  const requireMember = (db: Db, userId: string) => {
    const found = activeHouseOf(db, userId);
    if (!found) throw new HouseFailure('no_house');
    return found;
  };

  const partnerOf = (db: Db, houseId: string, userId: string) =>
    db.members.find((m) => m.houseId === houseId && m.status === 'active' && m.userId !== userId)?.userId ?? null;

  const taskIn = (db: Db, houseId: string, taskId: string) => {
    const task = db.tasks.find((t) => t.id === taskId && t.houseId === houseId);
    if (!task) throw new HouseFailure('task_not_found');
    return task;
  };

  const taskView = ({ houseId: _houseId, ...task }: DbTask): HouseTask => ({
    ...task,
    joint: task.joint ?? false,
    parts: task.parts ?? [],
  });

  /** Avisos não lidos do mesmo tipo e tarefa se acumulam num só, sem cascata de alertas. */
  const record = (db: Db, houseId: string, actorId: string, result: ActionResult) => {
    const at = iso();
    for (const kind of result.events) db.taskEvents.push({ taskId: result.task.id, actorId, kind, at });
    for (const notice of result.notices) pushNotice(db, houseId, actorId, notice.recipientId, notice.kind, result.task.id);
  };

  const pushNotice = (
    db: Db,
    houseId: string,
    actorId: string,
    recipientId: string,
    kind: InboxKind,
    taskId: string | null,
    routineId: string | null = null,
  ) => {
    const at = iso();
    const open = db.inbox.find(
      (n) => n.recipientId === recipientId && n.kind === kind && n.taskId === taskId && (n.routineId ?? null) === routineId && !n.readAt,
    );
    if (open) Object.assign(open, { count: open.count + 1, updatedAt: at, actorId });
    else
      db.inbox.push({ id: crypto.randomUUID(), houseId, recipientId, actorId, kind, taskId, routineId, count: 1, updatedAt: at, readAt: null });
  };

  const routineIn = (db: Db, houseId: string, routineId: string) => {
    const routine = db.routines.find((r) => r.id === routineId && r.houseId === houseId);
    if (!routine) throw new HouseFailure('routine_not_found');
    return routine;
  };

  const routineView = ({ houseId: _houseId, ...routine }: DbRoutine): HouseRoutine => routine;

  const routineCtx = (db: Db, house: DbHouse, actorId: string) => ({
    actorId,
    partnerId: partnerOf(db, house.id, actorId),
    today: localDateOf(now(), house.timeZone),
    now: iso(),
    newId: () => crypto.randomUUID(),
  });

  const saveRoutine = (
    db: Db,
    houseId: string,
    actorId: string,
    routine: HouseRoutine,
    events: RoutineEventKind[],
    notices: RoutineNotice[] = [],
  ) => {
    const index = db.routines.findIndex((r) => r.id === routine.id);
    if (index >= 0) db.routines[index] = { ...routine, houseId };
    else db.routines.push({ ...routine, houseId });
    for (const kind of events) db.routineEvents.push({ routineId: routine.id, actorId, kind, date: null, at: iso() });
    for (const n of notices) pushNotice(db, houseId, actorId, n.recipientId, n.kind, null, routine.id);
  };

  /** Antes de alguém sair ou ser removido: devolve o que estava com a pessoa e libera os acordos dela. */
  const releaseMember = (db: Db, houseId: string, userId: string) => {
    for (const [index, task] of db.tasks.entries()) {
      if (task.houseId !== houseId) continue;
      const result = returnOnLeave(taskView(task), userId, iso());
      if (!result) continue;
      db.tasks[index] = { ...result.task, houseId };
      record(db, houseId, userId, result);
    }
    for (const routine of db.routines.filter((r) => r.houseId === houseId)) {
      const released = releaseRoutineOnLeave(routineView(routine), userId, iso());
      if (released) saveRoutine(db, houseId, userId, released, ['routine_changed']);
    }
  };

  const ctxFor = (db: Db, houseId: string, actorId: string) => ({
    actorId,
    partnerId: partnerOf(db, houseId, actorId),
    now: iso(),
    newId: () => crypto.randomUUID(),
  });

  return {
    async getState() {
      await tick();
      const { id } = me();
      const db = load();
      expireStale(db);
      return stateFor(db, id);
    },

    async createHouse(name, displayName, timeZone) {
      await tick();
      const user = me();
      const houseName = cleanName(name, HOUSE_NAME_MAX);
      if (!houseName) throw new HouseFailure('invalid_name');
      const shown = cleanName(displayName, DISPLAY_NAME_MAX);
      if (!shown) throw new HouseFailure('invalid_display_name');
      if (!isValidTimeZone(timeZone)) throw new HouseFailure('invalid_time_zone');
      const db = load();
      if (activeHouseOf(db, user.id)) throw new HouseFailure('has_house');
      const house: DbHouse = {
        id: crypto.randomUUID(),
        name: houseName,
        timeZone,
        capacity: HOUSE_CAPACITY,
        status: 'active',
        createdBy: user.id,
        createdAt: iso(),
      };
      db.houses.push(house);
      db.members.push({
        houseId: house.id,
        userId: user.id,
        email: user.email,
        displayName: shown,
        role: 'admin',
        status: 'active',
        joinedAt: iso(),
        leftAt: null,
      });
      event(db, house.id, user.id, 'house_created');
      save(db);
      return stateFor(db, user.id);
    },

    async createInvite(rawEmail): Promise<IssuedInvite> {
      await tick();
      const { token, digest } = await newToken();
      const user = me();
      const db = load();
      const { house } = requireAdmin(db, user.id);
      const email = normalizeEmail(rawEmail);
      if (!isValidEmail(email)) throw new HouseFailure('invalid_email');
      if (email === user.email) throw new HouseFailure('self_invite');
      const members = db.members.filter((m) => m.houseId === house.id && m.status === 'active');
      if (members.some((m) => m.email === email)) throw new HouseFailure('already_member');
      expireStale(db);
      if (db.invites.some((i) => i.houseId === house.id && i.email === email && i.status === 'pending')) {
        throw new HouseFailure('invite_pending');
      }
      if (members.length >= house.capacity) throw new HouseFailure('house_full');
      const since = new Date(now().getTime() - DAY_MS).toISOString();
      if (db.invites.filter((i) => i.houseId === house.id && i.createdAt > since).length >= INVITE_DAILY_LIMIT) {
        throw new HouseFailure('rate_limited');
      }
      const invite: DbInvite = {
        id: crypto.randomUUID(),
        houseId: house.id,
        email,
        invitedBy: user.id,
        tokenDigest: '',
        version: 1,
        status: 'pending',
        expiresAt: new Date(now().getTime() + INVITE_TTL_DAYS * DAY_MS).toISOString(),
        createdAt: iso(),
        rotatedAt: null,
        acceptedBy: null,
      };
      db.invites.push(invite);
      issue(db, invite, digest);
      event(db, house.id, user.id, 'invite_created', invite.id);
      save(db);
      return { invite: sentView(db, invite), token };
    },

    async rotateInvite(inviteId): Promise<IssuedInvite> {
      await tick();
      const { token, digest } = await newToken();
      const user = me();
      const db = load();
      const { house } = requireAdmin(db, user.id);
      expireStale(db);
      const invite = db.invites.find((i) => i.id === inviteId && i.houseId === house.id);
      if (!invite) throw new HouseFailure('invite_not_found');
      if (invite.status === 'accepted') throw new HouseFailure('invite_used');
      if (invite.status === 'declined') throw new HouseFailure('invite_declined');
      if (invite.status === 'revoked') throw new HouseFailure('invite_revoked');
      const last = new Date(invite.rotatedAt ?? invite.createdAt).getTime();
      if (now().getTime() - last < INVITE_ROTATE_MIN_SECONDS * 1000) throw new HouseFailure('rate_limited');
      if (activeCount(db, house.id) >= house.capacity) throw new HouseFailure('house_full');
      invite.version += 1;
      invite.status = 'pending';
      invite.rotatedAt = iso();
      invite.expiresAt = new Date(now().getTime() + INVITE_TTL_DAYS * DAY_MS).toISOString();
      issue(db, invite, digest);
      event(db, house.id, user.id, 'invite_rotated', invite.id);
      save(db);
      return { invite: sentView(db, invite), token };
    },

    async cancelInvite(inviteId) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireAdmin(db, user.id);
      expireStale(db);
      const invite = db.invites.find((i) => i.id === inviteId && i.houseId === house.id);
      if (!invite) throw new HouseFailure('invite_not_found');
      if (invite.status === 'revoked') return;
      if (invite.status === 'accepted') throw new HouseFailure('invite_used');
      invite.status = 'revoked';
      event(db, house.id, user.id, 'invite_revoked', invite.id);
      save(db);
    },

    async listReceivedInvites(): Promise<ReceivedInvite[]> {
      await tick();
      const user = me();
      const db = load();
      expireStale(db);
      return db.invites
        .filter((i) => i.email === user.email && i.status === 'pending')
        .flatMap((i) => {
          const house = db.houses.find((h) => h.id === i.houseId && h.status === 'active');
          return house
            ? [{ id: i.id, houseName: house.name, inviterName: nameOf(db, house.id, i.invitedBy), expiresAt: i.expiresAt }]
            : [];
        });
    },

    async previewInvite(token): Promise<InvitePreview> {
      await tick();
      const digest = await sha256Hex(token);
      const user = me();
      const db = load();
      expireStale(db);
      const invite = db.invites.find((i) => i.tokenDigest === digest);
      if (!invite) throw new HouseFailure('invite_not_found');
      const house = db.houses.find((h) => h.id === invite.houseId);
      if (!house) throw new HouseFailure('invite_not_found');
      return {
        inviteId: invite.id,
        houseName: house.name,
        inviterName: nameOf(db, house.id, invite.invitedBy),
        expiresAt: invite.expiresAt,
        status: house.status === 'closed' && invite.status === 'pending' ? 'revoked' : invite.status,
        forYou: invite.email === user.email,
        emailHint: maskEmail(invite.email),
      };
    },

    async acceptInvite(inviteId, displayName) {
      await tick();
      const user = me();
      const shown = cleanName(displayName, DISPLAY_NAME_MAX);
      if (!shown) throw new HouseFailure('invalid_display_name');
      const db = load();
      expireStale(db);
      const invite = ownInvite(db, inviteId, user.email);
      const house = db.houses.find((h) => h.id === invite.houseId);
      if (!house) throw new HouseFailure('invite_not_found');
      if (invite.status === 'accepted') {
        const current = activeMember(db, user.id);
        if (invite.acceptedBy === user.id && current?.houseId === house.id) return stateFor(db, user.id);
        throw new HouseFailure('invite_used');
      }
      if (invite.status === 'declined') throw new HouseFailure('invite_declined');
      if (invite.status === 'revoked') throw new HouseFailure('invite_revoked');
      if (invite.status === 'expired') throw new HouseFailure('invite_expired');
      if (house.status !== 'active') throw new HouseFailure('house_closed');
      const inviter = activeMember(db, invite.invitedBy);
      if (!inviter || inviter.houseId !== house.id || inviter.role !== 'admin') throw new HouseFailure('invite_revoked');
      if (activeHouseOf(db, user.id)) throw new HouseFailure('has_house');
      if (activeCount(db, house.id) >= house.capacity) throw new HouseFailure('house_full');
      const previous = db.members.find((m) => m.houseId === house.id && m.userId === user.id);
      if (previous) {
        Object.assign(previous, { status: 'active', role: 'member', displayName: shown, joinedAt: iso(), leftAt: null, email: user.email });
      } else {
        db.members.push({
          houseId: house.id,
          userId: user.id,
          email: user.email,
          displayName: shown,
          role: 'member',
          status: 'active',
          joinedAt: iso(),
          leftAt: null,
        });
      }
      invite.status = 'accepted';
      invite.acceptedBy = user.id;
      event(db, house.id, user.id, 'member_joined', invite.id);
      save(db);
      return stateFor(db, user.id);
    },

    async declineInvite(inviteId) {
      await tick();
      const user = me();
      const db = load();
      expireStale(db);
      const invite = ownInvite(db, inviteId, user.email);
      if (invite.status === 'declined') return;
      if (invite.status === 'expired') throw new HouseFailure('invite_expired');
      if (invite.status === 'revoked') throw new HouseFailure('invite_revoked');
      if (invite.status === 'accepted') throw new HouseFailure('invite_used');
      invite.status = 'declined';
      event(db, invite.houseId, user.id, 'invite_declined', invite.id);
      save(db);
    },

    async leaveHouse() {
      await tick();
      const user = me();
      const db = load();
      const found = activeHouseOf(db, user.id);
      if (!found) throw new HouseFailure('no_house');
      const { house, member } = found;
      releaseMember(db, house.id, user.id);
      member.status = 'left';
      member.leftAt = iso();
      event(db, house.id, user.id, 'member_left', null);
      const remaining = db.members
        .filter((m) => m.houseId === house.id && m.status === 'active')
        .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
      if (remaining.length === 0) {
        house.status = 'closed';
        for (const i of db.invites) if (i.houseId === house.id && i.status === 'pending') i.status = 'revoked';
        event(db, house.id, user.id, 'house_closed', null);
      } else if (member.role === 'admin') {
        member.role = 'member';
        const next = remaining[0]!;
        next.role = 'admin';
        event(db, house.id, user.id, 'admin_transferred', null);
      }
      save(db);
    },

    async removeMember(userId) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireAdmin(db, user.id);
      if (userId === user.id) throw new HouseFailure('cannot_remove_self');
      const target = db.members.find((m) => m.houseId === house.id && m.userId === userId && m.status === 'active');
      if (!target) throw new HouseFailure('member_not_found');
      releaseMember(db, house.id, userId);
      target.status = 'removed';
      target.leftAt = iso();
      event(db, house.id, user.id, 'member_removed', userId);
      save(db);
      return stateFor(db, user.id);
    },

    async listTasks() {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      return db.tasks
        .filter((t) => t.houseId === house.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(taskView);
    },

    async getTask(taskId): Promise<HouseTaskDetail> {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      const task = taskIn(db, house.id, taskId);
      return {
        task: taskView(task),
        comments: db.comments
          .filter((c) => c.taskId === task.id)
          .map((c) => ({ id: c.id, authorId: c.authorId, authorName: nameOf(db, house.id, c.authorId), body: c.body, createdAt: c.createdAt })),
        history: db.taskEvents
          .filter((e) => e.taskId === task.id)
          .map((e) => ({ kind: e.kind, actorName: nameOf(db, house.id, e.actorId), at: e.at })),
      };
    },

    async createTask(input) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      const result = newTask(input, ctxFor(db, house.id, user.id));
      db.tasks.push({ ...result.task, houseId: house.id });
      record(db, house.id, user.id, result);
      save(db);
      return result.task;
    },

    async actOnTask(taskId, expectedVersion, action) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      const stored = taskIn(db, house.id, taskId);
      const result = applyTaskAction(taskView(stored), expectedVersion, action, ctxFor(db, house.id, user.id));
      if (result.noop) return result.task;
      db.tasks[db.tasks.indexOf(stored)] = { ...result.task, houseId: house.id };
      record(db, house.id, user.id, result);
      save(db);
      return result.task;
    },

    async addComment(taskId, body) {
      await tick();
      const user = me();
      const text = cleanComment(body);
      const db = load();
      const { house } = requireMember(db, user.id);
      const task = taskIn(db, house.id, taskId);
      db.comments.push({ id: crypto.randomUUID(), taskId: task.id, authorId: user.id, body: text, createdAt: iso() });
      const partner = partnerOf(db, house.id, user.id);
      if (partner) pushNotice(db, house.id, user.id, partner, 'comment', task.id);
      save(db);
    },

    async listInbox(): Promise<InboxItem[]> {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      return db.inbox
        .filter((n) => n.recipientId === user.id && n.houseId === house.id)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 30)
        .map((n) => ({
          id: n.id,
          kind: n.kind,
          taskId: n.taskId,
          routineId: n.routineId ?? null,
          taskTitle:
            (n.taskId ? db.tasks.find((t) => t.id === n.taskId)?.title : db.routines.find((r) => r.id === n.routineId)?.title) ??
            'Tarefa',
          actorName: nameOf(db, house.id, n.actorId),
          count: n.count,
          updatedAt: n.updatedAt,
          read: n.readAt !== null,
        }));
    },

    async markInboxRead() {
      await tick();
      const user = me();
      const db = load();
      const at = iso();
      for (const n of db.inbox) if (n.recipientId === user.id && !n.readAt) n.readAt = at;
      save(db);
    },

    async listRoutines(from, to) {
      await tick();
      const user = me();
      if (!isValidDateString(from) || !isValidDateString(to) || diffDays(to, from) < 0 || diffDays(to, from) > RANGE_MAX_DAYS) {
        throw new HouseFailure('invalid_date');
      }
      const db = load();
      const { house } = requireMember(db, user.id);
      const routines = db.routines.filter((r) => r.houseId === house.id);
      const ids = new Set(routines.map((r) => r.id));
      return {
        today: localDateOf(now(), house.timeZone),
        routines: routines.map(routineView),
        records: db.occurrences.filter((o) => ids.has(o.routineId) && o.date >= from && o.date <= to),
      };
    },

    async createRoutine(input) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      const result = newRoutine(input, routineCtx(db, house, user.id));
      saveRoutine(db, house.id, user.id, result.routine, result.events, result.notices);
      save(db);
      return result.routine;
    },

    async respondRoutine(routineId, expectedVersion, answer) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      const result = applyResponse(routineView(routineIn(db, house.id, routineId)), expectedVersion, answer, routineCtx(db, house, user.id));
      if (result.noop) return result.routine;
      saveRoutine(db, house.id, user.id, result.routine, result.events, result.notices);
      save(db);
      return result.routine;
    },

    async changeRoutine(routineId, expectedVersion, change) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      const result = applyChange(routineView(routineIn(db, house.id, routineId)), expectedVersion, change, routineCtx(db, house, user.id));
      if (result.noop) return result.routine;
      saveRoutine(db, house.id, user.id, result.routine, result.events, result.notices);
      save(db);
      return result.routine;
    },

    async endRoutine(routineId, expectedVersion) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      const result = applyEnd(routineView(routineIn(db, house.id, routineId)), expectedVersion, routineCtx(db, house, user.id));
      if (result.noop) return result.routine;
      saveRoutine(db, house.id, user.id, result.routine, result.events);
      save(db);
      return result.routine;
    },

    async actOnOccurrence(routineId, date, expectedVersion, action) {
      await tick();
      const user = me();
      const db = load();
      const { house } = requireMember(db, user.id);
      const routine = routineView(routineIn(db, house.id, routineId));
      const index = db.occurrences.findIndex((o) => o.routineId === routineId && o.date === date);
      const result = applyOccurrence(routine, db.occurrences[index], date, expectedVersion, action, routineCtx(db, house, user.id));
      if (result.noop) return result.record;
      if (index >= 0) db.occurrences[index] = result.record;
      else db.occurrences.push(result.record);
      if (result.event) db.routineEvents.push({ routineId, actorId: user.id, kind: result.event, date, at: iso() });
      save(db);
      return result.record;
    },
  };
}
