import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import { useAuth } from '../contexts/AuthContext';
import { useSession } from '../contexts/SessionContext';
import { useToast } from '../contexts/ToastContext';
import { supabase, getServiceInfo } from '../lib/supabase';
import { getMagasinInfo } from '../components/SessionSelectors';
import { Denied, PageLoader, Empty, Badge, Button } from '../components/ui';
import { fmtDate, fmtPrice } from '../lib/helpers';
import {
  genNumeroCommande,
  fetchArticlesForScope,
  createCommande,
  receptionCommande,
  cloturerCommande,
  archiveCommande,
  deleteCommande,
} from '../hooks/useCommandes';

// Un câble sans EAN est commandé via son id interne (uuid). On masque alors
// cette valeur technique à l'affichage (on garde le nom comme libellé principal).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refLabel = (ref) => (ref && UUID_RE.test(String(ref)) ? '' : (ref || ''));

const STATUT_LABELS = {
  en_cours: { label: 'En cours', color: 'amber' },
  recu_total: { label: 'Reçue', color: 'green' },
  cloturee: { label: 'Clôturée', color: 'blue' },
  archivee: { label: 'Archivée', color: 'gray' },
};

export default function Commandes() {
  const { canManage, user } = useAuth();
  const { service, magasin } = useSession();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [view, setView] = useState('list');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('en_cours');
  const [selected, setSelected] = useState(null);
  const [suggestions, setSuggestions] = useState([]); // articles sous seuil sans commande en cours
  const [suggestOpen, setSuggestOpen] = useState(true);
  const [createPrefill, setCreatePrefill] = useState(null); // { type, refs } depuis les conseils

  const fetchData = useCallback(async () => {
    if (!service || !magasin) return;
    setLoading(true);
    const [{ data }, stockRes] = await Promise.all([
      supabase
        .from('commandes')
        .select('*, commande_lignes(*)')
        .eq('service_id', service)
        .eq('magasin_id', magasin)
        .order('date_creation', { ascending: false }),
      supabase
        .from('v_stock_consolide')
        .select('*')
        .eq('service_id', service)
        .eq('magasin_id', magasin),
    ]);

    const commandes = data || [];

    // Commandes conseillées : articles sous leur seuil (critiques) et SANS commande en cours
    const pending = new Set();
    commandes.forEach((c) => {
      if (c.statut !== 'en_cours') return;
      (c.commande_lignes || []).forEach((l) => {
        if ((l.qty_recue || 0) < l.qty_commandee) pending.add(`${c.type}:${l.ref}`);
      });
    });
    const sugg = (stockRes.data || [])
      .filter((i) => i.est_critique && i.actif !== false)
      // Clé de commande : pour un câble on prend l'EAN s'il existe, sinon l'id interne
      // (permet de commander les câbles suivis au touret, qui n'ont pas d'EAN).
      .map((i) => ({
        type: i.type,
        ref: i.type === 'cable' ? (i.ref || i.id) : i.ref,
        refDisplay: i.type === 'cable' ? (i.ref || null) : i.ref,
        nom: i.nom, qty: i.qty, seuil: i.seuil, prix_ht: i.prix_ht || 0,
      }))
      .filter((s) => !pending.has(`${s.type}:${s.ref}`));
    setSuggestions(sugg);

    // Enrichir toutes les lignes avec le nom + prix des articles, en 2 requêtes max
    // (une pour les conso, une pour les câbles) plutôt qu'une par commande.
    const consoRefs = new Set();
    const cableRefs = new Set();
    commandes.forEach((c) => {
      (c.commande_lignes || []).forEach((l) => {
        if (c.type === 'cable') cableRefs.add(l.ref);
        else consoRefs.add(l.ref);
      });
    });

    const [consoArts, cableArts] = await Promise.all([
      consoRefs.size > 0
        ? supabase.from('articles_conso').select('ref, nom, prix_ht')
            .in('ref', [...consoRefs]).eq('service_id', service).eq('magasin_id', magasin)
        : Promise.resolve({ data: [] }),
      // On récupère tous les types de câble du périmètre et on les indexe par id ET par
      // EAN : une ligne peut être référencée par l'un ou l'autre (anciennes commandes = EAN).
      cableRefs.size > 0
        ? supabase.from('types_cable').select('id, ref_type, nom, categorie, prix_ht')
            .eq('service_id', service).eq('magasin_id', magasin)
        : Promise.resolve({ data: [] }),
    ]);

    const consoByRef = {};
    (consoArts.data || []).forEach((a) => { consoByRef[a.ref] = { nom: a.nom, prix_ht: a.prix_ht || 0 }; });
    const cableByRef = {};
    (cableArts.data || []).forEach((a) => {
      const info = { nom: a.nom, prix_ht: a.prix_ht || 0, categorie: a.categorie };
      if (a.ref_type) cableByRef[a.ref_type] = info;
      cableByRef[a.id] = info;
    });

    commandes.forEach((c) => {
      const map = c.type === 'cable' ? cableByRef : consoByRef;
      c.commande_lignes = (c.commande_lignes || []).map((l) => ({
        ...l,
        nom: map[l.ref]?.nom || null,
        prix_ht: map[l.ref]?.prix_ht || 0,
        categorie: map[l.ref]?.categorie || null,
      }));
    });

    setRows(commandes);
    setLoading(false);
  }, [service, magasin]);

  useEffect(() => { fetchData(); }, [fetchData]);
  useEffect(() => { setView('list'); setSelected(null); }, [service, magasin]);

  if (!canManage) {
    return <Layout brandTitle="Commandes" brandSub="Administration"><Denied /></Layout>;
  }

  const filtered = rows.filter((c) => c.statut === tab);
  const counts = {
    en_cours: rows.filter((c) => c.statut === 'en_cours').length,
    recu_total: rows.filter((c) => c.statut === 'recu_total').length,
    cloturee: rows.filter((c) => c.statut === 'cloturee').length,
    archivee: rows.filter((c) => c.statut === 'archivee').length,
  };

  async function openDetail(cmd, openView = 'detail') {
    const { data } = await supabase
      .from('commandes')
      .select('*, commande_lignes(*)')
      .eq('id', cmd.id)
      .single();

    // Récupérer les prix des articles pour calculer le coût
    if (data && data.commande_lignes && data.commande_lignes.length) {
      const refs = data.commande_lignes.map((l) => l.ref);
      const infoByRef = {};
      if (data.type === 'cable') {
        // Câbles : indexés par id ET par EAN (une ligne peut utiliser l'un ou l'autre)
        const { data: articles } = await supabase
          .from('types_cable')
          .select('id, ref_type, nom, categorie, prix_ht')
          .eq('service_id', data.service_id)
          .eq('magasin_id', data.magasin_id);
        (articles || []).forEach((a) => {
          const info = { nom: a.nom, prix_ht: a.prix_ht || 0, categorie: a.categorie };
          if (a.ref_type) infoByRef[a.ref_type] = info;
          infoByRef[a.id] = info;
        });
      } else {
        const { data: articles } = await supabase
          .from('articles_conso')
          .select('ref, nom, prix_ht')
          .in('ref', refs)
          .eq('service_id', data.service_id)
          .eq('magasin_id', data.magasin_id);
        (articles || []).forEach((a) => {
          infoByRef[a.ref] = { nom: a.nom, prix_ht: a.prix_ht || 0, categorie: null };
        });
      }
      data.commande_lignes = data.commande_lignes.map((l) => ({
        ...l,
        nom: infoByRef[l.ref]?.nom || null,
        prix_ht: infoByRef[l.ref]?.prix_ht || 0,
        categorie: infoByRef[l.ref]?.categorie || null,
      }));
    }

    setSelected(data || cmd);
    setView(openView === 'reception' && (data || cmd).statut === 'en_cours' ? 'reception' : 'detail');
  }

  if (view === 'list') {
    return (
      <Layout brandTitle="Commandes" brandSub="Administration">
        <div style={{ padding: '16px 20px' }}>
          <button onClick={() => navigate('/admin')} style={backBtn}>← Administration</button>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12, margin: '12px 0 4px' }}>
            <div>
              <h1 style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.03em' }}>Commandes</h1>
              <p style={{ color: 'var(--ink-3)', fontSize: 14 }}>
                {getServiceInfo(service).icon} {getServiceInfo(service).nom} · {getMagasinInfo(magasin).nom}
              </p>
            </div>
            <Button onClick={() => setView('create')}>+ Nouvelle commande</Button>
          </div>

          {/* Commandes conseillées : articles sous leur seuil sans commande en cours */}
          {suggestions.length > 0 && (
            <div style={{ border: '1.5px solid var(--orange)', background: 'var(--orange-light)', borderRadius: 'var(--radius)', padding: '12px 14px', marginTop: 16 }}>
              <button onClick={() => setSuggestOpen((o) => !o)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', padding: 0, textAlign: 'left' }}>
                <span style={{ fontWeight: 800, fontSize: 15, color: 'var(--orange-dark)', flex: 1 }}>💡 Commandes conseillées ({suggestions.length})</span>
                <span style={{ fontSize: 12, color: 'var(--orange-dark)', fontWeight: 700 }}>{suggestOpen ? 'Masquer' : 'Afficher'}</span>
              </button>
              {suggestOpen && (
                <div style={{ marginTop: 10 }}>
                  <div style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 600, marginBottom: 8 }}>Articles sous leur seuil et sans commande en cours.</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {suggestions.map((s) => (
                      <div key={`${s.type}-${s.ref}`} style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'white', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', padding: '8px 12px' }}>
                        <Badge color={s.type === 'cable' ? 'blue' : 'orange'}>{s.type === 'cable' ? '🔌 Câble' : '📦 Conso'}</Badge>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.nom || refLabel(s.refDisplay)}</div>
                          {refLabel(s.refDisplay) && <div className="mono" style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600 }}>{s.refDisplay}</div>}
                        </div>
                        <div className="mono" style={{ fontSize: 12, fontWeight: 800, color: 'var(--red)', whiteSpace: 'nowrap' }}>
                          {s.qty} / {s.seuil} {s.type === 'cable' ? 'm' : 'u'}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                    {['conso', 'cable'].map((t) => {
                      const refs = suggestions.filter((s) => s.type === t);
                      if (refs.length === 0) return null;
                      return (
                        <Button key={t} onClick={() => { setCreatePrefill({ type: t, refs: refs.map((s) => ({ ref: s.ref, nom: s.nom, prix_ht: s.prix_ht, refDisplay: s.refDisplay })) }); setView('create'); }} style={{ padding: '8px 14px', fontSize: 13 }}>
                          {t === 'cable' ? '🔌' : '📦'} Préparer la commande ({refs.length})
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', gap: 6, margin: '16px 0', flexWrap: 'wrap' }}>
            {Object.entries(STATUT_LABELS).map(([id, { label }]) => (
              <button key={id} onClick={() => setTab(id)} style={{ background: tab === id ? 'var(--ink)' : 'white', color: tab === id ? 'white' : 'var(--ink-3)', border: '1.5px solid ' + (tab === id ? 'var(--ink)' : 'var(--line)'), borderRadius: '100px', padding: '8px 14px', fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>{label} ({counts[id]})</button>
            ))}
          </div>

          {loading ? <PageLoader /> : filtered.length === 0 ? <Empty icon="📋" text="Aucune commande" sub="Aucune commande dans cette catégorie." /> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filtered.map((c) => {
                const lignes = c.commande_lignes || [];
                const totalCmd = lignes.reduce((s, l) => s + l.qty_commandee, 0);
                const totalRecu = lignes.reduce((s, l) => s + l.qty_recue, 0);
                const pct = totalCmd > 0 ? Math.round((totalRecu / totalCmd) * 100) : 0;
                const unite = c.type === 'cable' ? 'm' : 'u';
                return (
                  <div key={c.id} style={{ background: 'white', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', overflow: 'hidden' }}>
                    {/* En-tête cliquable */}
                    <button onClick={() => openDetail(c)} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '14px 16px', background: 'none', border: 'none', borderBottom: '1px solid var(--line-2)', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span className="mono" style={{ fontWeight: 800, fontSize: 15 }}>{c.numero}</span>
                          <Badge color={STATUT_LABELS[c.statut].color}>{STATUT_LABELS[c.statut].label}</Badge>
                          <Badge color={c.type === 'cable' ? 'blue' : 'orange'}>{c.type === 'cable' ? '🔌 Câble' : '📦 Conso'}</Badge>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600, marginTop: 4 }}>
                          Créée le {fmtDate(c.date_creation)} · {lignes.length} ligne{lignes.length > 1 ? 's' : ''}
                          {c.statut === 'en_cours' && totalRecu > 0 && ` · ${pct}% reçu`}
                        </div>
                      </div>
                      {c.statut === 'en_cours' && (
                        <Button onClick={(e) => { e.stopPropagation(); openDetail(c, 'reception'); }} style={{ padding: '6px 12px', fontSize: 12, flexShrink: 0 }}>📥 Réceptionner</Button>
                      )}
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--ink-4)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}><path d="M9 18l6-6-6-6" /></svg>
                    </button>

                    {/* Détail des articles, directement visible */}
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {lignes.length === 0 ? (
                        <div style={{ padding: '10px 16px', fontSize: 12, color: 'var(--ink-4)', fontStyle: 'italic' }}>Aucun article</div>
                      ) : lignes.map((l, i) => {
                        const complete = l.qty_recue >= l.qty_commandee;
                        return (
                          <div key={l.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 16px', borderTop: i === 0 ? 'none' : '1px solid var(--line-2)' }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 700, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={l.nom || refLabel(l.ref)}>
                                {l.nom || <span className="mono">{refLabel(l.ref)}</span>}
                              </div>
                              {l.nom && refLabel(l.ref) && <div className="mono" style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600, marginTop: 1 }}>{refLabel(l.ref)}</div>}
                            </div>
                            {/* Quantité reçue / commandée */}
                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                              <span className="mono" style={{ fontSize: 13, fontWeight: 800, color: complete ? 'var(--green)' : 'var(--ink)' }}>
                                {l.qty_recue}
                              </span>
                              <span className="mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-4)' }}> / {l.qty_commandee} {unite}</span>
                            </div>
                            {c.statut === 'en_cours' && (
                              complete
                                ? <span style={{ fontSize: 14, color: 'var(--green)', flexShrink: 0, width: 18, textAlign: 'center' }}>✓</span>
                                : <span style={{ fontSize: 14, color: 'var(--amber)', flexShrink: 0, width: 18, textAlign: 'center' }}>⏳</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Layout>
    );
  }

  if (view === 'detail' && selected) {
    const totalCmd = (selected.commande_lignes || []).reduce((s, l) => s + l.qty_commandee, 0);
    const totalRecu = (selected.commande_lignes || []).reduce((s, l) => s + l.qty_recue, 0);
    return (
      <Layout brandTitle="Commande" brandSub="Administration">
        <div style={{ padding: '16px 20px' }}>
          <button onClick={() => { setView('list'); fetchData(); }} style={backBtn}>← Commandes</button>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12, margin: '12px 0 16px' }}>
            <div>
              <h1 className="mono" style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em' }}>{selected.numero}</h1>
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                <Badge color={STATUT_LABELS[selected.statut].color}>{STATUT_LABELS[selected.statut].label}</Badge>
                <Badge color={selected.type === 'cable' ? 'blue' : 'orange'}>{selected.type === 'cable' ? '🔌 Câble' : '📦 Conso'}</Badge>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {selected.statut === 'en_cours' && <Button onClick={() => setView('reception')}>📥 Réceptionner</Button>}
              {selected.statut === 'en_cours' && (
                <Button
                  variant="secondary"
                  onClick={async () => {
                    const reste = totalCmd - totalRecu;
                    if (!confirm(reste > 0
                      ? `Clôturer la commande ${selected.numero} ? Il reste ${reste} unité${reste > 1 ? 's' : ''} non reçue${reste > 1 ? 's' : ''} — elles seront abandonnées.`
                      : `Clôturer la commande ${selected.numero} ?`)) return;
                    const res = await cloturerCommande(selected.id);
                    if (!res.ok) return toast('Erreur : ' + res.error, 'error');
                    toast('✓ Commande clôturée', 'success');
                    setView('list'); fetchData();
                  }}
                >
                  🔒 Clôturer
                </Button>
              )}
              {(selected.statut === 'recu_total' || selected.statut === 'cloturee') && <Button variant="secondary" onClick={async () => { await archiveCommande(selected.id); toast('✓ Commande archivée', 'success'); setView('list'); fetchData(); }}>Archiver</Button>}
              <Button variant="danger" onClick={async () => { if (!confirm(`Supprimer la commande ${selected.numero} ?`)) return; await deleteCommande(selected.id); toast('🗑️ Commande supprimée'); setView('list'); fetchData(); }}>Supprimer</Button>
            </div>
          </div>

          <div style={{ background: 'var(--bg)', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', padding: '14px 16px', marginBottom: 16, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <Info label="Date création" value={fmtDate(selected.date_creation)} />
            <Info label="Date réception" value={selected.date_reception ? fmtDate(selected.date_reception) : '—'} />
            <Info label="Progression" value={`${totalRecu}/${totalCmd} unités`} />
            <Info label="Lignes" value={`${(selected.commande_lignes || []).length}`} />
          </div>

          <div style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-3)', marginBottom: 10 }}>Articles commandés</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(selected.commande_lignes || []).map((l) => {
              const complete = l.qty_recue >= l.qty_commandee;
              const sousTotal = l.qty_commandee * (l.prix_ht || 0);
              return (
                <div key={l.id} style={card}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                      {l.nom || <span className="mono">{refLabel(l.ref)}</span>}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600, marginTop: 2, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      {l.nom && refLabel(l.ref) && <span className="mono">{refLabel(l.ref)}</span>}
                      {l.nom && refLabel(l.ref) && <span>·</span>}
                      <span>Reçu {l.qty_recue} / {l.qty_commandee}</span>
                      {l.prix_ht > 0 && <span>· {fmtPrice(l.prix_ht)}{selected.type === 'cable' ? '/m' : '/u'}</span>}
                    </div>
                  </div>
                  {sousTotal > 0 && (
                    <span className="mono" style={{ fontSize: 13, fontWeight: 800, color: 'var(--green)', minWidth: 70, textAlign: 'right' }}>
                      {fmtPrice(sousTotal)}
                    </span>
                  )}
                  <Badge color={complete ? 'green' : 'amber'}>{complete ? '✓ Complet' : 'En attente'}</Badge>
                </div>
              );
            })}
          </div>

          {/* Total commande */}
          {(() => {
            const total = (selected.commande_lignes || []).reduce((s, l) => s + l.qty_commandee * (l.prix_ht || 0), 0);
            if (total === 0) return null;
            return (
              <div style={{ marginTop: 14, padding: '12px 16px', background: 'var(--green-light)', border: '1.5px solid #B0E5D0', borderRadius: 'var(--radius)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--green)' }}>💰 Coût total HT</span>
                <span className="mono" style={{ fontWeight: 800, fontSize: 18, color: 'var(--green)' }}>{fmtPrice(total)}</span>
              </div>
            );
          })()}
        </div>
      </Layout>
    );
  }

  if (view === 'reception' && selected) {
    return <ReceptionForm commande={selected} userId={user.id} onCancel={() => setView('detail')} onDone={() => { setView('list'); fetchData(); }} toast={toast} />;
  }

  if (view === 'create') {
    return <CreateForm service={service} magasin={magasin} userId={user.id} initialType={createPrefill?.type || 'conso'} prefillRefs={createPrefill?.refs || null} onCancel={() => { setCreatePrefill(null); setView('list'); }} onDone={() => { setCreatePrefill(null); setView('list'); fetchData(); }} toast={toast} />;
  }

  return null;
}

function ReceptionForm({ commande, userId, onCancel, onDone, toast }) {
  const isCable = commande.type === 'cable';
  const unite = isCable ? 'm' : 'u';
  const [receptions, setReceptions] = useState(
    (commande.commande_lignes || []).map((l) => ({
      ligneId: l.id, ref: l.ref, nom: l.nom,
      reste: l.qty_commandee - l.qty_recue,
      qtyAjout: 0, refTouret: '', emplacement: '',
      metrMode: 'direct', mDebut: '', mFin: '', repereDebut: '', // saisie longueur câble : directe ou par métrage
    }))
  );
  const [saving, setSaving] = useState(false);

  function setField(ligneId, field, val) {
    setReceptions((r) => r.map((x) => {
      if (x.ligneId !== ligneId) return x;
      if (field === 'qtyAjout') return { ...x, qtyAjout: Math.max(0, parseInt(val) || 0) };
      return { ...x, [field]: val };
    }));
  }

  // Métrage : met à jour une marque et recalcule la longueur reçue (écart début/fin)
  function setMetrage(ligneId, field, val) {
    setReceptions((r) => r.map((x) => {
      if (x.ligneId !== ligneId) return x;
      const next = { ...x, [field]: val };
      const d = next.mDebut, f = next.mFin;
      next.qtyAjout = (d !== '' && f !== '') ? Math.abs((parseInt(d) || 0) - (parseInt(f) || 0)) : 0;
      return next;
    }));
  }

  async function submit() {
    const toReceive = receptions.filter((r) => r.qtyAjout > 0);
    if (!toReceive.length) return toast('Indiquez au moins une quantité reçue', 'error');
    // Pour un câble, exiger un n° de touret sur chaque ligne reçue
    if (isCable) {
      const sansTouret = toReceive.find((r) => !r.refTouret.trim());
      if (sansTouret) return toast(`Indiquez le n° de touret pour ${sansTouret.nom || sansTouret.ref}`, 'error');
    }
    setSaving(true);
    // Métrage de début de câble à conserver : la marque de début en mode métrage,
    // sinon le repère éventuellement saisi en mode direct.
    const payload = toReceive.map((r) => ({
      ...r,
      metrageDebut: r.metrMode === 'metrage'
        ? (r.mDebut !== '' ? parseInt(r.mDebut) : null)
        : (r.repereDebut !== '' ? parseInt(r.repereDebut) : null),
    }));
    const res = await receptionCommande(commande, payload, userId);
    setSaving(false);
    if (res.ok) { toast(res.statut === 'recu_total' ? '✓ Commande entièrement reçue' : '✓ Réception enregistrée', 'success'); onDone(); }
    else toast('Erreur lors de la réception', 'error');
  }

  return (
    <Layout brandTitle="Réception" brandSub="Administration">
      <div style={{ padding: '16px 20px', paddingBottom: 160 }}>
        <button onClick={onCancel} style={backBtn}>← Détail</button>
        <h1 style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', margin: '12px 0 4px' }}>Réceptionner</h1>
        <p style={{ color: 'var(--ink-3)', fontSize: 14, marginBottom: 16 }}>
          <span className="mono">{commande.numero}</span> — saisissez les quantités reçues{isCable ? ' et les n° de touret' : ''}.
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
          {receptions.map((r) => {
            const depasse = r.qtyAjout > r.reste && r.reste >= 0;
            return (
              <div key={r.ligneId} style={{ ...card, flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                      {r.nom || <span className="mono">{refLabel(r.ref)}</span>}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600, marginTop: 2, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      {r.nom && refLabel(r.ref) && <span className="mono">{refLabel(r.ref)}</span>}
                      {r.nom && refLabel(r.ref) && <span>·</span>}
                      <span>Reste à recevoir : {r.reste} {unite}</span>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>Reçu ({unite})</div>
                    {isCable && r.metrMode === 'metrage' ? (
                      <div style={{ width: 90, padding: '10px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius-sm)', fontWeight: 800, textAlign: 'center', background: 'var(--bg)', color: 'var(--ink-3)' }}>{r.qtyAjout}</div>
                    ) : (
                      <input type="number" min="0" value={r.qtyAjout} onChange={(e) => setField(r.ligneId, 'qtyAjout', e.target.value)} style={{ width: 90, padding: '10px', border: `1.5px solid ${depasse ? 'var(--amber)' : 'var(--line)'}`, borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontWeight: 700, textAlign: 'center' }} />
                    )}
                  </div>
                </div>

                {depasse && (
                  <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--amber-dark, #B45309)', background: 'var(--amber-light, #FEF3C7)', padding: '6px 10px', borderRadius: 'var(--radius-sm)' }}>
                    ⚠ Au-delà du commandé (+{r.qtyAjout - r.reste} {unite})
                  </div>
                )}

                {isCable && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px dashed var(--line)', paddingTop: 10 }}>
                    {/* Mode de saisie de la longueur */}
                    <div style={{ display: 'flex', gap: 6, maxWidth: 340 }}>
                      {[['direct', '📏 Longueur directe'], ['metrage', '🏷️ Par métrage']].map(([id, lbl]) => (
                        <button key={id} type="button" onClick={() => setField(r.ligneId, 'metrMode', id)} style={{
                          flex: 1, padding: '6px 8px', fontSize: 11, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                          background: r.metrMode === id ? 'var(--orange)' : 'white',
                          color: r.metrMode === id ? 'white' : 'var(--ink-3)',
                          border: `1.5px solid ${r.metrMode === id ? 'var(--orange)' : 'var(--line)'}`,
                          borderRadius: 'var(--radius-sm)',
                        }}>{lbl}</button>
                      ))}
                    </div>

                    {r.metrMode === 'metrage' ? (
                      <div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                          <div>
                            <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>Métrage début</div>
                            <input type="number" value={r.mDebut} onChange={(e) => setMetrage(r.ligneId, 'mDebut', e.target.value)} placeholder="ex: 17850" style={{ width: 110, padding: '9px 12px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontWeight: 600, fontSize: 13 }} />
                          </div>
                          <div>
                            <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>Métrage fin</div>
                            <input type="number" value={r.mFin} onChange={(e) => setMetrage(r.ligneId, 'mFin', e.target.value)} placeholder="ex: 17550" style={{ width: 110, padding: '9px 12px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontWeight: 600, fontSize: 13 }} />
                          </div>
                          <div style={{ padding: '9px 12px', background: 'white', border: '1.5px solid var(--orange)', borderRadius: 'var(--radius-sm)', fontWeight: 800, fontSize: 13, color: 'var(--orange-dark)' }}>
                            = {(r.mDebut !== '' && r.mFin !== '') ? `${r.qtyAjout} m` : '— m'}
                          </div>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 600, marginTop: 6 }}>Le métrage de début ({r.mDebut || '—'}) est conservé sur le touret.</div>
                      </div>
                    ) : (
                      <div>
                        <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>Métrage début <span style={{ textTransform: 'none', color: 'var(--ink-4)', fontWeight: 600 }}>(repère, optionnel)</span></div>
                        <input type="number" value={r.repereDebut} onChange={(e) => setField(r.ligneId, 'repereDebut', e.target.value)} placeholder="ex: 17850" style={{ width: 140, padding: '9px 12px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontWeight: 600, fontSize: 13 }} />
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ flex: '1 1 140px' }}>
                        <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>N° de touret</div>
                        <input type="text" value={r.refTouret} onChange={(e) => setField(r.ligneId, 'refTouret', e.target.value)} placeholder="Ex : T-12345" style={{ width: '100%', padding: '9px 12px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontWeight: 600, fontSize: 13 }} />
                      </div>
                      <div style={{ flex: '1 1 140px' }}>
                        <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>Emplacement (optionnel)</div>
                        <input type="text" value={r.emplacement} onChange={(e) => setField(r.ligneId, 'emplacement', e.target.value)} placeholder="Ex : Zone A1" style={{ width: '100%', padding: '9px 12px', border: '1.5px solid var(--line)', borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontWeight: 600, fontSize: 13 }} />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Barre d'action sticky en bas */}
      <div
        className="action-bar-bottom"
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          background: 'rgba(255,255,255,0.98)',
          backdropFilter: 'blur(8px)',
          borderTop: '1px solid var(--line)',
          padding: '12px 20px',
          paddingBottom: 'calc(12px + env(safe-area-inset-bottom))',
          zIndex: 45,
          boxShadow: '0 -4px 16px rgba(0,0,0,0.05)',
        }}
      >
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', gap: 10 }}>
          <Button variant="secondary" onClick={onCancel} disabled={saving} style={{ flex: 1 }}>Annuler</Button>
          <Button onClick={submit} disabled={saving} style={{ flex: 2 }}>{saving ? 'Enregistrement...' : 'Valider la réception'}</Button>
        </div>
      </div>
    </Layout>
  );
}

function CreateForm({ service, magasin, userId, initialType = 'conso', prefillRefs = null, onCancel, onDone, toast }) {
  const [type, setType] = useState(initialType);
  const [numero, setNumero] = useState('');
  const [available, setAvailable] = useState([]);
  const [lignes, setLignes] = useState([]);
  const [saving, setSaving] = useState(false);
  const [catFilter, setCatFilter] = useState('all'); // 'all' | 'fibre' | 'cuivre' (mode câble uniquement)
  const [search, setSearch] = useState('');
  const prefillDone = useRef(false);

  useEffect(() => { fetchArticlesForScope(service, magasin, type).then(setAvailable); setLignes([]); setCatFilter('all'); setSearch(''); }, [service, magasin, type]);

  // Pré-remplissage depuis les « commandes conseillées » : ajoute les articles une fois la liste chargée
  useEffect(() => {
    if (!prefillRefs || prefillDone.current || available.length === 0) return;
    // On construit les lignes à partir des réfs conseillées (qui portent déjà nom + prix),
    // en complétant depuis la liste chargée quand elle les contient. Ainsi le pré-remplissage
    // n'échoue plus silencieusement si une réf n'est pas (encore) dans `available`.
    const toAdd = prefillRefs
      .filter((r) => r.ref != null && r.ref !== '')
      .map((r) => {
        const a = available.find((x) => x.ref === r.ref);
        return { ref: r.ref, nom: a?.nom ?? r.nom ?? null, prix_ht: a?.prix_ht ?? r.prix_ht ?? 0, refDisplay: a?.refDisplay ?? r.refDisplay ?? null, qty_commandee: '' };
      });
    if (toAdd.length) { setLignes(toAdd); prefillDone.current = true; }
  }, [available, prefillRefs]);

  function addLigne(ref, nom, prix_ht, refDisplay) { if (lignes.some((l) => l.ref === ref)) return; setLignes((l) => [...l, { ref, nom, prix_ht: prix_ht || 0, refDisplay: refDisplay ?? ref, qty_commandee: '' }]); }
  function setQty(ref, qty) { setLignes((l) => l.map((x) => (x.ref === ref ? { ...x, qty_commandee: qty === '' ? '' : Math.max(1, parseInt(qty) || 1) } : x))); }
  function removeLigne(ref) { setLignes((l) => l.filter((x) => x.ref !== ref)); }

  async function submit() {
    if (!numero.trim()) return toast('Numéro de commande requis', 'error');
    if (!lignes.length) return toast('Ajoutez au moins une ligne', 'error');
    const sansQty = lignes.find((l) => !l.qty_commandee || parseInt(l.qty_commandee) < 1);
    if (sansQty) return toast(`Indiquez la quantité pour ${sansQty.nom || sansQty.ref}`, 'error');
    setSaving(true);
    const cleanLignes = lignes.map((l) => ({ ...l, qty_commandee: parseInt(l.qty_commandee) }));
    const res = await createCommande({ numero: numero.trim(), type, service, magasin, lignes: cleanLignes, userId });
    setSaving(false);
    if (res.ok) { toast(`✓ Commande ${numero} créée`, 'success'); onDone(); }
    else toast('Erreur : ' + res.error, 'error');
  }

  const notAdded = available.filter((a) => {
    if (lignes.some((l) => l.ref === a.ref)) return false;
    if (type === 'cable' && catFilter !== 'all' && a.categorie !== catFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase().trim();
      const text = `${refLabel(a.refDisplay ?? a.ref)} ${a.nom || ''}`.toLowerCase();
      if (!text.includes(q)) return false;
    }
    return true;
  });
  const catCounts = {
    all: available.filter((a) => !lignes.some((l) => l.ref === a.ref)).length,
    fibre: available.filter((a) => a.categorie === 'fibre' && !lignes.some((l) => l.ref === a.ref)).length,
    cuivre: available.filter((a) => a.categorie === 'cuivre' && !lignes.some((l) => l.ref === a.ref)).length,
  };
  const totalEstime = lignes.reduce((s, l) => s + (parseInt(l.qty_commandee) || 0) * (l.prix_ht || 0), 0);
  const canSubmit = numero.trim() && lignes.length > 0 && !saving;

  return (
    <Layout brandTitle="Nouvelle commande" brandSub="Administration">
      <div style={{ padding: '16px 20px', paddingBottom: 160 }}>
        <button onClick={onCancel} style={backBtn}>← Commandes</button>
        <h1 style={{ fontSize: 26, fontWeight: 800, letterSpacing: '-0.02em', margin: '12px 0 4px' }}>Nouvelle commande</h1>
        <p style={{ color: 'var(--ink-3)', fontSize: 14, marginBottom: 16 }}>{getServiceInfo(service).nom} · {getMagasinInfo(magasin).nom}</p>

        <div style={{ marginBottom: 16 }}>
          <div style={fieldLabel}>Numéro de commande <span style={{ color: 'var(--red)' }}>*</span></div>
          <input
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            placeholder="Ex: FM2600045"
            autoFocus
            className="mono"
            style={{ width: '100%', padding: 12, border: '1.5px solid var(--line)', borderRadius: 'var(--radius)', background: 'white', fontFamily: 'JetBrains Mono, monospace', fontSize: 15, fontWeight: 700, color: 'var(--ink)', outline: 'none', letterSpacing: '0.02em' }}
          />
        </div>

        <div style={{ marginBottom: 16 }}>
          <div style={fieldLabel}>Type de commande</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {[['conso', '📦 Consommables'], ['cable', '🔌 Câbles']].map(([id, label]) => (
              <button key={id} onClick={() => setType(id)} style={{ flex: 1, padding: '12px', border: `1.5px solid ${type === id ? 'var(--orange)' : 'var(--line)'}`, background: type === id ? 'var(--orange-light)' : 'white', color: type === id ? 'var(--orange-dark)' : 'var(--ink)', borderRadius: 'var(--radius)', fontWeight: 700, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' }}>{label}</button>
            ))}
          </div>
        </div>

        {lignes.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={fieldLabel}>Lignes ({lignes.length})</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {lignes.map((l) => {
                const sousTotal = (parseInt(l.qty_commandee) || 0) * (l.prix_ht || 0);
                return (
                  <div key={l.ref} style={card}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{l.nom || refLabel(l.refDisplay ?? l.ref)}</div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600 }}>
                        {refLabel(l.refDisplay ?? l.ref)}{refLabel(l.refDisplay ?? l.ref) && l.prix_ht > 0 ? ' · ' : ''}{l.prix_ht > 0 && `${fmtPrice(l.prix_ht)}${type === 'cable' ? '/m' : '/u'}`}
                      </div>
                    </div>
                    <input type="number" min="1" placeholder="Qté" value={l.qty_commandee} onChange={(e) => setQty(l.ref, e.target.value)} style={{ width: 70, padding: '8px', border: `1.5px solid ${l.qty_commandee ? 'var(--line)' : 'var(--orange)'}`, borderRadius: 'var(--radius-sm)', fontFamily: 'inherit', fontWeight: 700, textAlign: 'center' }} />
                    {sousTotal > 0 && (
                      <span className="mono" style={{ fontSize: 13, fontWeight: 800, color: 'var(--green)', minWidth: 70, textAlign: 'right' }}>
                        {fmtPrice(sousTotal)}
                      </span>
                    )}
                    <button onClick={() => removeLigne(l.ref)} style={{ background: 'var(--red-light)', color: 'var(--red)', border: 'none', borderRadius: '100px', width: 32, height: 32, cursor: 'pointer', fontWeight: 800 }}>×</button>
                  </div>
                );
              })}
            </div>

            {/* Total estimé */}
            {(() => {
              const total = lignes.reduce((s, l) => s + (parseInt(l.qty_commandee) || 0) * (l.prix_ht || 0), 0);
              if (total === 0) return null;
              return (
                <div style={{ marginTop: 10, padding: '12px 16px', background: 'var(--green-light)', border: '1.5px solid #B0E5D0', borderRadius: 'var(--radius)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontWeight: 700, fontSize: 13, color: 'var(--green)' }}>💰 Coût total estimé HT</span>
                  <span className="mono" style={{ fontWeight: 800, fontSize: 18, color: 'var(--green)' }}>{fmtPrice(total)}</span>
                </div>
              );
            })()}
          </div>
        )}

        <div style={{ marginBottom: 16 }}>
          <div style={fieldLabel}>Ajouter un article</div>

          {/* Barre de recherche */}
          <input
            placeholder="🔍 Rechercher par référence ou nom..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: '100%', padding: '10px 14px', border: '1.5px solid var(--line)', borderRadius: '100px', fontFamily: 'inherit', fontSize: 13, fontWeight: 600, outline: 'none', marginBottom: 12 }}
          />

          {/* Filtre catégorie en mode câble */}
          {type === 'cable' && (
            <div style={{ display: 'flex', gap: 6, marginBottom: 12, overflowX: 'auto' }} className="no-scrollbar">
              {[
                { id: 'all', label: 'Tous', count: catCounts.all, color: 'var(--ink)' },
                { id: 'fibre', label: '🟢 Fibre', count: catCounts.fibre, color: 'var(--green)' },
                { id: 'cuivre', label: '🟠 Cuivre', count: catCounts.cuivre, color: '#D97706' },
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
                      padding: '7px 13px',
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      fontFamily: 'inherit',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {f.label}
                    <span style={{ background: active ? 'rgba(255,255,255,0.25)' : 'var(--bg)', color: active ? 'white' : 'var(--ink-4)', padding: '1px 6px', borderRadius: '100px', fontSize: 10, fontWeight: 800 }}>
                      {f.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {notAdded.length === 0 ? <p style={{ fontSize: 13, color: 'var(--ink-4)', fontWeight: 600 }}>Tous les articles sont ajoutés (ou aucun dans ce périmètre).</p> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {notAdded.map((a) => (
                <button key={a.ref} onClick={() => addLigne(a.ref, a.nom, a.prix_ht, a.refDisplay)} style={{ ...card, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', width: '100%' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{a.nom || refLabel(a.refDisplay ?? a.ref)}</div>
                    <div className="mono" style={{ fontSize: 12, color: 'var(--ink-4)', fontWeight: 600 }}>
                      {refLabel(a.refDisplay ?? a.ref)}{refLabel(a.refDisplay ?? a.ref) && a.prix_ht > 0 ? ' · ' : ''}{a.prix_ht > 0 && `${fmtPrice(a.prix_ht)}${type === 'cable' ? '/m' : '/u'}`}
                    </div>
                  </div>
                  <span style={{ color: 'var(--orange)', fontWeight: 800 }}>+ Ajouter</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Barre d'action sticky en bas */}
      <div
        className="action-bar-bottom"
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          background: 'rgba(255,255,255,0.98)',
          backdropFilter: 'blur(8px)',
          borderTop: '1px solid var(--line)',
          padding: '12px 20px',
          paddingBottom: 'calc(12px + env(safe-area-inset-bottom))',
          zIndex: 45,
          boxShadow: '0 -4px 16px rgba(0,0,0,0.05)',
        }}
      >
        <div style={{ maxWidth: 1200, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 10 }}>
          {/* Indicateur synthétique */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--ink-4)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              {lignes.length === 0 ? 'Aucune ligne' : `${lignes.length} ligne${lignes.length > 1 ? 's' : ''}`}
            </div>
            {totalEstime > 0 && (
              <div className="mono" style={{ fontSize: 16, fontWeight: 800, color: 'var(--green)', lineHeight: 1.1 }}>
                {fmtPrice(totalEstime)}
              </div>
            )}
          </div>
          <Button variant="secondary" onClick={onCancel} disabled={saving}>Annuler</Button>
          <Button onClick={submit} disabled={!canSubmit}>
            {saving ? 'Création...' : 'Créer la commande'}
          </Button>
        </div>
      </div>
    </Layout>
  );
}

const backBtn = { background: 'none', border: 'none', color: 'var(--ink-3)', fontWeight: 600, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', padding: 0 };
const card = { display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', background: 'white', border: '1.5px solid var(--line)', borderRadius: 'var(--radius)' };
const fieldLabel = { fontSize: 11, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-3)', marginBottom: 8 };

function Info({ label, value }) {
  return (
    <div>
      <div style={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--ink-4)' }}>{label}</div>
      <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>{value}</div>
    </div>
  );
}
