import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useSession } from '../contexts/SessionContext';
import { useToast } from '../contexts/ToastContext';
import { getMagasinInfo } from './SessionSelectors';
import { fmtRelative, displayName } from '../lib/helpers';
import { fetchMyThread, sendToMagasinAdmins, markMyThreadRead, fetchUnread, fetchUsersMap } from '../hooks/useMessages';

export default function ChatBubble() {
  const { user, isAdmin } = useAuth();
  const { magasin } = useSession();
  const { toast } = useToast();

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [usersMap, setUsersMap] = useState({});
  const [unread, setUnread] = useState(0);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

  const loadUnread = useCallback(() => {
    if (!user?.id) return;
    fetchUnread(user.id).then((u) => setUnread(u.total));
  }, [user?.id]);

  const loadThread = useCallback(async () => {
    if (!user?.id || !magasin) { setMessages([]); return; }
    const [msgs, map] = await Promise.all([fetchMyThread(user.id, magasin), fetchUsersMap()]);
    setMessages(msgs);
    setUsersMap(map);
  }, [user?.id, magasin]);

  // Compteur non-lus : au montage puis toutes les 15 s
  useEffect(() => {
    loadUnread();
    const t = setInterval(loadUnread, 15000);
    return () => clearInterval(t);
  }, [loadUnread]);

  // Quand le panneau est ouvert : charger le fil, marquer lu, rafraîchir
  useEffect(() => {
    if (!open) return;
    let alive = true;
    (async () => {
      await loadThread();
      if (!alive) return;
      if (magasin) { await markMyThreadRead(user.id, magasin); loadUnread(); }
    })();
    const t = setInterval(() => { loadThread(); }, 12000);
    return () => { alive = false; clearInterval(t); };
  }, [open, loadThread, loadUnread, magasin, user?.id]);

  // Revenir en bas à l'arrivée de messages
  useEffect(() => {
    if (open && endRef.current) endRef.current.scrollIntoView({ block: 'end' });
  }, [open, messages.length]);

  // Fermer le panneau quand on change de magasin (fil différent)
  useEffect(() => { setDraft(''); }, [magasin]);

  if (!user || isAdmin) return null; // la bulle est pour les utilisateurs ; les admins ont l'onglet Admin

  async function handleSend() {
    const txt = draft.trim();
    if (!txt) return;
    if (!magasin) { toast('Sélectionnez un magasin', 'error'); return; }
    setSending(true);
    const res = await sendToMagasinAdmins({ magasinId: magasin, expediteurId: user.id, contenu: txt });
    setSending(false);
    if (!res.ok) return toast('Erreur : ' + res.error, 'error');
    setDraft('');
    loadThread();
  }

  const magasinNom = magasin ? getMagasinInfo(magasin).nom : null;

  return (
    <>
      {/* Panneau */}
      {open && (
        <div className="chat-panel" style={{
          // Mobile : feuille ancrée haut + bas (jamais coupée) ; PC : petite carte flottante (via media query)
          position: 'fixed', top: 46, left: 0, right: 0, bottom: 0, zIndex: 80,
          background: 'white', border: 'none',
          borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomLeftRadius: 0, borderBottomRightRadius: 0,
          boxShadow: '0 -8px 40px rgba(0,0,0,0.22)', display: 'flex', flexDirection: 'column', overflow: 'hidden',
        }}>
          {/* En-tête */}
          <div style={{ background: 'var(--orange)', color: 'white', padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 20 }}>💬</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: 15 }}>Contacter l'admin</div>
              <div style={{ fontSize: 11, opacity: 0.9, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {magasinNom ? `Magasin ${magasinNom}` : 'Aucun magasin sélectionné'}
              </div>
            </div>
            <button onClick={() => setOpen(false)} style={{ width: 30, height: 30, borderRadius: '100px', background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white', cursor: 'pointer', fontSize: 18, fontWeight: 800, lineHeight: 1 }}>×</button>
          </div>

          {/* Fil */}
          <div style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--bg)' }}>
            {!magasin ? (
              <div style={{ textAlign: 'center', color: 'var(--ink-4)', fontSize: 13, fontWeight: 600, margin: 'auto 0' }}>Choisissez un magasin pour écrire à ses administrateurs.</div>
            ) : messages.length === 0 ? (
              <div style={{ textAlign: 'center', color: 'var(--ink-4)', fontSize: 13, fontWeight: 600, margin: 'auto 0' }}>
                Une question, un souci ?<br />Écrivez aux admins de {magasinNom} ci-dessous.
              </div>
            ) : (
              messages.map((m) => {
                const mine = m.expediteur_id === user.id;
                const author = usersMap[m.expediteur_id];
                return (
                  <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start' }}>
                    {!mine && <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, margin: '0 4px 2px' }}>{author ? displayName(author) : 'Admin'}</div>}
                    <div style={{ maxWidth: '82%', background: mine ? 'var(--orange)' : 'white', color: mine ? 'white' : 'var(--ink)', border: mine ? 'none' : '1.5px solid var(--line)', borderRadius: 14, borderBottomRightRadius: mine ? 4 : 14, borderBottomLeftRadius: mine ? 14 : 4, padding: '8px 12px' }}>
                      <div style={{ fontSize: 14, fontWeight: 500, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.contenu}</div>
                      <div style={{ fontSize: 10, fontWeight: 600, marginTop: 3, opacity: 0.7, textAlign: 'right' }}>{fmtRelative(m.date_envoi)}</div>
                    </div>
                  </div>
                );
              })
            )}
            <div ref={endRef} />
          </div>

          {/* Saisie */}
          {magasin && (
            <div style={{ borderTop: '1px solid var(--line)', padding: 10, paddingBottom: 'max(10px, env(safe-area-inset-bottom))', display: 'flex', gap: 8, alignItems: 'flex-end', background: 'white' }}>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
                placeholder="Votre message…"
                rows={1}
                style={{ flex: 1, resize: 'none', maxHeight: 100, padding: '9px 12px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', fontFamily: 'inherit', fontSize: 14, outline: 'none' }}
              />
              <button onClick={handleSend} disabled={sending || !draft.trim()} style={{ flexShrink: 0, background: draft.trim() ? 'var(--orange)' : 'var(--line)', color: 'white', border: 'none', borderRadius: '100px', width: 40, height: 40, cursor: draft.trim() ? 'pointer' : 'default', fontSize: 16, fontWeight: 800 }}>↑</button>
            </div>
          )}
        </div>
      )}

      {/* Bouton flottant */}
      <button
        onClick={() => setOpen((o) => !o)}
        title="Contacter l'administrateur"
        className={open ? 'chat-fab is-open' : 'chat-fab'}
        style={{
          position: 'fixed', right: 18, bottom: 140, zIndex: 81,
          width: 56, height: 56, borderRadius: '100px',
          background: 'var(--orange)', color: 'white', border: 'none',
          boxShadow: '0 6px 20px rgba(255,121,0,0.45)', cursor: 'pointer',
          fontSize: 24, display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}
      >
        {open ? '×' : '💬'}
        {!open && unread > 0 && (
          <span style={{ position: 'absolute', top: -2, right: -2, background: 'var(--red)', color: 'white', borderRadius: '100px', minWidth: 20, height: 20, padding: '0 5px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800, border: '2px solid white' }}>
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      <style>{`
        /* Mobile : quand la feuille est ouverte, on masque le bouton flottant (la feuille a sa propre croix) */
        .chat-fab.is-open { display: none; }
        @media (min-width: 1200px) {
          .chat-fab { bottom: 90px !important; }
          .chat-fab.is-open { display: flex !important; }
          .chat-panel {
            top: auto !important; left: auto !important;
            right: 18px !important; bottom: 156px !important;
            width: 360px !important; height: min(520px, 70vh) !important;
            border: 1.5px solid var(--line) !important;
            border-radius: var(--radius-lg) !important;
            box-shadow: 0 12px 40px rgba(0,0,0,0.18) !important;
          }
        }
      `}</style>
    </>
  );
}
