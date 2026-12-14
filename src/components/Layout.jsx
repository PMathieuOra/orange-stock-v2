import { useState, useRef, useEffect } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { initials, displayName } from '../lib/helpers';
import { fetchAdminUnread } from '../hooks/useMessages';
import SessionSelectors from './SessionSelectors';
import ChatBubble from './ChatBubble';

const NAV_ITEMS = [
  { to: '/sortie', label: 'Sortie', icon: 'cart' },
  { to: '/entree', label: 'Entrée', icon: 'inbox' },
  { to: '/stock', label: 'Stock', icon: 'box' },
  { to: '/stats', label: 'Stats', icon: 'chart', adminOnly: true },
  { to: '/admin', label: 'Admin', icon: 'gear', manageOnly: true },
];

const unreadBadgeStyle = {
  position: 'absolute',
  top: -6,
  right: -8,
  background: 'var(--red)',
  color: 'white',
  borderRadius: '100px',
  minWidth: 16,
  height: 16,
  padding: '0 4px',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: 9,
  fontWeight: 800,
  lineHeight: 1,
};

function Icon({ name, size = 22 }) {
  const props = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  };
  switch (name) {
    case 'cart':
      return (
        <svg {...props}>
          <circle cx="9" cy="21" r="1" />
          <circle cx="20" cy="21" r="1" />
          <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
        </svg>
      );
    case 'inbox':
      return (
        <svg {...props}>
          <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
          <path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
          <polyline points="12 7 12 14" />
          <polyline points="9 10 12 7 15 10" transform="rotate(180 12 8.5)" />
        </svg>
      );
    case 'box':
      return (
        <svg {...props}>
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
          <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
          <line x1="12" y1="22.08" x2="12" y2="12" />
        </svg>
      );
    case 'chart':
      return (
        <svg {...props}>
          <line x1="12" y1="20" x2="12" y2="10" />
          <line x1="18" y1="20" x2="18" y2="4" />
          <line x1="6" y1="20" x2="6" y2="16" />
        </svg>
      );
    case 'message':
      return (
        <svg {...props}>
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
      );
    case 'gear':
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    default:
      return null;
  }
}

