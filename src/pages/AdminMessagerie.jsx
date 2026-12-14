import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { getMagasinInfo } from '../components/SessionSelectors';
import { Denied, PageLoader, Empty } from '../components/ui';
import { initials, displayName, fmtRelative } from '../lib/helpers';
import {
  fetchAdminMessages,
  fetchUsersMap,
  replyToUser,
  markClientThreadRead,
} from '../hooks/useMessages';

function Avatar({ u, size = 38 }) {
  return (
    <span className={u?.avatar_couleur || 'c-orange'} style={{ width: size, height: size, borderRadius: '100px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: size * 0.4, fontWeight: 800, color: 'white', flexShrink: 0 }}>
      {initials(u?.prenom, u?.nom_initiale)}
    </span>
  );
}

export default function AdminMessagerie() {
  const { user, isAdmin } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [messages, setMessages] = useState([]);
  const [usersMap, setUsersMap] = useState({});
  const [sel, setSel] = useState(null); // { magasinId, clientId }
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

  const magasins = user?.magasins || [];

  const isAdminId = useCallback((id) => usersMap[id]?.role === 'admin', [usersMap]);
  const clientOf = useCallback((m) => {
    if (!m.destinataire_id) return m.expediteur_id;
    if (usersMap[m.expediteur_id]?.role !== 'admin') return m.expediteur_id;
    if (usersMap[m.destinataire_id]?.role !== 'admin') return m.destinataire_id;
    return m.destinataire_id;
  }, [usersMap]);

  const load = useCallback(async (silent = false) => {
    if (!isAdmin || magasins.length === 0) { setLoading(false); return; }
    if (!silent) setLoading(true);
    const [msgs, map] = await Promise.all([fetchAdminMessages(magasins), fetchUsersMap()]);
    setUsersMap(map);
    setMessages(msgs);
    setLoading(false);
  }, [isAdmin, magasins.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = setInterval(() => load(true), 15000);
    return () => clearInterval(t);
  }, [load]);

  // Regrouper par (magasin, utilisateur réclamant)
  const threadsMap = {};
  messages.forEach((m) => {
    const clientId = clientOf(m);
    if (!clientId) return;
    const key = `${m.magasin_id}:${clientId}`;
    if (!threadsMap[key]) threadsMap[key] = { key, magasinId: m.magasin_id, clientId, messages: [], unread: 0 };
    threadsMap[key].messages.push(m);
    // non-lu = message de l'utilisateur aux admins (destinataire null) pas encore lu
    if (!m.destinataire_id && !m.lu) threadsMap[key].unread += 1;
  });
  const threads = Object.values(threadsMap).sort((a, b) => {
    const la = a.messages[a.messages.length - 1]?.date_envoi || '';
    const lb = b.messages[b.messages.length - 1]?.date_envoi || '';
    return lb.localeCompare(la);
  });

  const openThread = useCallback(async (magasinId, clientId) => {
    setSel({ magasinId, clientId });
    setDraft('');
    await markClientThreadRead(magasinId, clientId);
    load(true);
  }, [load]);

  const current = sel ? threadsMap[`${sel.magasinId}:${sel.clientId}`] : null;
  const openMessages = current ? [...current.messages].sort((a, b) => (a.date_envoi || '').localeCompare(b.date_envoi || '')) : [];

  useEffect(() => {
    if (sel && endRef.current) endRef.current.scrollIntoView({ block: 'end' });
  }, [sel, openMessages.length]);

  async function handleSend() {
    const txt = draft.trim();
    if (!txt || !sel) return;
    setSending(true);
    const res = await replyToUser({ magasinId: sel.magasinId, adminId: user.id, clientId: sel.clientId, contenu: txt });
    setSending(false);
    if (!res.ok) return toast('Erreur : ' + res.error, 'error');
    setDraft('');
    load(true);
  }

  if (!isAdmin) {
    return <Layout brandTitle="Messagerie" brandSub="Administration"><Denied /></Layout>;
  }

  // ===== Vue fil =====
  if (sel && current) {
    const client = usersMap[sel.clientId] || {};
    return (
      <Layout brandTitle="Messagerie" brandSub="Administration">
        <div style={{ padding: '16px 20px', paddingBottom: 120, maxWidth: 760, margin: '0 auto' }}>
          <button onClick={() => setSel(null)} style={backBtn}>← Réclamations</button>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '12px 0 16px' }}>
            <Avatar u={client} />
            <div>
              <div style={{ fontWeight: 800, fontSize: 18 }}>{displayName(client)}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600 }}>🏪 {getMagasinInfo(sel.magasinId).nom}</div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
            {openMessages.map((m) => {
              const mine = usersMap[m.expediteur_id]?.role === 'admin';
              const author = usersMap[m.expediteur_id];
              return (
                <div key={m.id} style={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start' }}>
                  {mine && author && author.id !== user.id && <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, margin: '0 4px 2px' }}>{displayName(author)}</div>}
                  <div style={{ maxWidth: '80%', background: mine ? 'var(--orange)' : 'white', color: mine ? 'white' : 'var(--ink)', border: mine ? 'none' : '1.5px solid var(--line)', borderRadius: 14, borderBottomRightRadius: mine ? 4 : 14, borderBottomLeftRadius: mine ? 14 : 4, padding: '9px 13px' }}>
                    <div style={{ fontSize: 14, fontWeight: 500, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{m.contenu}</div>
                    <div style={{ fontSize: 10, fontWeight: 600, marginTop: 4, opacity: 0.7, textAlign: 'right' }}>{fmtRelative(m.date_envoi)}</div>
                  </div>
                </div>
              );
            })}
            <div ref={endRef} />
          </div>

          <div style={{ position: 'fixed', bottom: 0, left: '50%', transform: 'translateX(-50%)', width: '100%', maxWidth: 760, background: 'white', borderTop: '1px solid var(--line)', padding: '12px 16px', display: 'flex', gap: 8, alignItems: 'flex-end', zIndex: 30 }} className="action-bar-bottom">
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
              placeholder="Répondre…"
              rows={1}
              style={{ flex: 1, resize: 'none', maxHeight: 120, padding: '10px 12px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', fontFamily: 'inherit', fontSize: 14, outline: 'none' }}
            />
            <button onClick={handleSend} disabled={sending || !draft.trim()} style={{ flexShrink: 0, background: draft.trim() ? 'var(--orange)' : 'var(--line)', color: 'white', border: 'none', borderRadius: '100px', padding: '10px 18px', cursor: draft.trim() ? 'pointer' : 'default', fontSize: 14, fontWeight: 700, fontFamily: 'inherit' }}>{sending ? '…' : 'Envoyer'}</button>
          </div>
        </div>
      </Layout>
    );
  }

  // ===== Vue liste =====
  return (
    <Layout brandTitle="Messagerie" brandSub="Administration">
      <div style={{ padding: '16px 20px', maxWidth: 760, margin: '0 auto' }}>
        <button onClick={() => navigate('/admin')} style={backBtn}>← Administration</button>
        <h1 style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', margin: '12px 0 4px' }}>Réclamations</h1>
        <p style={{ color: 'var(--ink-3)', fontSize: 13, marginBottom: 16 }}>Messages des utilisateurs de vos magasins.</p>

        {loading ? <PageLoader /> : threads.length === 0 ? (
          <Empty icon="💬" text="Aucune réclamation" sub="Les messages envoyés par les utilisateurs apparaîtront ici." />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {threads.map((t) => {
              const client = usersMap[t.clientId] || {};
              const last = t.messages[t.messages.length - 1];
              const lastMine = usersMap[last?.expediteur_id]?.role === 'admin';
              return (
                <button key={t.key} onClick={() => openThread(t.magasinId, t.clientId)} style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'white', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', padding: '12px 14px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', width: '100%' }}>
                  <Avatar u={client} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 700, fontSize: 14, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName(client)}</span>
                      <span style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>{fmtRelative(last?.date_envoi)}</span>
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--orange)', fontWeight: 700, marginBottom: 1 }}>🏪 {getMagasinInfo(t.magasinId).nom}</div>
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
      </div>
    </Layout>
  );
}

const backBtn = { background: 'none', border: 'none', color: 'var(--ink-3)', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', padding: 0 };
