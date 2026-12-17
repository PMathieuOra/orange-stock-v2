import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import Layout from '../components/Layout';
import { useStock } from '../hooks/useStock';
import { useToast } from '../contexts/ToastContext';
import { useAuth } from '../contexts/AuthContext';
import { useSession } from '../contexts/SessionContext';
import { PageLoader, Empty, Badge, Button, TruncatedName, PhotoPreview } from '../components/ui';
import { validateSortie, fetchTouretsForRef } from '../hooks/useSortie';
import { touretStatus } from '../lib/helpers';
import { getServiceInfo } from '../lib/supabase';
import { fetchPaniersTypes } from '../hooks/usePaniersTypes';

export default function Sortie() {
  const { items, loading, error, refetch } = useStock();
  const { toast } = useToast();
  const { user } = useAuth();
  const { services, magasin, isMultiService } = useSession();
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [note, setNote] = useState('');
  const [validating, setValidating] = useState(false);
  const [catFilter, setCatFilter] = useState('all'); // 'all' | 'conso' | 'fibre' | 'cuivre'
  const [paniersTypes, setPaniersTypes] = useState([]);

  // Charger les paniers types des services cochés dans ce magasin
  const servicesKey = (services || []).join(',');
  const loadPaniers = useCallback(async () => {
    if (!magasin || !servicesKey) { setPaniersTypes([]); return; }
    const svcList = servicesKey.split(',');
    const results = await Promise.all(svcList.map((s) => fetchPaniersTypes(s, magasin)));
    const all = [];
    results.forEach((r) => { if (r.ok) all.push(...(r.data || [])); });
    setPaniersTypes(all);
  }, [servicesKey, magasin]);
  useEffect(() => { loadPaniers(); }, [loadPaniers]);

  // Sélecteur de touret (quand on clique sur un câble)
  const [touretPicker, setTouretPicker] = useState(null); // {item, tourets, loading, preselectRef}

  // Scanner code-barres / QR
  const [scanOpen, setScanOpen] = useState(false);

  // Normaliser la catégorie pour comparaisons robustes
  const norm = (s) => String(s || '').toLowerCase().trim();

  // Helper : vrai si l'item correspond au filtre catégorie
  function matchCategory(it, filter) {
    if (filter === 'all') return true;
    if (filter === 'conso') return it.type === 'conso';
    if (filter === 'fibre') return it.type === 'cable' && norm(it.categorie) === 'fibre';
    if (filter === 'cuivre') return it.type === 'cable' && norm(it.categorie) === 'cuivre';
    return true;
  }

  const filtered = useMemo(() => items.filter((it) => {
    if (!it.actif) return false;
    if (!matchCategory(it, catFilter)) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase().trim();
    const refStr = String(it.ref || '');
    const nomStr = String(it.nom || '');
    if ((refStr + ' ' + nomStr).toLowerCase().includes(q)) return true;
    // Pour les câbles : chercher aussi dans les noms de tourets
    if (it.type === 'cable' && Array.isArray(it.tourets)) {
      return it.tourets.some((t) => String(t.ref_touret || '').toLowerCase().includes(q));
    }
    return false;
  }), [items, catFilter, search]);

  // Compteurs : uniquement les articles actifs avec stock
  const counts = useMemo(() => {
    const visibles = items.filter((it) => it.actif);
    return {
      all: visibles.length,
      conso: visibles.filter((it) => it.type === 'conso').length,
      fibre: visibles.filter((it) => it.type === 'cable' && norm(it.categorie) === 'fibre').length,
      cuivre: visibles.filter((it) => it.type === 'cable' && norm(it.categorie) === 'cuivre').length,
    };
  }, [items]);

  async function handleAddClick(item) {
    if (item.qty <= 0) {
      toast('Article en rupture de stock', 'error');
      return;
    }
    if (item.type === 'conso') {
      addConsoToCart(item);
    } else {
      await openCablePicker(item);
    }
  }

  // Ouvre le sélecteur de touret pour un câble, avec présélection éventuelle (scan d'un n° de touret)
  async function openCablePicker(item, preselectRef = null) {
    setTouretPicker({ item, tourets: [], loading: true, preselectRef });
    const res = await fetchTouretsForRef(item.id, item.service_id, magasin);
    if (!res.ok) {
      toast(res.error, 'error');
      setTouretPicker(null);
      return;
    }
    if (res.tourets.length === 0) {
      toast('Aucun touret disponible avec du stock', 'error');
      setTouretPicker(null);
      return;
    }
    setTouretPicker({ item, tourets: res.tourets, loading: false, preselectRef });
  }

  // Traitement d'un code scanné (code-barres consommable, EAN câble, ou n° de touret)
  function handleScanResult(raw) {
    setScanOpen(false);
    const code = String(raw || '').trim();
    if (!code) return;
    const lc = code.toLowerCase();
    const actifs = items.filter((it) => it.actif);

    // 1) Le code correspond-il exactement à un n° de touret ? → ouvrir le picker sur ce touret
    for (const it of actifs) {
      if (it.type === 'cable' && Array.isArray(it.tourets)) {
        const t = it.tourets.find((tt) => String(tt.ref_touret || '').toLowerCase() === lc);
        if (t) {
          setSearch(code);
          if (it.qty <= 0) { toast('Câble en rupture de stock', 'error'); return; }
          openCablePicker(it, t.ref_touret);
          return;
        }
      }
    }

    // 2) Correspondance exacte sur la référence de l'article
    const exact = actifs.filter((it) => String(it.ref || '').toLowerCase() === lc);
    setSearch(code);
    if (exact.length === 1) {
      const it = exact[0];
      if (it.qty <= 0) { toast('Article en rupture de stock', 'error'); return; }
      if (it.type === 'conso') { addConsoToCart(it); toast(`✓ ${it.nom} ajouté au panier`, 'success'); }
      else { openCablePicker(it); }
      return;
    }

    // 3) Sinon : on a rempli la recherche, on laisse l'utilisateur choisir
    const approx = actifs.filter((it) => `${it.ref || ''} ${it.nom || ''}`.toLowerCase().includes(lc));
    if (approx.length === 0) toast(`Aucun article pour « ${code} »`, 'error');
    else toast(`${approx.length} résultat${approx.length > 1 ? 's' : ''} — affinez ou choisissez`, 'info');
  }

  function addConsoToCart(item) {
    setCart((c) => {
      const existing = c.find((x) => x.ref === item.ref && x.type === 'conso' && x.service_id === item.service_id);
      if (existing) {
        const newQty = Math.min(existing.qty + 1, item.qty);
        if (newQty === existing.qty) {
          toast(`Stock max atteint (${item.qty})`, 'error');
          return c;
        }
        return c.map((x) => (x === existing ? { ...x, qty: newQty } : x));
      }
      return [...c, { ref: item.ref, nom: item.nom, type: 'conso', qty: 1, qtyDispo: item.qty, service_id: item.service_id }];
    });
  }

  // Charge un panier type : ajoute ses consommables au panier avec une quantité à 0
  function loadPanierType(panier) {
    const lignes = panier.paniers_types_lignes || [];
    if (lignes.length === 0) return toast('Ce panier type est vide', 'error');

    // Index des consommables du stock actif par ref, pour le service du panier
    const consoByRef = {};
    items.forEach((it) => {
      if (it.type === 'conso' && it.service_id === panier.service_id) consoByRef[it.ref] = it;
    });

    let added = 0;
    const introuvables = [];
    setCart((c) => {
      const next = [...c];
      lignes.forEach((l) => {
        const item = consoByRef[l.ref];
        if (!item) { introuvables.push(l.nom || l.ref); return; }
        // Ne pas doublonner si déjà au panier (même ref + service)
        const exists = next.some((x) => x.ref === item.ref && x.type === 'conso' && x.service_id === item.service_id);
        if (exists) return;
        next.push({ ref: item.ref, nom: item.nom, type: 'conso', qty: 0, qtyDispo: item.qty, service_id: item.service_id });
        added += 1;
      });
      return next;
    });

    if (added > 0) {
      toast(`🧺 ${panier.nom} : ${added} article${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''} (quantités à ajuster)`, 'success');
      setCartOpen(true);
    } else if (introuvables.length > 0) {
      toast('Aucun article de ce panier n\'est disponible dans ce périmètre', 'error');
    } else {
      toast('Tous les articles sont déjà dans le panier', 'success');
    }
  }

  function addCableToCart(item, touret, qty) {
    const q = parseInt(qty) || 0;
    if (q <= 0) return toast('Quantité invalide', 'error');
    if (q > touret.restante) return toast(`Maximum disponible : ${touret.restante}m`, 'error');

    setCart((c) => {
      const existing = c.find((x) => x.type === 'cable' && x.touretId === touret.id);
      if (existing) {
        const newQty = existing.qty + q;
        if (newQty > touret.restante) {
          toast(`Total dépasserait le stock du touret (${touret.restante}m)`, 'error');
          return c;
        }
        return c.map((x) => (x === existing ? { ...x, qty: newQty } : x));
      }
      return [...c, {
        ref: item.ref,
        nom: item.nom,
        type: 'cable',
        qty: q,
        qtyDispo: touret.restante,
        touretId: touret.id,
        touretRef: touret.ref_touret,
        service_id: item.service_id,
      }];
    });
    setTouretPicker(null);
    toast(`✓ ${q}m de ${touret.ref_touret} ajoutés`);
  }

  function setCartQty(idx, qty) {
    setCart((c) => c.map((x, i) => {
      if (i !== idx) return x;
      const newQty = Math.max(0, Math.min(qty, x.qtyDispo));
      return { ...x, qty: newQty };
    }));
    // NB : une ligne à 0 reste dans le panier (utile pour les paniers types) ;
    // elle est ignorée à la validation et se retire via le bouton dédié.
  }

  function removeFromCart(idx) {
    setCart((c) => c.filter((_, i) => i !== idx));
  }

  function clearCart() {
    setCart([]);
    setNote('');
  }

  async function handleValidate() {
    if (cart.length === 0) return;
    // Ignorer les lignes laissées à 0 (ex : panier type non ajusté)
    const lignes = cart.filter((x) => x.qty > 0);
    if (lignes.length === 0) {
      toast('Ajustez au moins une quantité avant de valider', 'error');
      return;
    }
    setValidating(true);
    const res = await validateSortie({
      cart: lignes,
      magasin,
      userId: user.id,
      note: note.trim(),
    });
    setValidating(false);
    if (res.ok) {
      toast(`✓ Sortie validée : ${lignes.length} ligne(s)`, 'success');
      clearCart();
      setCartOpen(false);
      refetch();
    } else {
      toast(res.error, 'error');
    }
  }

  const totalItems = cart.reduce((s, x) => s + x.qty, 0);

  return (
    <Layout brandTitle="Sortie" brandSub="Stock" allowMultiService>
      <div style={{ padding: '16px 20px', maxWidth: 1400, margin: '0 auto' }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.03em', marginBottom: 4 }}>Sortie de stock</h1>
        <p style={{ color: 'var(--ink-3)', fontSize: 14, marginBottom: 16 }}>
          Sélectionnez les articles à sortir.
        </p>

        {/* Paniers types du périmètre */}
        {paniersTypes.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8 }}>
              🧺 Paniers types
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {paniersTypes.map((p) => {
                const n = (p.paniers_types_lignes || []).length;
                const psvc = isMultiService ? getServiceInfo(p.service_id) : null;
                return (
                  <button
                    key={p.id}
                    onClick={() => loadPanierType(p)}
                    title={`Charger ${n} article${n > 1 ? 's' : ''} au panier`}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 8,
                      padding: '8px 14px', background: 'white',
                      border: '1.5px solid var(--orange)', borderRadius: '100px',
                      cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: 13, color: 'var(--orange-dark)',
                    }}
                  >
                    <span style={{ fontSize: 15 }}>🧺</span>
                    {psvc && <span style={{ fontSize: 11 }}>{psvc.icon}</span>}
                    <span>{p.nom}</span>
                    <span style={{ fontSize: 11, fontWeight: 800, background: 'var(--orange-light)', color: 'var(--orange-dark)', padding: '1px 7px', borderRadius: 100 }}>{n}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <input
            placeholder="🔍 Rechercher par référence, nom ou n° de touret..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: 1, minWidth: 0, padding: '12px 16px', border: '1.5px solid var(--line)', borderRadius: '100px', fontFamily: 'inherit', fontSize: 14, fontWeight: 600, outline: 'none' }}
          />
          <button
            onClick={() => setScanOpen(true)}
            title="Scanner un code-barres ou QR"
            aria-label="Scanner un code-barres ou QR"
            style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '0 18px', minWidth: 48, background: 'var(--orange)', color: 'white', border: 'none', borderRadius: '100px', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M3 9V7a2 2 0 0 1 2-2h2" />
              <path d="M17 5h2a2 2 0 0 1 2 2v2" />
              <path d="M21 15v2a2 2 0 0 1-2 2h-2" />
              <path d="M7 19H5a2 2 0 0 1-2-2v-2" />
              <line x1="3" y1="12" x2="21" y2="12" />
            </svg>
            <span className="scan-label">Scanner</span>
          </button>
          <style>{`@media (max-width: 420px){ .scan-label { display: none; } }`}</style>
        </div>

        {/* Filtres par catégorie */}
        <div style={{ display: 'flex', gap: 6, marginBottom: 16, overflowX: 'auto' }} className="no-scrollbar">
          {[
            { id: 'all', label: 'Tous', count: counts.all, color: 'var(--ink)' },
            { id: 'conso', label: '📦 Conso', count: counts.conso, color: 'var(--orange)' },
            { id: 'fibre', label: '🟢 Fibre', count: counts.fibre, color: 'var(--green)' },
            { id: 'cuivre', label: '🟠 Cuivre', count: counts.cuivre, color: '#D97706' },
          ].map((f) => {
            const active = catFilter === f.id;
            return (
              <button
                key={f.id}
                onClick={() => setCatFilter(f.id)}
                style={{
                  background: active ? f.color : 'white',
                  color: active ? 'white' : 'var(--ink-3)',
                  border: `1.5px solid ${active ? f.color : 'var(--line)'}`,
                  borderRadius: '100px',
                  padding: '8px 14px',
                  fontWeight: 700,
                  fontSize: 13,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  fontFamily: 'inherit',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                {f.label}
                <span style={{ background: active ? 'rgba(255,255,255,0.25)' : 'var(--bg)', color: active ? 'white' : 'var(--ink-4)', padding: '1px 7px', borderRadius: '100px', fontSize: 11, fontWeight: 800 }}>
                  {f.count}
                </span>
              </button>
            );
          })}
        </div>

        {error && (
          <div style={{ padding: 16, background: 'var(--red-light)', color: 'var(--red)', borderRadius: 'var(--radius)', fontWeight: 600, marginBottom: 16 }}>
            Erreur : {error}.
          </div>
        )}

        {loading ? <PageLoader /> : filtered.length === 0 ? (
          <Empty icon="🔍" text={search ? 'Aucun résultat' : 'Aucun article disponible'} sub={search ? 'Essayez un autre terme.' : 'Tous les articles sont en rupture ou désactivés.'} />
        ) : (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
            gap: 8,
            paddingBottom: cart.length > 0 ? 120 : 20,
          }}>
            {filtered.map((it) => {
              const inCartLines = cart.filter((c) => c.ref === it.ref && c.type === it.type && c.service_id === it.service_id);
              const inCartTotal = inCartLines.reduce((s, x) => s + x.qty, 0);
              const svcInfo = isMultiService ? getServiceInfo(it.service_id) : null;
              // Badge catégorie visible
              let catBadge = null;
              if (it.type === 'conso') catBadge = { label: 'CONSO', color: '#FF7900', bg: '#FFF5EB' };
              else if (norm(it.categorie) === 'fibre') catBadge = { label: 'FIBRE', color: '#00A86B', bg: '#E8F7F0' };
              else if (norm(it.categorie) === 'cuivre') catBadge = { label: 'CUIVRE', color: '#D97706', bg: '#FEF6E7' };
              const isRupture = it.qty <= 0;
              return (
                <div key={`${it.type}-${it.service_id}-${it.id}`} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', background: isRupture ? 'var(--bg)' : 'white', border: '1.5px solid ' + (inCartTotal > 0 ? 'var(--orange)' : 'var(--line)'), borderRadius: 'var(--radius)', opacity: isRupture ? 0.65 : 1 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3, flexWrap: 'wrap' }}>
                      {svcInfo && <span style={{
                        background: svcInfo.couleur + '18',
                        color: svcInfo.couleur,
                        fontSize: 9,
                        fontWeight: 800,
                        padding: '2px 6px',
                        borderRadius: 4,
                        letterSpacing: '0.03em',
                        whiteSpace: 'nowrap',
                      }}>{svcInfo.icon} {svcInfo.nom}</span>}
                      {catBadge && <span style={{
                        background: catBadge.bg,
                        color: catBadge.color,
                        fontSize: 9,
                        fontWeight: 800,
                        padding: '2px 6px',
                        borderRadius: '4px',
                        letterSpacing: '0.05em',
                      }}>{catBadge.label}</span>}
                      <TruncatedName style={{ fontWeight: 700, fontSize: 14 }}>{it.nom}</TruncatedName>
                      {it.type === 'conso' && it.photo_url && (
                        <PhotoPreview
                          photoUrl={it.photo_url}
                          alt={it.nom}
                          trigger={<span style={{ fontSize: 15, lineHeight: 1 }} title="Voir la photo">📷</span>}
                        />
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="mono">{it.ref}</span>
                      <span>·</span>
                      <span>{it.qty} {it.type === 'cable' ? 'm' : 'u.'}</span>
                      {it.type === 'cable' && <span>· {it.nb_tourets} touret(s)</span>}
                      {it.type === 'conso' && it.emplacement && (
                        <span style={{ color: 'var(--orange)', fontWeight: 700 }}>· 📍 {it.emplacement}</span>
                      )}
                      {isRupture && <Badge color="red">⛔ Rupture</Badge>}
                      {!isRupture && it.est_critique && <Badge color="red">⚠ Critique</Badge>}
                      {inCartTotal > 0 && <Badge color="orange">🛒 {inCartTotal}{it.type === 'cable' ? 'm' : ''} dans le panier</Badge>}
                    </div>
                  </div>
                  {isRupture ? (
                    <span style={{
                      background: 'var(--line-2)',
                      color: 'var(--ink-4)',
                      borderRadius: '100px',
                      padding: '8px 16px',
                      fontWeight: 700,
                      fontSize: 13,
                      whiteSpace: 'nowrap',
                    }}>
                      Rupture
                    </span>
                  ) : (
                    <button
                      onClick={() => handleAddClick(it)}
                      style={{
                        background: it.type === 'cable' ? 'var(--blue)' : 'var(--orange)',
                        color: 'white',
                        border: 'none',
                        borderRadius: '100px',
                        padding: '8px 16px',
                        fontWeight: 700,
                        fontSize: 13,
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {it.type === 'cable' ? '🔌 Choisir' : '+ Ajouter'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Scanner code-barres / QR */}
      {scanOpen && (
        <ScannerModal
          onClose={() => setScanOpen(false)}
          onDetected={handleScanResult}
        />
      )}

      {/* Sélecteur de touret */}
      {touretPicker && (
        <TouretPicker
          item={touretPicker.item}
          tourets={touretPicker.tourets}
          loading={touretPicker.loading}
          preselectRef={touretPicker.preselectRef}
          onClose={() => setTouretPicker(null)}
          onAdd={(touret, qty) => addCableToCart(touretPicker.item, touret, qty)}
        />
      )}

      {/* Cart sticky bar */}
      {cart.length > 0 && !cartOpen && (
        <button
          onClick={() => setCartOpen(true)}
          style={{ position: 'fixed', bottom: 90, left: '50%', transform: 'translateX(-50%)', width: 'calc(100% - 40px)', maxWidth: 440, background: 'var(--ink)', color: 'white', borderRadius: 'var(--radius-lg)', padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', boxShadow: 'var(--shadow-lg)', zIndex: 30, border: 'none', fontFamily: 'inherit', cursor: 'pointer' }}
        >
          <span style={{ fontWeight: 700, fontSize: 14 }}>
            🛒 {cart.length} ligne{cart.length > 1 ? 's' : ''}
          </span>
          <span style={{ background: 'var(--orange)', color: 'white', padding: '6px 14px', borderRadius: '100px', fontWeight: 700, fontSize: 13 }}>
            Voir le panier →
          </span>
        </button>
      )}

      {/* Cart fullscreen modal */}
      {cartOpen && (
        <CartModal
          cart={cart}
          note={note}
          setNote={setNote}
          onClose={() => setCartOpen(false)}
          onSetQty={setCartQty}
          onRemove={removeFromCart}
          onClear={clearCart}
          onValidate={handleValidate}
          validating={validating}
        />
      )}
    </Layout>
  );
}

// ===== TOURET PICKER =====
function TouretPicker({ item, tourets, loading, preselectRef, onClose, onAdd }) {
  const [selectedId, setSelectedId] = useState(null);
  const [qty, setQty] = useState('');
  const [mode, setMode] = useState('pris'); // 'pris' | 'restant'

  // Présélection quand on arrive depuis un scan de n° de touret
  useEffect(() => {
    if (!preselectRef || selectedId) return;
    const t = tourets.find((x) => String(x.ref_touret || '').toLowerCase() === String(preselectRef).toLowerCase());
    if (t) setSelectedId(t.id);
  }, [preselectRef, tourets, selectedId]);

  const selected = tourets.find((t) => t.id === selectedId);

  // Calcule la qty effectivement prise selon le mode
  const qtyNum = parseInt(qty);
  let qtyPrise = 0;
  let qtyRestanteAfter = null;
  let inputError = '';
  if (selected && !isNaN(qtyNum) && qtyNum >= 0) {
    if (mode === 'pris') {
      qtyPrise = qtyNum;
      qtyRestanteAfter = selected.restante - qtyNum;
      if (qtyNum > selected.restante) inputError = `Maximum ${selected.restante}m sur ce touret`;
      else if (qtyNum <= 0) inputError = 'Quantité doit être > 0';
    } else {
      // mode 'restant' : qty saisie = ce qui restera
      qtyRestanteAfter = qtyNum;
      qtyPrise = selected.restante - qtyNum;
      if (qtyNum > selected.restante) inputError = `Le restant ne peut pas dépasser ${selected.restante}m`;
      else if (qtyNum < 0) inputError = 'Quantité invalide';
      else if (qtyPrise <= 0) inputError = 'Aucune longueur prise';
    }
  }

  function handleAdd() {
    if (!selected || qtyPrise <= 0 || inputError) return;
    onAdd(selected, qtyPrise);
  }

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 100, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 'var(--radius-lg) var(--radius-lg) 0 0', width: '100%', maxWidth: 500, maxHeight: '85vh', display: 'flex', flexDirection: 'column', animation: 'slide-up 0.25s cubic-bezier(0.2,0,0,1)' }}>
        <div style={{ padding: '18px 20px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>🔌 Choisir un touret</div>
            <div style={{ fontSize: 13, color: 'var(--ink-3)', fontWeight: 600, marginTop: 2 }}>{item.nom}</div>
            <div className="mono" style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>{item.ref}</div>
          </div>
          <button onClick={onClose} style={{ width: 36, height: 36, borderRadius: '100px', background: 'var(--bg)', border: 'none', cursor: 'pointer', fontSize: 18, fontWeight: 800 }}>×</button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '14px 20px' }}>
          {loading ? <PageLoader /> : tourets.length === 0 ? (
            <Empty icon="🎰" text="Aucun touret disponible" />
          ) : (
            <>
              <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-3)', marginBottom: 10 }}>
                Tourets disponibles ({tourets.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {tourets.map((t) => {
                  const status = touretStatus(t);
                  const isSelected = selectedId === t.id;
                  const statusColors = { neuf: 'green', entame: 'amber', vide: 'red' };
                  const statusLabels = { neuf: '🆕 Neuf', entame: '🔄 Entamé', vide: '⚠ Vide' };
                  return (
                    <button
                      key={t.id}
                      onClick={() => { setSelectedId(t.id); setQty(''); }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        padding: '14px 16px',
                        background: isSelected ? 'var(--orange-light)' : 'white',
                        border: `1.5px solid ${isSelected ? 'var(--orange)' : 'var(--line)'}`,
                        borderRadius: 'var(--radius)',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                        textAlign: 'left',
                        width: '100%',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="mono" style={{ fontWeight: 800, fontSize: 14 }}>{t.ref_touret}</div>
                        <div style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600, marginTop: 2, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <span>Initial : {t.initiale}m</span>
                          {t.emplacement && (
                            <>
                              <span>·</span>
                              <span style={{ color: 'var(--orange-dark)', fontWeight: 700 }}>📍 {t.emplacement}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="mono" style={{ fontSize: 16, fontWeight: 800, color: isSelected ? 'var(--orange-dark)' : 'var(--ink)' }}>{t.restante}m</div>
                        {status !== 'neuf' && <Badge color={statusColors[status]}>{statusLabels[status]}</Badge>}
                      </div>
                    </button>
                  );
                })}
              </div>

              {selected && (
                <div style={{ marginTop: 18, padding: 16, background: 'var(--orange-light)', border: '1.5px solid var(--orange)', borderRadius: 'var(--radius)' }}>
                  <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--orange-dark)', marginBottom: 10 }}>
                    Touret sélectionné : <span className="mono">{selected.ref_touret}</span>
                  </div>

                  {/* Toggle Pris / Restant */}
                  <div style={{ display: 'flex', background: 'white', borderRadius: '100px', padding: 3, border: '1.5px solid var(--orange)', marginBottom: 10 }}>
                    {[
                      { id: 'pris', label: 'Longueur prise', sub: 'm utilisés' },
                      { id: 'restant', label: 'Reste sur touret', sub: 'm restant' },
                    ].map((m) => {
                      const active = mode === m.id;
                      return (
                        <button
                          key={m.id}
                          onClick={() => { setMode(m.id); setQty(''); }}
                          style={{
                            flex: 1,
                            padding: '8px 12px',
                            background: active ? 'var(--orange)' : 'transparent',
                            color: active ? 'white' : 'var(--ink-3)',
                            border: 'none',
                            borderRadius: '100px',
                            fontWeight: 700,
                            fontSize: 12,
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            transition: 'all 0.15s',
                          }}
                        >
                          {m.label}
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="number"
                      min="0"
                      max={selected.restante}
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                      placeholder={mode === 'pris' ? `Mètres pris (max ${selected.restante})` : `Reste après sortie (de 0 à ${selected.restante})`}
                      autoFocus
                      style={{ flex: 1, padding: 12, border: '1.5px solid ' + (inputError ? 'var(--red)' : 'var(--line)'), borderRadius: 'var(--radius)', fontFamily: 'inherit', fontSize: 15, fontWeight: 700, outline: 'none' }}
                    />
                    <Button onClick={handleAdd} disabled={!qty || qtyPrise <= 0 || !!inputError}>+ Ajouter</Button>
                  </div>

                  {/* Feedback live */}
                  {qty && !inputError && qtyPrise > 0 && (
                    <div style={{ marginTop: 10, padding: '8px 12px', background: 'white', borderRadius: 'var(--radius-sm)', fontSize: 12, fontWeight: 600, color: 'var(--ink-3)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>
                        ✂️ <span className="mono" style={{ fontWeight: 800, color: 'var(--orange-dark)' }}>{qtyPrise}m</span> seront sortis
                      </span>
                      <span>
                        Restera : <span className="mono" style={{ fontWeight: 800, color: 'var(--ink)' }}>{qtyRestanteAfter}m</span> / {selected.initiale}m
                      </span>
                    </div>
                  )}
                  {inputError && (
                    <div style={{ marginTop: 8, fontSize: 12, color: 'var(--red)', fontWeight: 700 }}>
                      ⚠ {inputError}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ===== CART MODAL =====
function CartModal({ cart, note, setNote, onClose, onSetQty, onRemove, onClear, onValidate, validating }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 100, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 'var(--radius-lg) var(--radius-lg) 0 0', width: '100%', maxWidth: 500, maxHeight: '90vh', display: 'flex', flexDirection: 'column', animation: 'slide-up 0.25s cubic-bezier(0.2,0,0,1)' }}>
        <div style={{ padding: '18px 20px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 20, fontWeight: 800 }}>🛒 Panier</div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600 }}>{cart.length} ligne{cart.length > 1 ? 's' : ''}</div>
          </div>
          <button onClick={onClose} style={{ width: 36, height: 36, borderRadius: '100px', background: 'var(--bg)', border: 'none', cursor: 'pointer', fontSize: 18, fontWeight: 800 }}>×</button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '14px 20px' }}>
          {cart.map((item, idx) => (
            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 0', borderBottom: '1px solid var(--line-2)' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {item.nom}
                  {item.qty === 0 && <span style={{ fontSize: 10, fontWeight: 800, color: 'var(--orange-dark)', background: 'var(--orange-light)', padding: '1px 6px', borderRadius: 4 }}>à ajuster</span>}
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>
                  {item.ref}
                  {item.type === 'cable' && ` · 🎰 ${item.touretRef}`}
                  {' · dispo : '}{item.qtyDispo}{item.type === 'cable' ? 'm' : 'u.'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button onClick={() => onSetQty(idx, item.qty - 1)} style={qtyBtn}>−</button>
                <input
                  type="number"
                  min="0"
                  max={item.qtyDispo}
                  value={item.qty}
                  onChange={(e) => onSetQty(idx, parseInt(e.target.value) || 0)}
                  style={{ width: 56, padding: '6px 4px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontWeight: 700, textAlign: 'center', fontSize: 14 }}
                />
                <button onClick={() => onSetQty(idx, item.qty + 1)} style={qtyBtn} disabled={item.qty >= item.qtyDispo}>+</button>
              </div>
              <button onClick={() => onRemove(idx)} style={{ background: 'var(--red-light)', color: 'var(--red)', border: 'none', borderRadius: '100px', width: 32, height: 32, cursor: 'pointer', fontWeight: 800, fontFamily: 'inherit' }}>🗑</button>
            </div>
          ))}

          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-3)', marginBottom: 6 }}>Note (optionnelle)</div>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex: Intervention chez M. Dupont, contrat 12345..."
              rows={2}
              style={{ width: '100%', padding: 10, border: '1.5px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontSize: 13, fontWeight: 500, resize: 'vertical', outline: 'none' }}
            />
          </div>
        </div>

        <div style={{ padding: '14px 20px', borderTop: '1px solid var(--line)', display: 'flex', gap: 8, background: 'var(--bg)' }}>
          <Button variant="secondary" onClick={onClear} disabled={validating} style={{ flex: 1 }}>Vider</Button>
          <Button onClick={onValidate} disabled={validating || cart.length === 0} style={{ flex: 2 }}>
            {validating ? 'Validation...' : `✓ Valider la sortie`}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ===== SCANNER CODE-BARRES / QR =====
function cameraErrMessage(e) {
  const name = e?.name || '';
  if (name === 'NotAllowedError' || /permission|denied/i.test(String(e?.message || e))) return 'Accès caméra refusé. Autorisez la caméra dans votre navigateur, puis réessayez.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Aucune caméra détectée. Le scan fonctionne surtout sur mobile.';
  return 'Impossible de démarrer la caméra. Le scan nécessite un accès caméra (mobile, en HTTPS).';
}

function ScannerModal({ onClose, onDetected }) {
  const [err, setErr] = useState('');
  const [starting, setStarting] = useState(true);
  const scannerRef = useRef(null);
  const handledRef = useRef(false);
  const regionId = 'sortie-scanner-region';

  useEffect(() => {
    let cancelled = false;
    const scanner = new Html5Qrcode(regionId, { verbose: false });
    scannerRef.current = scanner;

    const onScan = (decodedText) => {
      if (handledRef.current) return;
      handledRef.current = true;
      scanner.stop().then(() => scanner.clear()).catch(() => {}).finally(() => onDetected(decodedText));
    };

    scanner
      .start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 240, height: 240 } }, onScan, () => {})
      .then(() => { if (!cancelled) setStarting(false); })
      .catch((e) => { if (!cancelled) { setStarting(false); setErr(cameraErrMessage(e)); } });

    return () => {
      cancelled = true;
      const s = scannerRef.current;
      if (!s) return;
      try {
        if (s.getState && s.getState() === 2) { s.stop().then(() => s.clear()).catch(() => {}); }
        else if (s.clear) { s.clear(); }
      } catch { /* ignore */ }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', zIndex: 120, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: 'white', borderRadius: 'var(--radius-lg)', width: '100%', maxWidth: 420, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        <div style={{ padding: '16px 18px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 17, fontWeight: 800 }}>📷 Scanner un code</div>
          <button onClick={onClose} style={{ width: 34, height: 34, borderRadius: '100px', background: 'var(--bg)', border: 'none', cursor: 'pointer', fontSize: 18, fontWeight: 800 }}>×</button>
        </div>
        <div style={{ padding: 16 }}>
          <div id={regionId} style={{ width: '100%', borderRadius: 'var(--radius)', overflow: 'hidden', background: '#000', minHeight: 240 }} />
          {starting && !err && <div style={{ textAlign: 'center', color: 'var(--ink-3)', fontSize: 13, fontWeight: 600, marginTop: 10 }}>Démarrage de la caméra…</div>}
          {err ? (
            <div style={{ marginTop: 12, padding: '10px 14px', background: 'var(--red-light)', color: 'var(--red)', borderRadius: 'var(--radius)', fontSize: 13, fontWeight: 600 }}>{err}</div>
          ) : (
            <div style={{ textAlign: 'center', color: 'var(--ink-4)', fontSize: 12, fontWeight: 600, marginTop: 10 }}>Visez un code-barres, un EAN ou un QR de touret.</div>
          )}
        </div>
      </div>
    </div>
  );
}

const qtyBtn = { width: 30, height: 30, borderRadius: '100px', background: 'var(--bg)', border: '1.5px solid var(--line)', cursor: 'pointer', fontWeight: 800, fontSize: 14, fontFamily: 'inherit' };
