import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import { useAuth } from '../contexts/AuthContext';
import { Denied } from '../components/ui';
import { fetchAdminUnread } from '../hooks/useMessages';

const CARDS = [
  { to: '/admin/commandes', icon: '📋', title: 'Commandes', sub: 'Suivi et réception', color: 'var(--blue)' },
  { to: '/admin/articles', icon: '📦', title: 'Articles', sub: 'Catalogue et tourets', color: 'var(--orange)' },
  { to: '/admin/inventaire', icon: '📋', title: 'Inventaire', sub: 'Contrôles et régul', color: '#D97706' },
  { to: '/admin/messagerie', icon: '💬', title: 'Messagerie', sub: 'Réclamations des utilisateurs', color: 'var(--purple)', adminOnly: true },
  { to: '/admin/utilisateurs', icon: '👥', title: 'Utilisateurs', sub: 'Comptes, droits et équipes', color: 'var(--purple)', adminOnly: true },
  { to: '/admin/magasins', icon: '🏪', title: 'Magasins', sub: 'Sites de stockage', color: 'var(--green)', adminOnly: true },
];

export default function Admin() {
  const { user, isAdmin, canManage } = useAuth();
  const navigate = useNavigate();
  const [msgUnread, setMsgUnread] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;
    fetchAdminUnread(user?.magasins || []).then(setMsgUnread);
  }, [isAdmin, user?.magasins]);

  if (!canManage) {
    return (
      <Layout brandTitle="Admin" brandSub="Administration">
        <Denied />
      </Layout>
    );
  }

  // L'utilisateur avancé ne voit que Commandes / Articles / Inventaire
  const cards = CARDS.filter((c) => isAdmin || !c.adminOnly);

  return (
    <Layout brandTitle="Admin" brandSub="Administration">
      <div style={{ padding: '16px 20px' }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.03em', marginBottom: 4 }}>Administration</h1>
        <p style={{ color: 'var(--ink-3)', fontSize: 14, marginBottom: 20 }}>Gérez votre application.</p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 14 }}>
          {cards.map((c) => (
            <button
              key={c.to}
              onClick={() => navigate(c.to)}
              style={{
                background: 'white',
                border: '1.5px solid var(--line)',
                borderRadius: 'var(--radius-lg)',
                padding: 20,
                cursor: 'pointer',
                textAlign: 'left',
                fontFamily: 'inherit',
                display: 'flex',
                flexDirection: 'column',
                gap: 12,
                transition: 'all 0.15s',
              }}
              onMouseEnter={(e) => (e.currentTarget.style.borderColor = c.color)}
              onMouseLeave={(e) => (e.currentTarget.style.borderColor = 'var(--line)')}
            >
              <div style={{ position: 'relative', width: 48, height: 48 }}>
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 'var(--radius)',
                    background: c.color + '18',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 24,
                  }}
                >
                  {c.icon}
                </div>
                {c.to === '/admin/messagerie' && msgUnread > 0 && (
                  <span style={{ position: 'absolute', top: -6, right: -6, background: 'var(--red)', color: 'white', borderRadius: '100px', minWidth: 20, height: 20, padding: '0 6px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800, border: '2px solid white' }}>{msgUnread > 9 ? '9+' : msgUnread}</span>
                )}
              </div>
              <div>
                <div style={{ fontSize: 17, fontWeight: 800, letterSpacing: '-0.02em' }}>{c.title}</div>
                <div style={{ fontSize: 13, color: 'var(--ink-4)', fontWeight: 600 }}>{c.sub}</div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </Layout>
  );
}
