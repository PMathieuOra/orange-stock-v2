import { supabase } from '../lib/supabase';

// Détecte un id interne (uuid) utilisé comme référence de câble sans EAN
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Génère le prochain numéro de commande via la fonction SQL
export async function genNumeroCommande() {
  const { data, error } = await supabase.rpc('generer_numero_commande');
  if (error) {
    // Fallback : génération côté client si la RPC échoue
    const year = new Date().getFullYear().toString().slice(-2);
    return `FM${year}${String(Math.floor(Math.random() * 99999)).padStart(5, '0')}`;
  }
  return data;
}

// Récupère les articles disponibles pour un scope (pour les lignes de commande)
export async function fetchArticlesForScope(service, magasin, type) {
  if (type === 'cable') {
    const { data } = await supabase
      .from('types_cable')
      .select('id, ref_type, nom, categorie, prix_ht')
      .eq('service_id', service)
      .eq('magasin_id', magasin)
      .eq('actif', true)
      .order('nom');
    // Clé de commande : EAN si présent, sinon l'id interne du type (câbles suivis au touret).
    return (data || []).map((c) => ({
      ref: c.ref_type || c.id,
      refDisplay: c.ref_type || null,
      nom: c.nom,
      prix_ht: c.prix_ht || 0,
      categorie: c.categorie,
    }));
  }
  const { data } = await supabase
    .from('articles_conso')
    .select('ref, nom, prix_ht')
    .eq('service_id', service)
    .eq('magasin_id', magasin)
    .eq('actif', true)
    .order('nom');
  return (data || []).map((c) => ({ ...c, prix_ht: c.prix_ht || 0 }));
}

// Crée une commande + ses lignes
export async function createCommande({ numero, type, service, magasin, lignes, userId, dateCreation }) {
  const { data: cmd, error: e1 } = await supabase
    .from('commandes')
    .insert({
      numero,
      type,
      service_id: service,
      magasin_id: magasin,
      statut: 'en_cours',
      date_creation: dateCreation || new Date().toISOString().slice(0, 10),
      cree_par: userId,
    })
    .select()
    .single();
  if (e1) return { ok: false, error: e1.message };

  const lignesPayload = lignes.map((l) => ({
    commande_id: cmd.id,
    ref: l.ref,
    qty_commandee: l.qty_commandee,
    qty_recue: 0,
  }));
  const { error: e2 } = await supabase.from('commande_lignes').insert(lignesPayload);
  if (e2) return { ok: false, error: e2.message };

  return { ok: true, commande: cmd };
}

// Met à jour les lignes d'une commande (édition)
export async function updateCommandeLignes(commandeId, lignes) {
  // Supprime les anciennes lignes et réinsère (simple et robuste pour la démo)
  await supabase.from('commande_lignes').delete().eq('commande_id', commandeId);
  const payload = lignes.map((l) => ({
    commande_id: commandeId,
    ref: l.ref,
    qty_commandee: l.qty_commandee,
    qty_recue: l.qty_recue || 0,
  }));
  const { error } = await supabase.from('commande_lignes').insert(payload);
  return { ok: !error, error: error?.message };
}

