import { Copy, Home, LogOut, MailPlus, RefreshCw, RotateCcw, Share2, UserMinus, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useCurrentUser } from '../../app/AuthContext';
import { useConfirm } from '../../app/ConfirmContext';
import { useFeedback } from '../../app/feedback';
import { usePageTitle } from '../../app/usePageTitle';
import { routes } from '../../app/routes';
import { inviteLink } from '../../backend/inviteIntent';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { PageHeader } from '../../components/ui/PageHeader';
import {
  DELIVERY_STATUS_LABELS,
  INVITE_STATUS_LABELS,
  suggestDisplayName,
} from '../../domain/house/rules';
import type { HouseMember, HouseState, IssuedInvite, ReceivedInvite, SentInvite } from '../../domain/house/types';
import pageStyles from '../../app/pages/page.module.css';
import { formatDay, houseApi, houseErrorMessage } from './houseApi';
import { HouseRoutines } from './HouseRoutines';
import { HouseTasks } from './HouseTasks';
import styles from './house.module.css';

const SCOPE_TEXT =
  'Só o espaço da casa é compartilhado. Tarefas, listas, compras e notas particulares de cada pessoa continuam separadas.';

export function HousePage() {
  usePageTitle('Nossa casa');
  const user = useCurrentUser();
  const [state, setState] = useState<HouseState | null>(null);
  const [received, setReceived] = useState<ReceivedInvite[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [issued, setIssued] = useState<IssuedInvite | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const api = houseApi();
      const [next, invites] = await Promise.all([api.getState(), api.listReceivedInvites()]);
      setState(next);
      setReceived(invites);
      setLoadError(null);
    } catch (error) {
      setLoadError(houseErrorMessage(error));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  return (
    <div className={pageStyles.page}>
      <PageHeader
        title="Nossa casa"
        subtitle="Um espaço para combinar as tarefas da casa com outra pessoa, cada uma com a própria conta."
        actions={
          <Button variant="secondary" icon={<RefreshCw size={18} />} onClick={() => void load()} disabled={refreshing} aria-busy={refreshing}>
            Atualizar
          </Button>
        }
      />

      {loadError ? (
        <div role="alert" className={styles.alert}>
          <p>{loadError}</p>
          <Button variant="secondary" onClick={() => void load()}>
            Tentar de novo
          </Button>
        </div>
      ) : null}

      {state === null && !loadError ? (
        <p role="status" className={styles.muted}>
          Carregando Nossa casa…
        </p>
      ) : null}

      {received.length > 0 ? <ReceivedInvites invites={received} /> : null}

      {state && !state.house ? <CreateHouse onCreated={setState} /> : null}

      {state?.house ? (
        <>
          <HouseTasks state={state} me={user.id} />
          <HouseRoutines state={state} me={user.id} />
          <Members state={state} onChanged={setState} />
          {state.myRole === 'admin' ? (
            <InvitesAdmin
              state={state}
              issued={issued}
              onIssued={(result) => {
                setIssued(result);
                void load();
              }}
              onChanged={() => void load()}
            />
          ) : null}
          <LeaveHouse
            state={state}
            onLeft={() => {
              setIssued(null);
              void load();
            }}
          />
        </>
      ) : null}
    </div>
  );
}

function ReceivedInvites({ invites }: { invites: ReceivedInvite[] }) {
  return (
    <section className={styles.card} aria-labelledby="convites-recebidos">
      <h2 id="convites-recebidos" className={styles.heading}>
        Convites recebidos
      </h2>
      <ul className={styles.list}>
        {invites.map((invite) => (
          <li key={invite.id} className={styles.row}>
            <p>
              <strong>{invite.inviterName}</strong> convidou você para <strong>{invite.houseName}</strong>. Vale até{' '}
              {formatDay(invite.expiresAt)}.
            </p>
            <Link className={styles.linkButton} to={`${routes.houseInvite}?id=${encodeURIComponent(invite.id)}`}>
              Revisar convite
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CreateHouse({ onCreated }: { onCreated: (state: HouseState) => void }) {
  const user = useCurrentUser();
  const feedback = useFeedback();
  const [name, setName] = useState('Nossa casa');
  const [displayName, setDisplayName] = useState(() => suggestDisplayName(user.email));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Sao_Paulo';
      const state = await houseApi().createHouse(name, displayName, timeZone);
      feedback.success('Casa criada. Agora você pode convidar a outra pessoa.');
      onCreated(state);
    } catch (e) {
      setError(`${houseErrorMessage(e)} Seu texto foi mantido para tentar novamente.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={styles.card} aria-labelledby="criar-casa">
      <h2 id="criar-casa" className={styles.heading}>
        <Home size={20} aria-hidden="true" /> Criar Nossa casa
      </h2>
      <p className={styles.muted}>{SCOPE_TEXT}</p>
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <Field label="Nome da casa">
          <input className="control" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Como você quer aparecer" hint="A outra pessoa verá este nome. Você pode mudar a sugestão.">
          <input className="control" value={displayName} maxLength={40} onChange={(e) => setDisplayName(e.target.value)} />
        </Field>
        {error ? (
          <p role="alert" className={styles.alert}>
            {error}
          </p>
        ) : null}
        <div>
          <Button type="submit" variant="primary" disabled={saving} aria-busy={saving}>
            Criar casa
          </Button>
        </div>
      </form>
    </section>
  );
}

function Members({ state, onChanged }: { state: HouseState; onChanged: (state: HouseState) => void }) {
  const confirm = useConfirm();
  const feedback = useFeedback();
  const [busy, setBusy] = useState(false);

  const remove = async (member: HouseMember) => {
    const ok = await confirm({
      title: `Remover ${member.displayName} da casa?`,
      description: `${member.displayName} deixa de ver o espaço compartilhado. O que estava com essa pessoa volta para Para dividir e os acordos de rotina dela passam a ser de quem puder. A conta e os dados pessoais dela não mudam. Para voltar, ela precisa de um novo convite.`,
      confirmLabel: 'Remover da casa',
      cancelLabel: 'Manter na casa',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      onChanged(await houseApi().removeMember(member.userId));
      feedback.success(`${member.displayName} não participa mais da casa.`);
    } catch (e) {
      feedback.error(houseErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.card} aria-labelledby="pessoas-da-casa">
      <h2 id="pessoas-da-casa" className={styles.heading}>
        {state.house?.name} · Pessoas
      </h2>
      <ul className={styles.list}>
        {state.members.map((m) => (
          <li key={m.userId} className={styles.row}>
            <div>
              <p>
                <strong>{m.displayName}</strong>
                {m.isYou ? ' (você)' : ''}
              </p>
              <p className={styles.muted}>{m.role === 'admin' ? 'Administra o acesso' : 'Participa'}</p>
            </div>
            {state.myRole === 'admin' && !m.isYou ? (
              <Button variant="ghost" icon={<UserMinus size={18} />} disabled={busy} onClick={() => void remove(m)}>
                Remover da casa
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <p className={styles.muted}>
        {state.members.length} de {state.house?.capacity} pessoas.
      </p>
    </section>
  );
}

function InvitesAdmin({
  state,
  issued,
  onIssued,
  onChanged,
}: {
  state: HouseState;
  issued: IssuedInvite | null;
  onIssued: (issued: IssuedInvite) => void;
  onChanged: () => void;
}) {
  const feedback = useFeedback();
  const confirm = useConfirm();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const full = state.members.length >= (state.house?.capacity ?? 2);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await houseApi().createInvite(email);
      setEmail('');
      onIssued(result);
    } catch (e) {
      setError(`${houseErrorMessage(e)} Seu texto foi mantido para tentar novamente.`);
    } finally {
      setBusy(false);
    }
  };

  const rotate = async (invite: SentInvite) => {
    setBusy(true);
    try {
      onIssued(await houseApi().rotateInvite(invite.id));
      feedback.info('Novo link gerado. O link anterior deixou de valer.');
    } catch (e) {
      feedback.error(houseErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (invite: SentInvite) => {
    const ok = await confirm({
      title: 'Cancelar o convite?',
      description: `O link enviado para ${invite.email} deixa de funcionar.`,
      confirmLabel: 'Cancelar convite',
      cancelLabel: 'Manter convite',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await houseApi().cancelInvite(invite.id);
      feedback.success('Convite cancelado.');
      onChanged();
    } catch (e) {
      feedback.error(houseErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.card} aria-labelledby="pessoas-e-convites">
      <h2 id="pessoas-e-convites" className={styles.heading}>
        Pessoas e convites
      </h2>

      {full ? (
        <p className={styles.muted}>A casa está completa. Para convidar outra pessoa, alguém precisa sair antes.</p>
      ) : (
        <form className={styles.form} onSubmit={(e) => void create(e)} noValidate>
          <Field label="E-mail da pessoa convidada" hint={SCOPE_TEXT} error={error ?? undefined}>
            <input
              className="control"
              type="email"
              inputMode="email"
              autoComplete="off"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
            />
          </Field>
          <div>
            <Button type="submit" variant="primary" icon={<MailPlus size={18} />} disabled={busy} aria-busy={busy}>
              Criar convite
            </Button>
          </div>
        </form>
      )}

      {issued ? <IssuedLink issued={issued} /> : null}

      {state.invites.length > 0 ? (
        <>
          <h3 className={styles.subheading}>Convites enviados</h3>
          <ul className={styles.list}>
            {state.invites.map((invite) => (
              <li key={invite.id} className={styles.row}>
                <div>
                  <p>
                    <strong>{invite.email}</strong> · {INVITE_STATUS_LABELS[invite.status]}
                  </p>
                  {invite.status === 'pending' ? (
                    <p className={styles.muted}>
                      Vale até {formatDay(invite.expiresAt)} · {DELIVERY_STATUS_LABELS[invite.deliveryStatus]}
                    </p>
                  ) : null}
                </div>
                {invite.status === 'pending' || invite.status === 'expired' ? (
                  <div className={styles.actions}>
                    <Button variant="secondary" icon={<RotateCcw size={18} />} disabled={busy} onClick={() => void rotate(invite)}>
                      Gerar novo link
                    </Button>
                    {invite.status === 'pending' ? (
                      <Button variant="ghost" icon={<X size={18} />} disabled={busy} onClick={() => void cancel(invite)}>
                        Cancelar convite
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** O link bruto só existe nesta resposta; depois, "Gerar novo link" cria outro. */
function IssuedLink({ issued }: { issued: IssuedInvite }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [copyError, setCopyError] = useState(false);
  const [copied, setCopied] = useState(false);
  const link = inviteLink(issued.token);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopyError(true);
      inputRef.current?.select();
    }
  };

  return (
    <div className={styles.issued} role="status">
      <p>
        <strong>Convite criado. Você pode copiar o link.</strong>
      </p>
      <p className={styles.muted}>
        {DELIVERY_STATUS_LABELS[issued.invite.deliveryStatus]}
        {issued.invite.deliveryStatus === 'not_configured' ? ': compartilhe o link com a pessoa pelo canal que preferir.' : '.'}{' '}
        O link só funciona para a conta de {issued.invite.email} e aparece só agora; depois, use “Gerar novo link”.
      </p>
      <Field label="Link do convite">
        <input ref={inputRef} className="control" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      </Field>
      <div className={styles.actions}>
        <Button variant="primary" icon={<Copy size={18} />} onClick={() => void copy()}>
          {copied ? 'Link copiado' : 'Copiar convite'}
        </Button>
        {canShare ? (
          <Button
            variant="secondary"
            icon={<Share2 size={18} />}
            onClick={() => void navigator.share({ title: 'Convite para Nossa casa no Clareia', url: link }).catch(() => undefined)}
          >
            Compartilhar
          </Button>
        ) : null}
      </div>
      {copyError ? (
        <p role="alert" className={styles.alert}>
          Não foi possível copiar automaticamente. O endereço está selecionado: copie manualmente.
        </p>
      ) : null}
    </div>
  );
}

function LeaveHouse({ state, onLeft }: { state: HouseState; onLeft: () => void }) {
  const confirm = useConfirm();
  const feedback = useFeedback();
  const [busy, setBusy] = useState(false);
  const others = state.members.filter((m) => !m.isYou);

  const leave = async () => {
    const consequence =
      others.length === 0
        ? 'Você é a última pessoa: a casa será encerrada e os convites pendentes deixam de valer.'
        : state.myRole === 'admin'
          ? `A administração do acesso passa para ${others[0]?.displayName}.`
          : '';
    const ok = await confirm({
      title: 'Sair da casa?',
      description: `Você deixa de ver o espaço compartilhado. Suas tarefas, listas e compras pessoais continuam na sua conta. ${consequence}`,
      confirmLabel: 'Sair da casa',
      cancelLabel: 'Continuar na casa',
      tone: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await houseApi().leaveHouse();
      feedback.success('Você saiu da casa. Sua conta e seus dados pessoais continuam como estavam.');
      onLeft();
    } catch (e) {
      feedback.error(houseErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.card} aria-labelledby="sair-da-casa">
      <h2 id="sair-da-casa" className={styles.heading}>
        Sair do compartilhamento
      </h2>
      <p className={styles.muted}>Sair não apaga a sua conta nem a da outra pessoa.</p>
      <div>
        <Button variant="danger" icon={<LogOut size={18} />} disabled={busy} onClick={() => void leave()}>
          Sair da casa
        </Button>
      </div>
    </section>
  );
}
