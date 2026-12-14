import { supabase } from '../lib/supabase';

// Carte id -> infos utilisateur (pour afficher les noms/avatars + connaître les rôles)
export async function fetchUsersMap() {
  const { data, error } = await supabase
    .from('users')
    .select('id, prenom, nom_initiale, avatar_couleur, role');
  if (error) return {};
  const map = {};
  (data || []).forEach((u) => { map[u.id] = u; });
  return map;
}

// ======================= CÔTÉ UTILISATEUR (bulle) =======================

// Fil de l'utilisateur pour un magasin : ses messages aux admins + les réponses reçues
export async function fetchMyThread(userId, magasinId) {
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

// L'utilisateur écrit aux admins du magasin (destinataire_id = NULL)
export async function sendToMagasinAdmins({ magasinId, expediteurId, contenu }) {
  const txt = (contenu || '').trim();
  if (!txt) return { ok: false, error: 'Message vide' };
  if (!magasinId) return { ok: false, error: 'Magasin manquant' };
  const { data, error } = await supabase
    .from('messages')
    .insert({ magasin_id: magasinId, expediteur_id: expediteurId, destinataire_id: null, contenu: txt })
    .select()
    .single();
  return { ok: !error, data, error: error?.message };
}

// Marque comme lues les réponses reçues par l'utilisateur dans un magasin
export async function markMyThreadRead(userId, magasinId) {
  const { error } = await supabase
    .from('messages')
    .update({ lu: true })
    .eq('magasin_id', magasinId)
    .eq('destinataire_id', userId)
    .eq('lu', false);
  return { ok: !error, error: error?.message };
}

// Nombre de réponses non lues reçues par l'utilisateur (tous magasins) + par magasin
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

// ======================= CÔTÉ ADMIN (onglet Admin) =======================

// Tous les messages des magasins gérés par l'admin
export async function fetchAdminMessages(magasinIds) {
  if (!magasinIds || magasinIds.length === 0) return [];
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .in('magasin_id', magasinIds)
    .order('date_envoi', { ascending: true });
  if (error) return [];
  return data || [];
}

// Réponse d'un admin à un utilisateur précis
export async function replyToUser({ magasinId, adminId, clientId, contenu }) {
  const txt = (contenu || '').trim();
  if (!txt) return { ok: false, error: 'Message vide' };
  if (!clientId) return { ok: false, error: 'Destinataire manquant' };
  const { data, error } = await supabase
    .from('messages')
    .insert({ magasin_id: magasinId, expediteur_id: adminId, destinataire_id: clientId, contenu: txt })
    .select()
    .single();
  return { ok: !error, data, error: error?.message };
}

// Marque comme lus les messages d'un utilisateur adressés aux admins d'un magasin
export async function markClientThreadRead(magasinId, clientId) {
  const { error } = await supabase
    .from('messages')
    .update({ lu: true })
    .eq('magasin_id', magasinId)
    .eq('expediteur_id', clientId)
    .is('destinataire_id', null)
    .eq('lu', false);
  return { ok: !error, error: error?.message };
}

// Nombre de réclamations non lues (messages aux admins) sur les magasins gérés
export async function fetchAdminUnread(magasinIds) {
  if (!magasinIds || magasinIds.length === 0) return 0;
  const { data, error } = await supabase
    .from('messages')
    .select('id')
    .in('magasin_id', magasinIds)
    .is('destinataire_id', null)
    .eq('lu', false);
  if (error) return 0;
  return (data || []).length;
}