// Réception : met à jour qty_recue, le statut, et logue dans mouvements + incrémente le stock conso
export async function receptionCommande(commande, receptions, userId) {
  // receptions = [{ ligneId, ref, qtyAjout, refTouret?, emplacement? }]
  // (refTouret/emplacement : uniquement pour les commandes de type câble)
  // 1. Mettre à jour chaque ligne
  for (const r of receptions) {
    if (r.qtyAjout <= 0) continue;
    const ligne = commande.commande_lignes.find((l) => l.id === r.ligneId);
    if (!ligne) continue;
    const nouvelleQtyRecue = ligne.qty_recue + r.qtyAjout;
    await supabase
      .from('commande_lignes')
      .update({ qty_recue: nouvelleQtyRecue })
      .eq('id', r.ligneId);

    // 2. Logger le mouvement (entrée)
    const noteTouret = (commande.type === 'cable' && r.refTouret) ? ` · Touret ${r.refTouret}` : '';
    await supabase.from('mouvements').insert({
      type: 'entree',
      service_id: commande.service_id,
      magasin_id: commande.magasin_id,
      ref: r.ref,
      nom: `Réception ${commande.numero}${noteTouret}`,
      qty: r.qtyAjout,
      user_id: userId,
      commande_numero: commande.numero,
    });

    // 3. Incrémenter le stock
    if (commande.type === 'conso') {
      const { data: art } = await supabase
        .from('articles_conso')
        .select('id, qty')
        .eq('ref', r.ref)
        .eq('service_id', commande.service_id)
        .eq('magasin_id', commande.magasin_id)
        .maybeSingle();
      if (art) {
        await supabase
          .from('articles_conso')
          .update({ qty: art.qty + r.qtyAjout })
          .eq('id', art.id);
      }
    } else {
      // Câble : créer un touret de la longueur reçue, rattaché au type de câble.
      // La ligne peut référencer le type par son EAN (ref_type) OU par son id interne
      // (câbles sans EAN). On résout les deux cas.
      let typeCable = null;
      const byRefType = await supabase
        .from('types_cable')
        .select('id')
        .eq('ref_type', r.ref)
        .eq('service_id', commande.service_id)
        .eq('magasin_id', commande.magasin_id)
        .maybeSingle();
      typeCable = byRefType.data;
      if (!typeCable && UUID_RE.test(String(r.ref))) {
        const byId = await supabase
          .from('types_cable')
          .select('id')
          .eq('id', r.ref)
          .eq('service_id', commande.service_id)
          .eq('magasin_id', commande.magasin_id)
          .maybeSingle();
        typeCable = byId.data;
      }
      if (typeCable) {
        const md = (r.metrageDebut !== null && r.metrageDebut !== undefined && r.metrageDebut !== '' && !isNaN(parseInt(r.metrageDebut)))
          ? parseInt(r.metrageDebut) : null;
        await supabase.from('tourets').insert({
          ref_touret: r.refTouret?.trim() || `R${commande.numero}-${Date.now().toString().slice(-5)}`,
          type_cable_id: typeCable.id,
          initiale: r.qtyAjout,
          restante: r.qtyAjout,
          emplacement: r.emplacement?.trim() || null,
          metrage_debut: md,
        });
      }
    }
  }

  // 4. Recalculer le statut global
  const { data: lignesAJour } = await supabase
    .from('commande_lignes')
    .select('*')
    .eq('commande_id', commande.id);
  const toutRecu = (lignesAJour || []).every((l) => l.qty_recue >= l.qty_commandee);
  const newStatut = toutRecu ? 'recu_total' : 'en_cours';
  await supabase
    .from('commandes')
    .update({
      statut: newStatut,
      date_reception: toutRecu ? new Date().toISOString().slice(0, 10) : null,
    })
    .eq('id', commande.id);

  return { ok: true, statut: newStatut };
}

// Clôture une commande même si tout n'a pas été reçu (reliquat abandonné).
// Les quantités déjà reçues restent comptabilisées (stock déjà incrémenté).
export async function cloturerCommande(commandeId) {
  const { error } = await supabase
    .from('commandes')
    .update({ statut: 'cloturee', date_reception: new Date().toISOString().slice(0, 10) })
    .eq('id', commandeId);
  return { ok: !error, error: error?.message };
}

// Archive une commande
export async function archiveCommande(commandeId) {
  const { error } = await supabase
    .from('commandes')
    .update({ statut: 'archivee' })
    .eq('id', commandeId);
  return { ok: !error, error: error?.message };
}

// Supprime une commande
export async function deleteCommande(commandeId) {
  const { error } = await supabase.from('commandes').delete().eq('id', commandeId);
  return { ok: !error, error: error?.message };
}
