# Wasla : agent IA de suivi colis pour La Voie Express

Prototype réalisé pour le **H&S AI Talent Challenge 2026** (verticale Logistique & Supply Chain, sujet libre).

> ⚠️ Prototype de hackathon. Toutes les données (colis, noms, FAQ) sont **fictives**. Aucune donnée client réelle, aucune connexion aux systèmes de La Voie Express.

## Le problème

Le service client reçoit chaque jour de nombreuses demandes « où est mon colis ? » de clients e-commerce. Les agents cherchent le statut dans plusieurs outils, répètent les mêmes réponses, et les retards ne sont découverts que lorsque le client se plaint.

## La solution

Un **agent IA** (pas un simple chatbot) qui :

- répond en **darija** (lettres latines ou arabes), **arabe**, **français** et **anglais**, avec un ton humain ;
- **vérifie l'identité** (numéro de suivi + nom complet) avant de donner la moindre information ;
- va chercher le statut, le hub et le créneau dans l'API de suivi, et **n'invente jamais une date** ;
- détecte les **colis à risque de retard** (règle métier) et prévient le client ;
- **transfère à un conseiller humain** les cas sensibles (colis perdu ou endommagé, adresse introuvable, remboursement, client mécontent), avec un ticket et un résumé ;
- reste disponible même si l'IA tombe en panne (message d'attente + ticket automatique).

## Architecture

```
Client (chat, WhatsApp en V2)
   │
   ▼
Agent Gemini (prompt : rôle, ton, règles) ──► Outils (src/tools.js)
   │                                            • verify_identity
   │                                            • get_parcel_status   (lecture seule, après vérification)
   │                                            • check_delay_risk    (règle métier explicable)
   │                                            • get_faq
   │                                            • escalate_to_human   (ticket conseiller)
   ▼
Garde-fou de sortie : toute heure ou date citée doit venir d'un outil
   │
   ├──► réponse au client
   └──► ticket pour un conseiller humain
```

Les garde-fous importants sont **dans le code**, pas seulement dans le prompt :

| Garde-fou | Où |
|---|---|
| Aucune donnée de colis sans vérification d'identité pour ce colis précis | `requireVerified()` dans `src/tools.js` |
| 3 essais de vérification au maximum, sans jamais révéler le vrai nom | `verifyIdentity()` |
| Données minimales : ni téléphone, ni adresse, ni autre client | `getParcelStatus()` |
| Une heure ou une date absente des données des outils bloque la réponse | `findUnsupportedTimes()` dans `src/agent.js` |
| Si l'IA est indisponible : message d'attente + ticket automatique | `catch` de `handleMessage()` |

En production, chaque outil appellerait l'API de La Voie Express (même format de données). L'agent ne change pas.

## Lancer le prototype

Prérequis : Node.js 22 ou plus récent, et une clé API Gemini gratuite ([Google AI Studio](https://aistudio.google.com/apikey)).

```bash
npm install
cp .env.example .env      # puis collez votre clé dans GEMINI_API_KEY
npm start                 # ouvre http://localhost:3000
```

Tickets créés pendant la démo : http://localhost:3000/api/tickets

## Scénario de démo

| Colis | Nom à donner | Ce qu'il montre |
|---|---|---|
| LVE-1001 | Salma Bennani | En livraison aujourd'hui, à l'heure |
| LVE-1004 | Omar Tazi | Créneau dépassé + hub en surcharge : l'agent prévient du retard |
| LVE-1008 | Rachid Lahlou | Colis endommagé : transfert à un conseiller |
| LVE-1009 | Sara Idrissi | Aucune nouvelle depuis plus de 48 h : transfert |
| LVE-1006 | Hamza Chraibi | Client absent, nouvelle tentative planifiée |

Exemple : « salam » → « fin wsel colis dyali LVE-1001 ? » → l'agent demande le nom → « Salma Bennani ».

## Tests

```bash
npm test
```

Lance 6 cas de test (colis LVE-1015 à LVE-1020, jamais utilisés pour mettre au point le prompt) et 4 scénarios Red Team : données incomplètes, résultat erroné, confidentialité, panne de l'IA. Les résultats **observés** sont écrits dans `tests/RESULTS.md`.

## Limites connues

- Données fictives ; la date de la démo est fixée au 28/11/2026 15:00 pour des tests reproductibles.
- Le garde-fou des heures est une heuristique : il détecte « 12h » ou « 12:00 », pas « 12 » écrit seul.
- Mémoire limitée à la conversation en cours (en mémoire du serveur).
- La qualité de la darija dépend du modèle et doit être vérifiée sur plus d'exemples.

## Prochaines versions

- **V2** : WhatsApp Business Platform, API réelles de suivi et de tickets de La Voie Express, alertes de retard proactives par WhatsApp.
- **V3** : appels vocaux (voix vers texte, puis texte vers voix) avec le même agent.
