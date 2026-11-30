import { Check, LogOut } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth, useCurrentUser } from '../../app/AuthContext';
import { useFeedback } from '../../app/feedback';
import { routes } from '../../app/routes';
import { usePageTitle } from '../../app/usePageTitle';
import { INVITE_ROUTE, clearPendingInvite, pendingInviteToken } from '../../backend/inviteIntent';
import { Button } from '../../components/ui/Button';
import { Field } from '../../components/ui/Field';
import { PageHeader } from '../../components/ui/PageHeader';
import { HOUSE_ERROR_MESSAGES, HouseFailure, suggestDisplayName } from '../../domain/house/rules';
import type { InviteStatus } from '../../domain/house/types';
import pageStyles from '../../app/pages/page.module.css';
import { formatDay, houseApi, houseErrorMessage } from './houseApi';
import styles from './house.module.css';

type View =
  | { kind: 'loading' }
  | { kind: 'none' }
  | { kind: 'review'; inviteId: string; houseName: string; inviterName: string; expiresAt: string }
  | { kind: 'wrong_account'; emailHint: string }
  | { kind: 'closed'; message: string };

const STATUS_MESSAGES: Record<Exclude<InviteStatus, 'pending'>, string> = {
  accepted: HOUSE_ERROR_MESSAGES.invite_used,
  declined: HOUSE_ERROR_MESSAGES.invite_declined,
  revoked: HOUSE_ERROR_MESSAGES.invite_revoked,
  expired: HOUSE_ERROR_MESSAGES.invite_expired,
};

export function InviteReviewPage() {
  usePageTitle('Convite para Nossa casa');
  const user = useCurrentUser();
  const { auth } = useAuth();
  const navigate = useNavigate();
  const feedback = useFeedback();
  const [params] = useSearchParams();
  const inviteId = params.get('id');
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [displayName, setDisplayName] = useState(() => suggestDisplayName(user.email));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    const show = (next: View) => {
      if (!cancelled) setView(next);
    };
    void (async () => {
      try {
        const api = houseApi();
        if (inviteId) {
          const found = (await api.listReceivedInvites()).find((i) => i.id === inviteId);
          show(found ? { kind: 'review', inviteId: found.id, houseName: found.houseName, inviterName: found.inviterName, expiresAt: found.expiresAt } : { kind: 'closed', message: HOUSE_ERROR_MESSAGES.invite_not_found });
          return;
        }
        const token = pendingInviteToken();
        if (!token) {
          show({ kind: 'none' });
          return;
        }
        const preview = await api.previewInvite(token);
        if (!preview.forYou) show({ kind: 'wrong_account', emailHint: preview.emailHint });
        else if (preview.status !== 'pending') show({ kind: 'closed', message: STATUS_MESSAGES[preview.status] });
        else show({ kind: 'review', inviteId: preview.inviteId, houseName: preview.houseName, inviterName: preview.inviterName, expiresAt: preview.expiresAt });
      } catch (e) {
        show({ kind: 'closed', message: houseErrorMessage(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [inviteId]);

  const finish = (path: string) => {
    clearPendingInvite();
    navigate(path, { replace: true });
  };

  const accept = async (event: FormEvent) => {
    event.preventDefault();
    if (view.kind !== 'review' || busy) return;
    setBusy(true);
    setError(null);
    try {
      await houseApi().acceptInvite(view.inviteId, displayName);
      feedback.success('Vocês agora compartilham as tarefas desta casa.');
      finish(routes.house);
    } catch (e) {
      setError(houseErrorMessage(e));
      if (e instanceof HouseFailure && e.code !== 'invalid_display_name' && e.code !== 'has_house') headingRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const decline = async () => {
    if (view.kind !== 'review' || busy) return;
    setBusy(true);
    try {
      await houseApi().declineInvite(view.inviteId);
      feedback.info('Convite recusado. Nada mudou nas suas tarefas.');
      finish(routes.house);
    } catch (e) {
      setError(houseErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={pageStyles.page}>
      <PageHeader title="Convite para Nossa casa" />
      {view.kind === 'loading' ? (
        <p role="status" className={styles.muted}>
          Abrindo o convite…
        </p>
      ) : null}

      {view.kind === 'none' ? (
        <section className={styles.card}>
          <p>Nenhum convite aberto agora. Os convites para a sua conta aparecem em Nossa casa.</p>
          <Link className={styles.linkButton} to={routes.house}>
            Ir para Nossa casa
          </Link>
        </section>
      ) : null}

      {view.kind === 'closed' ? (
        <section className={styles.card} role="alert">
          <p>{view.message}</p>
          <div className={styles.actions}>
            <Button variant="secondary" onClick={() => finish(routes.house)}>
              Ir para Nossa casa
            </Button>
          </div>
        </section>
      ) : null}

      {view.kind === 'wrong_account' ? (
        <section className={styles.card} aria-labelledby="conta-errada">
          <h2 id="conta-errada" className={styles.heading}>
            Entre com a conta do e-mail convidado para continuar.
          </h2>
          <p>
            Este convite é para <strong>{view.emailHint}</strong>. Você está conectado como <strong>{user.email}</strong>.
            Nada foi alterado nesta conta.
          </p>
          <div className={styles.actions}>
            <Button variant="primary" icon={<LogOut size={18} />} onClick={() => void auth.signOut()}>
              Sair e entrar com outra conta
            </Button>
            <Button variant="ghost" onClick={() => finish(routes.today)}>
              Agora não
            </Button>
          </div>
        </section>
      ) : null}

      {view.kind === 'review' ? (
        <section className={styles.card} aria-labelledby="revisar-convite">
          <h2 id="revisar-convite" className={styles.heading} tabIndex={-1} ref={headingRef}>
            Revise o convite antes de entrar na casa.
          </h2>
          <p>
            <strong>{view.inviterName}</strong> convidou você para <strong>{view.houseName}</strong>. Vale até{' '}
            {formatDay(view.expiresAt)}.
          </p>
          <p className={styles.muted}>
            Ao aceitar, vocês passam a compartilhar o espaço da casa. Suas tarefas, listas, compras e notas particulares
            continuam só suas, e aceitar a casa não significa aceitar nenhuma tarefa.
          </p>
          <form className={styles.form} onSubmit={(e) => void accept(e)} noValidate>
            <Field label="Como você quer aparecer" hint="A outra pessoa verá este nome.">
              <input className="control" value={displayName} maxLength={40} onChange={(e) => setDisplayName(e.target.value)} />
            </Field>
            {error ? (
              <p role="alert" className={styles.alert}>
                {error}
              </p>
            ) : null}
            <div className={styles.actions}>
              <Button type="submit" variant="primary" icon={<Check size={18} />} disabled={busy} aria-busy={busy}>
                Aceitar convite
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => void decline()}>
                Recusar
              </Button>
              <Button variant="ghost" disabled={busy} onClick={() => finish(routes.today)}>
                Decidir depois
              </Button>
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}

/** Depois do login, leva ao convite aberto por link nesta aba. Roda uma vez por sessão do app. */
export function InviteRedirect() {
  const navigate = useNavigate();
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    if (pendingInviteToken() && !window.location.hash.startsWith(`#${INVITE_ROUTE}`)) navigate(INVITE_ROUTE, { replace: true });
  }, [navigate]);
  return null;
}
