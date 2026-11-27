---
name: restapi
description: Méthode complète pour concevoir, coder, sécuriser, tester et déployer une API REST, tirée du projet MadaPay (API mobile money en Node.js/Express, PostgreSQL, Docker) - contrat OpenAPI d'abord, erreurs RFC 9457, validation par champ, pagination, JWT avec rôles et propriété, idempotence, ETag et If-Match, limitation de débit, concurrence avec verrous SQL, tests unitaires et de conformité, Docker Compose, test de charge. Utilise ce skill dès qu'on te demande de créer, d'étendre, de corriger ou de relire une API REST ou un back-end HTTP (Express, Spring Boot, FastAPI ou autre), et surtout pour le paiement, le mobile money, les portefeuilles, comptes, transferts, retraits, frais ou plafonds, même si le mot REST n'apparaît pas.
---

# API REST : la méthode MadaPay

Ce skill reprend une méthode suivie de bout en bout sur MadaPay, une API de mobile money fictive construite en
quatre TP et un mini-projet :

1. lecture ;
2. conception ;
3. sécurité ;
4. mise en production ;
5. une fonctionnalité complète : les retraits chez un agent.

Le code de référence est public : https://github.com/MisaShelby/RestAPI

- `madapay/` : l'API (Node.js 22, Express 5, PostgreSQL 17, Docker Compose, Jest) ;
- `contrat/openapi.yaml` : le contrat OpenAPI 3.1 complet ;
- `contrat/seed.json` : les données de départ.

Si l'utilisateur a ce dépôt, ou si on peut le cloner, partir de ce code plutôt que de zéro. Les règles ci-dessous
valent aussi pour une autre stack : la méthode ne dépend pas d'Express.

## Comment travailler

- **Le contrat d'abord.** Écrire ou compléter `openapi.yaml` avant le code : routes, corps, réponses, codes
  d'erreur, exemples. Les clients et les tests se fient au contrat ; le code doit le suivre, pas l'inverse. Une
  explication ou une démo qui contredit le code ou le contrat fait perdre la confiance du lecteur.
- **Avancer par étapes courtes, chacune vérifiée.** Après chaque étape, lancer les tests et montrer le résultat.
  Une régression trouvée tout de suite coûte une minute ; trouvée trois étapes plus tard, elle coûte une heure.
- **Une responsabilité par fichier** : la route s'occupe de HTTP, le service des règles métier, le module de
  données des requêtes SQL, un seul module des erreurs. C'est ce qui rend les règles testables sans serveur ni base.
- **Code sobre** : pas de commentaire qui répète le code. Deux ou trois mots seulement sur une ligne délicate (une
  expression régulière, un calcul d'arrondi, un verrou).
- **Dire ce qu'on n'a pas pu vérifier.** Si Docker, le réseau ou une base manquent, tester ce qui peut l'être (par
  exemple sur un PostgreSQL local) et dire clairement ce qui reste à vérifier.

## Le déroulé en six étapes

Pour un nouveau projet, suivre les étapes dans l'ordre. Pour un projet existant, repérer l'étape où il en est et
reprendre à partir de là.

### Étape 0 : le contrat

Lister les ressources (noms au pluriel), leurs URI, les verbes, les statuts, les schémas, les erreurs avec un `code`
stable, et des exemples. Écrire les règles métier en tête du contrat (`info.description`). Valider le fichier
(`openapi-spec-validator` ou Swagger Editor). Détails : `references/conception-rest.md`.

### Étape 1 : lecture

- Démarrage avec chargement des données de départ.
- `GET /ressources` paginé (`{page, taille, total, elements}`), `GET /ressources/{id}`.
- 404 au format `application/problem+json`, y compris pour une route inconnue.
- 400 `VALIDATION` si `page` ou `taille` sont hors limites.

### Étape 2 : écriture et règles métier

- CRUD d'une sous-ressource :
  - `POST` : 201 avec `Location` ;
  - `PATCH` en `application/merge-patch+json` ;
  - `DELETE` : 204 ;
  - doublon : 409.