export default function Layout({ children, brandTitle = "Stock", brandSub = "Orange", allowMultiService = false }) {
  const { user, isAdmin, canManage, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef(null);
  const [unreadMsg, setUnreadMsg] = useState(0);

  // Compteur de réclamations non lues (admins seulement), sur les magasins gérés
  useEffect(() => {
    if (!user?.id || !isAdmin) { setUnreadMsg(0); return; }
    let alive = true;
    const refresh = () => fetchAdminUnread(user.magasins || []).then((n) => { if (alive) setUnreadMsg(n); });
    refresh();
    const t = setInterval(refresh, 15000);
    return () => { alive = false; clearInterval(t); };
  }, [user?.id, isAdmin, user?.magasins, location.pathname]);

  useEffect(() => {
    function onClick(e) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) setUserMenuOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const items = NAV_ITEMS.filter((i) => {
    if (i.adminOnly) return isAdmin;       // Stats : admin seulement
    if (i.manageOnly) return canManage;    // Admin : admin ou utilisateur avancé
    return true;
  });

  return (
    <div style={{ minHeight: '100vh', paddingBottom: '100px' }}>
      {/* HEADER */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 50,
          background: 'rgba(255,255,255,0.95)',
          borderBottom: '1px solid var(--line)',
          padding: '14px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          backdropFilter: 'blur(8px)',
          gap: '16px',
        }}
        className="app-header"
      >
        {/* Brand */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: 36,
              height: 36,
              background: 'var(--orange)',
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'center',
              paddingBottom: 8,
              flexShrink: 0,
            }}
          >
            <span style={{ width: 18, height: 3, background: 'white' }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.1 }}>
            <span style={{ fontWeight: 800, fontSize: 15, letterSpacing: '-0.02em' }}>{brandTitle}</span>
            <span style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              {brandSub}
            </span>
          </div>
        </div>

        {/* Desktop nav */}
        <nav className="topbar-nav" style={{ display: 'none', alignItems: 'center', gap: 4, flex: 1, margin: '0 16px' }}>
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className="nav-link"
              style={({ isActive }) => ({
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 16px',
                borderRadius: '100px',
                color: isActive ? 'var(--orange-dark)' : 'var(--ink-3)',
                background: isActive ? 'var(--orange-light)' : 'transparent',
                fontWeight: 700,
                fontSize: 14,
                textDecoration: 'none',
              })}
            >
              <span style={{ position: 'relative', display: 'inline-flex' }}>
                <Icon name={item.icon} size={18} />
                {item.icon === 'gear' && unreadMsg > 0 && (
                  <span style={unreadBadgeStyle}>{unreadMsg > 9 ? '9+' : unreadMsg}</span>
                )}
              </span>
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* Session selectors + user */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="header-selectors" style={{ display: 'none' }}>
            <SessionSelectors allowMultiService={allowMultiService} />
          </div>
          <div ref={userMenuRef} style={{ position: 'relative' }}>
          <button
            onClick={() => setUserMenuOpen((o) => !o)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 10px 6px 6px',
              background: 'var(--orange-light)',
              borderRadius: '100px',
              fontSize: 13,
              fontWeight: 600,
              color: 'var(--orange-dark)',
              cursor: 'pointer',
              border: 'none',
              fontFamily: 'inherit',
            }}
            title="Mon compte"
          >
            <span
              className={user?.avatar_couleur || 'c-orange'}
              style={{
                width: 24,
                height: 24,
                borderRadius: '100px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 11,
                fontWeight: 800,
                color: 'white',
              }}
            >
              {initials(user?.prenom, user?.nom_initiale)}
            </span>
            <span className="user-name-label">{displayName(user)}</span>
            {isAdmin && (
              <span
                style={{
                  background: 'var(--ink)',
                  color: 'white',
                  padding: '1px 7px',
                  borderRadius: '100px',
                  fontSize: 9,
                  fontWeight: 800,
                  textTransform: 'uppercase',
                  letterSpacing: '0.05em',
                }}
              >
                Admin
              </span>
            )}
          </button>

          {userMenuOpen && (
            <div style={{
              position: 'absolute',
              top: 'calc(100% + 6px)',
              right: 0,
              background: 'white',
              border: '1.5px solid var(--line)',
              borderRadius: 'var(--radius)',
              boxShadow: 'var(--shadow-lg, 0 8px 24px rgba(0,0,0,0.12))',
              padding: 6,
              minWidth: 180,
              zIndex: 60,
            }}>
              <button
                onClick={() => { setUserMenuOpen(false); navigate('/profil'); }}
                style={userMenuItem}
              >
                👤 Mon profil
              </button>
              <button
                onClick={() => {
                  setUserMenuOpen(false);
                  if (confirm('Se déconnecter ?')) { logout(); navigate('/login'); }
                }}
                style={{ ...userMenuItem, color: 'var(--red)' }}
              >
                ⏻ Se déconnecter
              </button>
            </div>
          )}
          </div>
        </div>
      </header>

      {/* Mobile session selectors bar */}
      <div
        className="mobile-selectors"
        style={{
          display: 'flex',
          justifyContent: 'center',
          padding: '10px 20px 0',
        }}
      >
        <SessionSelectors allowMultiService={allowMultiService} />
      </div>

      {/* MAIN CONTENT */}
      <main style={{ maxWidth: 1200, margin: '0 auto' }}>{children}</main>

      {/* BOTTOM NAV (mobile) */}
      <nav
        className="nav-bottom"
        style={{
          position: 'fixed',
          bottom: 0,
          left: '50%',
          transform: 'translateX(-50%)',
          width: '100%',
          maxWidth: 480,
          background: 'rgba(255,255,255,0.98)',
          backdropFilter: 'blur(12px)',
          borderTop: '1px solid var(--line)',
          display: 'flex',
          justifyContent: 'space-around',
          padding: '8px 0',
          zIndex: 40,
        }}
      >
        {items.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            style={({ isActive }) => ({
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 3,
              padding: '8px 14px',
              color: isActive ? 'var(--orange)' : 'var(--ink-4)',
              fontSize: 10,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              textDecoration: 'none',
            })}
          >
            <span style={{ position: 'relative', display: 'inline-flex' }}>
              <Icon name={item.icon} size={22} />
              {item.icon === 'gear' && unreadMsg > 0 && (
                <span style={unreadBadgeStyle}>{unreadMsg > 9 ? '9+' : unreadMsg}</span>
              )}
            </span>
            {item.label}
          </NavLink>
        ))}
      </nav>

      {/* Bulle de messagerie (utilisateurs non-admin) */}
      <ChatBubble />

      {/* Responsive CSS */}
      <style>{`
        @media (min-width: 1200px) {
          .app-header { padding: 14px 32px !important; }
          .topbar-nav { display: flex !important; }
          .header-selectors { display: block !important; }
          .mobile-selectors { display: none !important; }
          .nav-bottom { display: none !important; }
        }
        @media (min-width: 1200px) {
          .action-bar-bottom { bottom: 0 !important; z-index: 35 !important; }
        }
        @media (max-width: 1199px) {
          .user-name-label { display: none; }
          .action-bar-bottom {
            bottom: calc(60px + env(safe-area-inset-bottom)) !important;
            z-index: 45 !important;
          }
        }
      `}</style>
    </div>
  );
}

const userMenuItem = {
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  width: '100%',
  padding: '10px 12px',
  background: 'transparent',
  border: 'none',
  borderRadius: 'var(--radius-sm)',
  fontSize: 13,
  fontWeight: 700,
  color: 'var(--ink)',
  cursor: 'pointer',
  fontFamily: 'inherit',
  textAlign: 'left',
};
