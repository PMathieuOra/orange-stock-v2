import { supabase } from '../lib/supabase';

// Tous les membres actifs rattachés à un magasin (pour choisir un destinataire).
// Le composant filtre ensuite selon le rôle de l'expéditeur.
export async function fetchMagasinMembers(magasinId) {
  if (!magasinId) return [];
  const { data, error } = await supabase
    .from('users')
    .select('id, prenom, nom_initiale, role, avatar_couleur, users_magasins!inner(magasin_id)')
    .eq('actif', true)
    .eq('users_magasins.magasin_id', magasinId)
    .order('prenom');
  if (error) return [];
  return data || [];
}

// Carte id -> infos utilisateur (pour afficher les noms/avatars dans les fils)
export async function fetchUsersMap() {
  const { data, error } = await supabase
    .from('users')
    .select('id, prenom, nom_initiale, avatar_couleur, role');
  if (error) return {};
  const map = {};
  (data || []).forEach((u) => { map[u.id] = u; });
  return map;
}

// Tous les messages d'un magasin impliquant l'utilisateur (envoyés OU reçus)
export async function fetchMessagesForMagasin(userId, magasinId) {
  if (!userId || !magasinId) return [];
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('magasin_id', magasinId)
    .or(`expediteur_id.eq.${userId},destinataire_id.eq.${userId}`)
    .order('date_envoi', { ascending: true });
  if (error) return [];
  return data || [];
}

// Envoie un message
export async function sendMessage({ magasinId, expediteurId, destinataireId, contenu }) {
  const txt = (contenu || '').trim();
  if (!txt) return { ok: false, error: 'Message vide' };
  if (!destinataireId) return { ok: false, error: 'Destinataire manquant' };
  const { data, error } = await supabase
    .from('messages')
    .insert({ magasin_id: magasinId, expediteur_id: expediteurId, destinataire_id: destinataireId, contenu: txt })
    .select()
    .single();
  return { ok: !error, data, error: error?.message };
}

// Marque comme lus les messages d'un fil reçus par l'utilisateur
export async function markThreadRead(userId, otherId, magasinId) {
  const { error } = await supabase
    .from('messages')
    .update({ lu: true })
    .eq('magasin_id', magasinId)
    .eq('destinataire_id', userId)
    .eq('expediteur_id', otherId)
    .eq('lu', false);
  return { ok: !error, error: error?.message };
}

// Nombre de messages non lus reçus par l'utilisateur (tous magasins), + répartition par magasin
export async function fetchUnread(userId) {
  if (!userId) return { total: 0, byMagasin: {} };
  const { data, error } = await supabase
    .from('messages')
    .select('magasin_id')
    .eq('destinataire_id', userId)
    .eq('lu', false);
  if (error) return { total: 0, byMagasin: {} };
  const byMagasin = {};
  (data || []).forEach((m) => { byMagasin[m.magasin_id] = (byMagasin[m.magasin_id] || 0) + 1; });
  return { total: (data || []).length, byMagasin };
}
