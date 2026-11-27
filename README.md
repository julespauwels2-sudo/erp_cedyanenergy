# QG de Yann (Cedyan Energy / ENR Pose)

Outil interne de Yann, séparé du site public. Même base Supabase que le site (projet « Cedyanenergy »).

- `index.html` : le magasin en 3D, branché sur les vraies données (devis, ventes, Kbis, catalogue, demandes de pose).
- `devis.html` : la gestion des devis (même fichier que sur le site cedyan-energy.net).
- `agenda.html` : l'agenda de Yann (rendez-vous, tâches, et automatiquement les interventions SAV, visites et poses).
- `terrain.html` : l'application des techniciens SAV et des poseurs (leurs interventions, leurs chantiers, rien d'autre), et la gestion de l'équipe terrain pour le bureau.
- `chantiers.html` : les chantiers ENR Pose (visite technique sur téléphone, matériel calculé et réservé, démarches, pose, mise en service et dossier client).
- `sav.html` : le SAV ENR Pose (demandes triées par priorité, pré-diagnostic, planification, intervention sur téléphone avec signature, installations et QR codes).
- `stock.html` : le stock commun Cedyan + ENR Pose (réel, réservé, disponible), la réception par photo du bon de livraison et les commandes fournisseurs préparées.
- `paiements.html` : qui doit de l'argent (factures Cedyan et ENR Pose venues de Dolibarr), rappel par e-mail en un clic, état de la connexion Dolibarr.
- `dolibarr.js` : petit outil partagé pour parler à Dolibarr (via la fonction serveur `dolibarr`, la clé ne quitte jamais le serveur).
- Écran « Ma journée » : s'ouvre tout seul le premier passage de la journée sur le QG (bouton ☀️ pour le rouvrir).
- Connexion : mêmes accès que le tableau de bord du site (e-mail + mot de passe).

## Dolibarr
- Fonction serveur `supabase/functions/dolibarr` : stock (toutes les heures), devis recopiés avec la même référence (champ « Réf. client »), factures d'acompte et de solde des chantiers, factures SAV, impayés (chaque matin).
- Cedyan Energy = matériel, ENR Pose = main-d'œuvre (chantiers, SAV, devis avec pose). Entités réglées dans `reglages` > `dolibarr`.
- Secrets Supabase acceptés : `DOLIBARR_API_URL` + `DOLIBARR_API_KEY` (ou `DOLIBARR_CEDYAN_URL` + `DOLIBARR_CEDYAN_CLE`).
- Le dossier `supabase/` n'est pas publié sur Vercel (`.vercelignore`).
