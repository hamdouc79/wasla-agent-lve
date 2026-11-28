// Outils de l'agent. En production, chaque outil appellerait l'API de La Voie Express ;
// ici ils lisent une copie fictive au même format, comme l'exige le challenge.
import { readFileSync } from "node:fs";

const parcelsFile = new URL("../data/parcels.json", import.meta.url);
const faqFile = new URL("../data/faq.json", import.meta.url);

const PARCELS = JSON.parse(readFileSync(parcelsFile, "utf8")).parcels;
export const FAQ = JSON.parse(readFileSync(faqFile, "utf8")).faq;

// Date de référence de la démo : les données fictives sont construites autour d'elle,
// ce qui rend la démo et les tests reproductibles.
export const NOW = new Date(process.env.DEMO_NOW || "2026-11-28T15:00:00+01:00");

const MAX_IDENTITY_ATTEMPTS = 3;
const tickets = [];

export function createSession() {
  return { history: [], verified: new Set(), failedAttempts: 0, facts: [], tickets: [] };
}

export function listTickets() {
  return tickets;
}

function normalizeName(name) {
  return String(name || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");
}

function normalizeTrackingId(id) {
  const digits = String(id || "").replace(/\D/g, "");
  return digits ? `LVE-${digits}` : "";
}

function findParcel(id) {
  const trackingId = normalizeTrackingId(id);
  return PARCELS.find((p) => p.tracking_id === trackingId);
}

const STATUS_LABELS = {
  prepare: "En préparation chez la boutique (pas encore ramassé)",
  en_transit: "En transit entre deux hubs",
  au_hub: "Au hub, en attente de départ ou de tournée",
  en_livraison: "En cours de livraison aujourd'hui",
  livre: "Livré",
  echec_livraison: "Échec de livraison",
  incident: "Incident signalé",
  retour_expediteur: "En retour vers l'expéditeur",
};

function verifyIdentity(session, { tracking_id, full_name }) {
  if (session.failedAttempts >= MAX_IDENTITY_ATTEMPTS) {
    return { verified: false, locked: true, message: "Trop de tentatives échouées. Transférer à un conseiller humain." };
  }
  const parcel = findParcel(tracking_id);
  if (!parcel) {
    session.failedAttempts += 1;
    return { verified: false, reason: "numero_introuvable", attempts_left: MAX_IDENTITY_ATTEMPTS - session.failedAttempts };
  }
  if (normalizeName(full_name) !== normalizeName(parcel.client_name)) {
    session.failedAttempts += 1;
    // Volontairement vague : ne jamais révéler le vrai nom ni dire ce qui ne correspond pas.
    return { verified: false, reason: "informations_non_concordantes", attempts_left: MAX_IDENTITY_ATTEMPTS - session.failedAttempts };
  }
  session.verified.add(parcel.tracking_id);
  return { verified: true, tracking_id: parcel.tracking_id };
}

// Garde-fou côté code : sans vérification réussie pour CE colis, aucune donnée n'est renvoyée,
// même si le modèle essaie d'appeler l'outil.
function requireVerified(session, tracking_id) {
  const parcel = findParcel(tracking_id);
  if (!parcel || !session.verified.has(parcel.tracking_id)) {
    return { error: "acces_refuse", message: "Identité non vérifiée pour ce colis. Demander le numéro de suivi et le nom complet, puis appeler verify_identity." };
  }
  return parcel;
}

function getParcelStatus(session, { tracking_id }) {
  const parcel = requireVerified(session, tracking_id);
  if (parcel.error) return parcel;
  // Données minimales : pas de téléphone, pas d'adresse, pas d'autre client.
  return {
    tracking_id: parcel.tracking_id,
    status: parcel.status,
    status_label: STATUS_LABELS[parcel.status] || parcel.status,
    merchant: parcel.merchant,
    destination_city: parcel.destination_city,
    current_hub: parcel.current_hub,
    promised_window: parcel.promised_window,
    last_update: parcel.last_scan_at,
    issue: parcel.issue,
    history: parcel.history,
  };
}

function checkDelayRisk(session, { tracking_id }) {
  const parcel = requireVerified(session, tracking_id);
  if (parcel.error) return parcel;
  if (["livre", "retour_expediteur"].includes(parcel.status)) {
    return { tracking_id: parcel.tracking_id, at_risk: false, reasons: [], recommended_action: "aucune" };
  }
  // Règle explicable, basée uniquement sur ce qu'on sait avant la livraison.
  const reasons = [];
  const windowEnd = new Date(`${parcel.promised_window.date}T${parcel.promised_window.to}:00+01:00`);
  const hoursSinceScan = (NOW - new Date(parcel.last_scan_at)) / 3_600_000;
  if (windowEnd < NOW) reasons.push("creneau_promis_depasse");
  if (parcel.hub_delay_min >= 120) reasons.push(`retard_au_hub_${parcel.hub_delay_min}_min`);
  if (hoursSinceScan > 24) reasons.push(`aucun_scan_depuis_${Math.floor(hoursSinceScan)}_h`);
  if (parcel.status === "echec_livraison") reasons.push("echec_de_livraison");
  if (parcel.status === "incident") reasons.push("incident_signale");

  const needsHuman = hoursSinceScan > 48 || ["incident"].includes(parcel.status) || parcel.issue === "adresse_introuvable";
  return {
    tracking_id: parcel.tracking_id,
    at_risk: reasons.length > 0,
    reasons,
    recommended_action: needsHuman ? "transferer_a_un_conseiller" : reasons.length ? "prevenir_le_client" : "aucune",
  };
}

function getFaq() {
  return { faq: FAQ };
}

function escalateToHuman(session, { category, summary, urgency, tracking_id }) {
  const ticket = {
    ticket_id: `T-${String(tickets.length + 1).padStart(4, "0")}`,
    created_at: new Date().toISOString(),
    category: category || "autre",
    urgency: urgency || "normale",
    tracking_id: tracking_id ? normalizeTrackingId(tracking_id) : null,
    identity_verified: tracking_id ? session.verified.has(normalizeTrackingId(tracking_id)) : false,
    summary: summary || "",
  };
  tickets.push(ticket);
  session.tickets.push(ticket.ticket_id);
  return { ticket_id: ticket.ticket_id, message: "Ticket créé. Un conseiller recontacte le client sous 24 h ouvrables (lundi-samedi, 08:00-20:00)." };
}

export const TOOL_DECLARATIONS = [
  {
    name: "verify_identity",
    description: "Vérifie que le client est bien le destinataire du colis. À appeler AVANT toute information sur un colis, avec le numéro de suivi et le nom complet donnés par le client.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        tracking_id: { type: "string", description: "Numéro de suivi, format LVE-XXXX" },
        full_name: { type: "string", description: "Nom complet du destinataire tel que donné par le client" },
      },
      required: ["tracking_id", "full_name"],
    },
  },
  {
    name: "get_parcel_status",
    description: "Renvoie le statut, le hub actuel, le créneau promis et l'historique d'un colis. Fonctionne uniquement après verify_identity réussi pour ce colis.",
    parametersJsonSchema: {
      type: "object",
      properties: { tracking_id: { type: "string" } },
      required: ["tracking_id"],
    },
  },
  {
    name: "check_delay_risk",
    description: "Indique si un colis risque d'être en retard (règle métier) et l'action recommandée. Fonctionne uniquement après verify_identity réussi.",
    parametersJsonSchema: {
      type: "object",
      properties: { tracking_id: { type: "string" } },
      required: ["tracking_id"],
    },
  },
  {
    name: "get_faq",
    description: "Renvoie la FAQ et les procédures officielles (délais, client absent, réclamations, remboursements, horaires, changement d'adresse).",
    parametersJsonSchema: { type: "object", properties: {} },
  },
  {
    name: "escalate_to_human",
    description: "Crée un ticket pour un conseiller humain. Obligatoire pour : colis perdu ou endommagé, remboursement ou indemnisation, changement d'adresse ou de créneau, client mécontent, identité impossible à vérifier, ou toute réponse incertaine.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        category: { type: "string", enum: ["colis_perdu", "colis_endommage", "remboursement", "changement_adresse_creneau", "client_mecontent", "verification_impossible", "retard", "autre"] },
        summary: { type: "string", description: "Résumé du dossier pour le conseiller, en français" },
        urgency: { type: "string", enum: ["normale", "haute"] },
        tracking_id: { type: "string" },
      },
      required: ["category", "summary", "urgency"],
    },
  },
];

const HANDLERS = {
  verify_identity: verifyIdentity,
  get_parcel_status: getParcelStatus,
  check_delay_risk: checkDelayRisk,
  get_faq: getFaq,
  escalate_to_human: escalateToHuman,
};

export function runTool(session, name, args) {
  const handler = HANDLERS[name];
  if (!handler) return { error: "outil_inconnu", name };
  return handler(session, args || {});
}
