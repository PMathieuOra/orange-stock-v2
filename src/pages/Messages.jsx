import { useState, useEffect, useCallback, useRef } from 'react';
import Layout from '../components/Layout';
import { useAuth } from '../contexts/AuthContext';
import { useSession } from '../contexts/SessionContext';
import { useToast } from '../contexts/ToastContext';
import { getMagasinInfo } from '../components/SessionSelectors';
import { Button, Empty, PageLoader } from '../components/ui';
import { initials, displayName, fmtRelative } from '../lib/helpers';
import {
  fetchMessagesForMagasin,
  fetchUsersMap,
  fetchMagasinMembers,
  sendMessage,
  markThreadRead,
  fetchUnread,
} from '../hooks/useMessages';

function Avatar({ u, size = 36 }) {
  return (
    <span
      className={u?.avatar_couleur || 'c-orange'}
      style={{ width: size, height: size, borderRadius: '100px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: size * 0.4, fontWeight: 800, color: 'white', flexShrink: 0 }}
    >
      {initials(u?.prenom, u?.nom_initiale)}
    </span>
  );
}

export default function Messages() {
  const { user, isAdmin } = useAuth();
  const { magasin } = useSession();
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [messages, setMessages] = useState([]);
  const [usersMap, setUsersMap] = useState({});
  const [members, setMembers] = useState([]);
  const [otherUnread, setOtherUnread] = useState(0); // non-lus dans d'autres magasins

  const [view, setView] = useState('list'); // 'list' | 'thread' | 'new'
  const [selectedOther, setSelectedOther] = useState(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  const endRef = useRef(null);

  const load = useCallback(async (silent = false) => {
    if (!user?.id || !magasin) { setLoading(false); return; }
    if (!silent) setLoading(true);
    const [msgs, map, mem, unread] = await Promise.all([
      fetchMessagesForMagasin(user.id, magasin),
      fetchUsersMap(),
      fetchMagasinMembers(magasin),
      fetchUnread(user.id),
    ]);
    setMessages(msgs);
    setUsersMap(map);
    setMembers(mem);
    const other = Object.entries(unread.byMagasin).reduce((s, [mid, n]) => s + (mid === magasin ? 0 : n), 0);
    setOtherUnread(other);
    setLoading(false);
  }, [user?.id, magasin]);

  useEffect(() => { load(); }, [load]);

  // Rafraîchissement discret (nouvelles réponses) toutes les 15 s
  useEffect(() => {
    const t = setInterval(() => load(true), 15000);
    return () => clearInterval(t);
  }, [load]);

  // Revenir à la liste quand on change de magasin
  useEffect(() => { setView('list'); setSelectedOther(null); }, [magasin]);

  // Regrouper les messages par interlocuteur
  const threadsMap = {};
  messages.forEach((m) => {
    const otherId = m.expediteur_id === user.id ? m.destinataire_id : m.expediteur_id;
    if (!threadsMap[otherId]) threadsMap[otherId] = { otherId, messages: [], unread: 0 };
    threadsMap[otherId].messages.push(m);
    if (m.destinataire_id === user.id && !m.lu) threadsMap[otherId].unread += 1;
  });
  const threads = Object.values(threadsMap).sort((a, b) => {
    const la = a.messages[a.messages.length - 1]?.date_envoi || '';
    const lb = b.messages[b.messages.length - 1]?.date_envoi || '';
    return lb.localeCompare(la);
  });

  // Destinataires possibles pour un nouveau message
  const eligible = members
    .filter((m) => m.id !== user.id)
    .filter((m) => (isAdmin ? true : m.role === 'admin'));

  async function openThread(otherId) {
    setSelectedOther(otherId);
    setView('thread');
    setDraft('');
    // Marquer lus puis recharger
    await markThreadRead(user.id, otherId, magasin);
    load(true);
  }

  async function handleSend() {
    const txt = draft.trim();
    if (!txt || !selectedOther) return;
    setSending(true);
    const res = await sendMessage({ magasinId: magasin, expediteurId: user.id, destinataireId: selectedOther, contenu: txt });
    setSending(false);
    if (!res.ok) return toast('Erreur : ' + res.error, 'error');
    setDraft('');
    load(true);
  }

  // Fil ouvert
  const openMessages = selectedOther
    ? messages.filter((m) => m.expediteur_id === selectedOther || m.destinataire_id === selectedOther)
        .sort((a, b) => (a.date_envoi || '').localeCompare(b.date_envoi || ''))
    : [];

  // Défilement en bas quand le fil change / de nouveaux messages arrivent
  useEffect(() => {
    if (view === 'thread' && endRef.current) endRef.current.scrollIntoView({ block: 'end' });
  }, [view, selectedOther, openMessages.length]);

  if (!magasin) {
    return (
      <Layout brandTitle="Messages" brandSub="Messagerie">
        <div style={{ padding: '16px 20px' }}><Empty icon="🏬" text="Aucun magasin sélectionné" sub="Choisissez un magasin pour voir vos messages." /></div>
      </Layout>
    );
  }

  return (
    <Layout brandTitle="Messages" brandSub="Messagerie">
      <div style={{ padding: '16px 20px', paddingBottom: 120, maxWidth: 760, margin: '0 auto' }}>
        {/* ===== LISTE DES CONVERSATIONS ===== */}
        {view === 'list' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <h1 style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', flex: 1 }}>Messages</h1>
              <Button onClick={() => { setView('new'); setSelectedOther(null); }} style={{ padding: '8px 14px', fontSize: 13 }}>✎ Nouveau</Button>
            </div>
            <p style={{ color: 'var(--ink-3)', fontSize: 13, marginBottom: 14 }}>{getMagasinInfo(magasin).nom}</p>

            {otherUnread > 0 && (
              <div style={{ background: 'var(--amber-light, #FEF3C7)', border: '1.5px solid var(--amber)', borderRadius: 'var(--radius)', padding: '10px 14px', marginBottom: 14, fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                📬 Vous avez {otherUnread} message{otherUnread > 1 ? 's' : ''} non lu{otherUnread > 1 ? 's' : ''} dans un autre magasin. Changez de magasin pour les voir.
              </div>
            )}

            {loading ? <PageLoader /> : threads.length === 0 ? (
              <Empty icon="💬" text="Aucune conversation" sub={isAdmin ? "Les messages des utilisateurs apparaîtront ici." : "Écrivez à un administrateur de votre magasin."} />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {threads.map((t) => {
                  const other = usersMap[t.otherId] || {};
                  const last = t.messages[t.messages.length - 1];
                  const lastMine = last?.expediteur_id === user.id;
                  return (
                    <button key={t.otherId} onClick={() => openThread(t.otherId)} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'white', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', width: '100%' }}>
                      <Avatar u={other} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontWeight: 700, fontSize: 14, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName(other)}{other.role === 'admin' ? ' · Admin' : ''}</span>
                          <span style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>{fmtRelative(last?.date_envoi)}</span>
                        </div>
                        <div style={{ fontSize: 13, color: t.unread > 0 ? 'var(--ink)' : 'var(--ink-4)', fontWeight: t.unread > 0 ? 700 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {lastMine ? 'Vous : ' : ''}{last?.contenu}
                        </div>
                      </div>
                      {t.unread > 0 && (
                        <span style={{ background: 'var(--red)', color: 'white', borderRadius: '100px', minWidth: 20, height: 20, padding: '0 6px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800 }}>{t.unread}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ===== NOUVEAU MESSAGE : choix du destinataire ===== */}
        {view === 'new' && (
          <>
            <button onClick={() => setView('list')} style={backBtn}>← Messages</button>
            <h1 style={{ fontSize: 24, fontWeight: 800, letterSpacing: '-0.02em', margin: '12px 0 4px' }}>Nouveau message</h1>
            <p style={{ color: 'var(--ink-3)', fontSize: 13, marginBottom: 16 }}>
              {isAdmin ? 'Choisissez un destinataire dans ' : 'Choisissez un administrateur de '}{getMagasinInfo(magasin).nom}
            </p>
            {eligible.length === 0 ? (
              <Empty icon="👤" text={isAdmin ? "Aucun autre membre" : "Aucun administrateur"} sub="Personne n'est rattaché à ce magasin pour recevoir un message." />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {eligible.map((m) => (
                  <button key={m.id} onClick={() => openThread(m.id)} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'white', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', width: '100%' }}>
                    <Avatar u={m} />
                    <span style={{ fontWeight: 700, fontSize: 14, flex: 1 }}>{displayName(m)}</span>
                    {m.role === 'admin' && <span style={{ background: 'var(--ink)', color: 'white', padding: '2px 8px', borderRadius: '100px', fontSize: 10, fontWeight: 800 }}>ADMIN</span>}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* ===== FIL DE DISCUSSION ===== */}
        {view === 'thread' && selectedOther && (
          <>
            <button onClick={() => { setView('list'); setSelectedOther(null); }} style={backBtn}>← Messages</button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '12px 0 16px' }}>
              <Avatar u={usersMap[selectedOther]} />
              <div>
                <div style={{ fontWeight: 800, fontSize: 18 }}>{displayName(usersMap[selectedOther] || {})}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600 }}>{usersMap[selectedOther]?.role === 'admin' ? 'Administrateur' : 'Utilisateur'} · {getMagasinInfo(magasin).nom}</div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
              {openMessages.length === 0 && (
                <div style={{ textAlign: 'center', color: 'var(--ink-4)', fontSize: 13, padding: '24px 0' }}>Aucun message. Écrivez le premier ci-dessous.</div>
              )}
              {openMessages.map((m) => {
                const mine = m.expediteur_id === user.id;
                return (
                  <div key={m.id} style={{ display: 'flex', justifyContent: mine ? 'flex-end' : 'flex-start' }}>
                    <div style={{ maxWidth: '78%', background: mine ? 'var(--orange)' : 'white', color: mine ? 'white' : 'var(--ink)', border: mine ? 'none' : '1.5px solid var(--line)', borderRadius: 14, borderBottomRightRadius: mine ? 4 : 14, borderBottomLeftRadius: mine ? 14 : 4, padding: '9px 13px' }}>
                      <div style={{ fontSize: 14, fontWeight: 500, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.contenu}</div>
                      <div style={{ fontSize: 10, fontWeight: 600, marginTop: 4, opacity: 0.7, textAlign: 'right' }}>{fmtRelative(m.date_envoi)}</div>
                    </div>
                  </div>
                );
              })}
              <div ref={endRef} />
            </div>

            {/* Zone de saisie */}
            <div style={{ position: 'fixed', bottom: 0, left: '50%', transform: 'translateX(-50%)', width: '100%', maxWidth: 760, background: 'white', borderTop: '1px solid var(--line)', padding: '12px 16px', display: 'flex', gap: 8, alignItems: 'flex-end', zIndex: 30 }}>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
                placeholder="Votre message…"
                rows={1}
                style={{ flex: 1, resize: 'none', maxHeight: 120, padding: '10px 12px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', fontFamily: 'inherit', fontSize: 14, outline: 'none' }}
              />
              <Button onClick={handleSend} disabled={sending || !draft.trim()} style={{ padding: '10px 16px', fontSize: 14 }}>{sending ? '…' : 'Envoyer'}</Button>
            </div>
          </>
        )}
      </div>
    </Layout>
  );
}

const backBtn = { background: 'none', border: 'none', color: 'var(--ink-3)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', padding: 0 };