- Validation stricte : 400 avec un tableau `erreurs` `[{champ, message}]`, champs inconnus refusés, JSON mal formé
  refusé.
- Règles métier : 422 avec un `code` précis. Respecter l'ordre des contrôles (voir `references/conception-rest.md`).
- Historique paginé, filtré (statut, dates) et trié, avec un départage stable.
- Une action métier devient une sous-ressource nommée par un nom : `POST /transferts/{id}/annulation`, et non
  `/annuler`.

### Étape 3 : sécurité et fiabilité

- Jeton JWT ; 401 si l'appelant est inconnu, 403 s'il n'a pas le droit.
- Rôles et propriété contrôlés **avant** de chercher la ressource.
- Idempotence des créations qui débitent de l'argent.
- `ETag`, `If-None-Match` (304) et `If-Match` (412).
- Limitation de débit sur la connexion (429 avec `Retry-After`).
- Résistance aux requêtes simultanées.

Détails et extraits de code : `references/securite-fiabilite.md`.

### Étape 4 : mise en production

- Un seul gestionnaire d'erreurs.
- Règles métier dans des services.
- Tests unitaires sans réseau ni base.
- PostgreSQL avec transactions et verrous de ligne.
- `Dockerfile` et `docker-compose.yml` (API + base + volume), secrets lus dans `.env`.
- Mesure de charge.

Détails : `references/production.md`.

### Étape 5 : une nouvelle fonctionnalité de bout en bout

Méthode suivie pour les retraits chez un agent :

1. compléter le contrat ;
2. écrire le service et ses tests unitaires ;
3. ajouter les tables et les requêtes ;
4. écrire les routes ;
5. vérifier que la suite existante reste verte ;
6. écrire un script de démonstration qui joue le scénario complet et chaque erreur ;
7. documenter les choix (statut de chaque erreur, et pourquoi).

Règles du domaine : `references/mobile-money.md`.

## Architecture de référence

```
requête → authentifier (JWT) → lireJson → route → service → données (SQL) → réponse
                                     ↘ throw ErreurApi ↘ gestionnaireErreurs → application/problem+json
```

| Module (`madapay/src/`) | Rôle |
|---|---|
| `problemes.js` | `ErreurApi`, fabriques d'erreurs (`interdit`, `introuvable`, `conflit`…), gestionnaire unique |
| `validation.js` | formats (téléphone, UUID), corps JSON, champs inconnus, pagination |
| `regles.js` | constantes et fonctions pures : frais, statuts dérivés, délais |
| `auth.js`, `droits.js`, `limiteur.js` | jeton, rôles et propriété, limite d'essais |
| `idempotence.js`, `etag.js` | rejeu des créations, versions des ressources |
| `serviceTransfert.js`, `serviceRetrait.js` | règles métier, sans HTTP |
| `db.js`, `donnees.js`, `schema.sql` | connexion, transactions, requêtes SQL, tables |
| `comptes.js`, `beneficiaires.js`, `transferts.js`, `retraits.js`, `historique.js` | routes |

## Liste de contrôle avant de livrer

- [ ] Le contrat est valide et décrit exactement les routes, les statuts et les codes d'erreur du code.
- [ ] Toute erreur sort en `application/problem+json` avec `type`, `title`, `status` (égal au statut HTTP) et `code`,
      y compris route inconnue, JSON mal formé, jeton absent et 500.
- [ ] Aucune route n'écrit de réponse d'erreur à la main : elles lèvent une erreur.
- [ ] Les montants sont des entiers dans la plus petite unité ; aucun calcul en virgule flottante.
- [ ] Un refus (400, 403, 404, 409, 422) ne modifie rien : aucun débit, aucune ligne écrite.
- [ ] Les créations qui débitent sont idempotentes, ou la limite est documentée.
- [ ] Les écritures concurrentes sont protégées (transaction et `SELECT … FOR UPDATE`) et testées avec des requêtes
      simultanées.
- [ ] Aucun secret dans le code, le dépôt ou l'image : `.env` ignoré, `.env.example` fourni ; PIN et mots de passe
      hachés ; clé JWT d'au moins 32 caractères, vérifiée au démarrage.
- [ ] La limite d'essais résiste à des requêtes simultanées (essai compté avant le premier `await`).
- [ ] Les tests unitaires passent sans base ; la suite HTTP passe sur une base neuve.
- [ ] `docker compose down -v && docker compose up -d` démarre tout ; le README explique comment lancer et tester.

## Pièges déjà rencontrés

- **403 avant 400 pour un rôle en lecture seule.** Un agent qui envoie un corps invalide doit recevoir 403 : le
  contrôle du rôle passe avant la validation du corps.
- **Droits avant existence.** Contrôler la propriété avant de chercher le compte. Un client reçoit alors 403 pour
  tout compte qui n'est pas le sien, qu'il existe ou non, et ne peut pas deviner quels comptes existent.
- **ETag qui change entre création et lecture.** L'ETag hache le JSON : l'ordre des clés et le format des dates
  doivent être identiques dans la réponse 201 et dans le `GET`. Relire les dates en texte ISO et lire les colonnes
  dans le même ordre que l'objet créé.
- **`bigint` et `numeric` de PostgreSQL arrivent en texte** avec `pg`. Configurer le parseur, et convertir les
  `SUM()`, qui renvoient `numeric`.
- **`CREATE TABLE IF NOT EXISTS` ne modifie pas une table existante.** Après un changement de schéma, il faut une
  base neuve (`docker compose down -v`) ou une vraie migration.
- **Tests qui consomment des ressources durables** (plafond du jour, soldes) : toujours relancer la suite complète
  sur une base neuve.
- **Remboursement dans une transaction qui échoue.** Si une erreur doit être renvoyée après un effet qui doit
  rester (par exemple rembourser un retrait expiré), faire l'effet dans une transaction séparée, avant.
- **Interblocages des tâches de fond.** Traiter un élément par transaction avec `FOR UPDATE SKIP LOCKED`, au lieu de
  verrouiller plusieurs comptes dans un ordre quelconque.
- **Secrets dans l'URI.** Un code ou un jeton dans l'URI finit dans les journaux : le mettre dans le corps. Ne
  renvoyer un code secret qu'une fois, à la création.
- **Limite de débit contournable en parallèle.** Noter l'échec après un `await` laisse passer des milliers
  d'essais simultanés. Noter l'essai avant d'attendre, puis l'effacer en cas de réussite.
- **Limiteur en mémoire** : avec plusieurs processus, chacun compte ses propres échecs. Le mettre en base ou dans
  Redis avant de passer à plusieurs instances.
- **Renommer une colonne sans casser l'API.** Le contrat est la promesse faite aux clients : si la base passe de
  `cree_le` à `created_at`, garder le nom du contrat dans le JSON avec `created_at AS cree_le`, puis relancer toute
  la suite.
- **Fichier resté ouvert dans l'éditeur.** Un onglet ouvert avant une modification peut, en étant enregistré,
  écraser la version plus récente du disque. Avant de modifier un fichier, relire la version actuelle ; après un
  comportement étrange, comparer les dates de modification.
- **Express 5** transmet au gestionnaire d'erreurs les rejets des fonctions `async`. Avec Express 4, il faut un
  enveloppeur.

## Fichiers de référence

Les lire seulement quand l'étape en cours en a besoin :

| Fichier | Quand le lire |
|---|---|
| `references/conception-rest.md` | contrat, URI, statuts, format des erreurs, validation, pagination, ordre des contrôles |
| `references/securite-fiabilite.md` | JWT, rôles, idempotence, ETag, limite de débit, concurrence (avec extraits de code) |
| `references/production.md` | gestionnaire d'erreurs, tests unitaires, PostgreSQL, Docker, charge, livraison |
| `references/mobile-money.md` | règles d'un mobile money (frais, plafond, transferts, retraits), codes d'erreur, personnalisation du modèle |
