# MadaPay (TP1 à TP4)

Stack : Node.js 22 + Express 5, PostgreSQL 17 (pilote `pg`), `jsonwebtoken` pour les jetons JWT.

## Démarrage avec Docker

Le dossier `../contrat/` (avec `seed.json`) doit se trouver à côté de `madapay/`.

```bash
cp .env.example .env     # puis renseigner JWT_SECRET et POSTGRES_PASSWORD (openssl rand -hex 32)
docker compose up -d --build
```

L'API écoute sur http://localhost:8080. Au premier démarrage, elle crée les tables et charge `seed.json`
dans la base. Les données sont gardées dans le volume `donnees-postgres` : redémarrer l'API ne les efface plus.

Repartir d'une base neuve (avant une exécution complète des tests) :

```bash
docker compose down -v && docker compose up -d
```

## Démarrage sans Docker

Avec un PostgreSQL déjà installé, l'API lit les variables standard `PGHOST`, `PGPORT`, `PGUSER`,
`PGPASSWORD` et `PGDATABASE` :

```bash
npm install
export JWT_SECRET=$(openssl rand -hex 32) PGHOST=localhost PGUSER=madapay PGPASSWORD=… PGDATABASE=madapay
npm start
```

Sans `JWT_SECRET` d'au moins 32 caractères, ou si la base est inaccessible, l'API refuse de démarrer.
Toutes les routes exigent `Authorization: Bearer <jeton>`, sauf `POST /auth/token`.

## Tests

- Démonstration HTTP des retraits : `bash ../scripts/demo-retraits.sh` (API démarrée avec `MADAPAY_DELAI_RETRAIT=10`, base neuve). La suite de conformité du cours n'est pas incluse dans ce dépôt.
- Tests unitaires : `npm test` (Jest, sans réseau ni base : `src/donnees.js` est remplacé par un faux module).

## Organisation du code

| Fichier | Contenu |
|---|---|
| `server.js` | démarrage, contrôle de `JWT_SECRET`, initialisation de la base, ordre des middlewares |
| `Dockerfile`, `docker-compose.yml` | image de l'API, services `api` et `db`, volume `donnees-postgres` |
| `src/db.js` | connexion PostgreSQL, `requete()` et `transaction()` |
| `src/schema.sql` | tables `comptes`, `beneficiaires`, `transferts`, `retraits`, `transactions`, `idempotence` |
| `src/donnees.js` | requêtes SQL, chargement de `seed.json`, recherches « trouver ou 404 » |
| `src/pin.js` | codes PIN hachés (scrypt avec sel) |
| `src/problemes.js` | erreurs au format RFC 9457 (`application/problem+json`) : route inconnue et gestionnaire d'erreurs unique |
| `src/validation.js` | téléphone, UUID, corps JSON, champs inconnus, pagination |
| `src/regles.js` | règles métier : montant minimal, frais, fenêtre d'annulation, statut |
| `src/auth.js` | `POST /auth/token` et vérification du jeton sur les autres routes |
| `src/droits.js` | rôles et propriété (CLIENT, AGENT, ADMIN) |
| `src/limiteur.js` | 5 échecs de connexion par minute et par numéro, puis 429 |
| `src/idempotence.js` | réponses mémorisées par `Idempotency-Key` |
| `src/etag.js` | ETag, `If-None-Match` (304) et `If-Match` (412) |
| `src/comptes.js` | `GET /comptes`, `GET /comptes/{id}` |
| `src/beneficiaires.js` | CRUD sous `/comptes/{id}/beneficiaires` |
| `src/serviceTransfert.js` | règles des transferts : montant minimal, plafond journalier, solde, débit, annulation et remboursement |
| `src/transferts.js` | `POST /transferts`, `GET /transferts/{id}`, `POST /transferts/{id}/annulation` |
| `src/historique.js` | `GET /comptes/{id}/transactions` (transferts et retraits) |
| `src/serviceRetrait.js` | règles des retraits : création et code, validation, remboursement à l'expiration |
| `src/retraits.js` | `POST /retraits`, `POST /retraits/validation`, `GET /retraits/{id}`, traitement des retraits expirés |
| `tests/` | tests unitaires Jest : frais, plafond, annulation, retraits |

## Variables d'environnement

- `JWT_SECRET` (obligatoire) : clé de signature des jetons.
- `POSTGRES_PASSWORD` (obligatoire avec Docker) : mot de passe de la base, lu dans `.env`.
- `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` : connexion à PostgreSQL (remplies par `docker-compose.yml`).
- `PORT` : port d'écoute (8080 par défaut).
- `MADAPAY_SEED` : autre fichier de données initiales.
- `MADAPAY_FENETRE_ANNULATION` : délai d'annulation en secondes (60 par défaut).
- `MADAPAY_DELAI_RETRAIT` : durée de validité d'un code de retrait en secondes (900 par défaut, soit 15 min).
  Avec Docker : `MADAPAY_DELAI_RETRAIT=10 docker compose up -d` (pratique pour une démonstration).

Les secrets ne sont jamais écrits dans le code ni dans `docker-compose.yml` : ils viennent de `.env`, qui ne doit pas être rendu.

## Choix d'implémentation

- Le jeton est signé en HS256. Il contient `sub` (id du compte) et `role`, et il est valable 1 h. Il ne contient pas le code PIN.
- Les codes PIN sont stockés hachés avec scrypt et un sel aléatoire. Pour un numéro inconnu, l'API calcule quand même un hachage, pour que la réponse prenne le même temps.
- Les droits sont contrôlés avant de chercher le compte. Un client reçoit donc 403 pour tout compte qui n'est pas le sien, qu'il existe ou non. Pour un transfert, l'API doit d'abord le lire pour connaître son compte : elle répond 404, puis 403.
- Un AGENT reçoit 403 sur toute modification, avant même la validation du corps.
- La clé d'idempotence est rangée en base par utilisateur (compte du jeton + `Idempotency-Key`) et gardée 24 h. Elle est réservée dans la même transaction SQL que le transfert : si le transfert échoue, la clé est libérée. Seules les créations réussies (201) sont mémorisées.
- L'ETag est l'empreinte SHA-256 du JSON renvoyé. `If-None-Match` utilise la comparaison faible et `If-Match` la comparaison forte. L'ETag automatique d'Express est désactivé.
- Concurrence : la création et l'annulation d'un transfert se font dans une transaction SQL. La création verrouille la ligne du compte (`SELECT … FOR UPDATE`) avant de lire le solde et le cumul du jour. L'annulation verrouille la ligne du transfert. Deux requêtes sur le même compte ou le même transfert passent donc l'une après l'autre.
- Plafond journalier (dans le service, pas dans la route) : somme des montants, frais exclus, des transferts non annulés et des retraits non expirés créés le jour même (UTC) par le compte. Un transfert annulé ou un retrait expiré a été remboursé, il ne compte donc plus. Le plafond est commun aux transferts et aux retraits : sinon, on pourrait sortir 2 000 000 Ar par transfert et encore 2 000 000 Ar en espèces le même jour. Atteindre exactement 2 000 000 Ar est permis ; au-delà : 422 `PLAFOND_DEPASSE`, sans débit.
- Retraits : le code (6 chiffres, unique) n'est renvoyé que dans la réponse 201. L'agent le saisit dans le corps de `POST /retraits/validation`, jamais dans l'URI. La validation verrouille la ligne du retrait (`FOR UPDATE`) : sur plusieurs validations simultanées du même code, une seule réussit. Toutes les 5 secondes, et avant chaque validation, l'API rembourse les retraits expirés, un par transaction SQL.
- Erreurs des retraits : code inconnu 404 `CODE_RETRAIT_INCONNU` (comme un `beneficiaire_id` inconnu dans un transfert) ; code déjà utilisé 409 `RETRAIT_DEJA_VALIDE` et code expiré 409 `RETRAIT_EXPIRE` (comme `TRANSFERT_NON_ANNULABLE` : le retrait existe, mais son état l'interdit) ; solde et plafond 422 ; droits 403. Après 5 codes inconnus en 60 s, l'agent reçoit 429.
- Dates : chaque table a `created_at` et `updated_at` (`timestamptz`), mis à jour à chaque modification. Le JSON garde les noms du contrat : `created_at AS cree_le`, et `mis_a_jour_le` seulement pour un transfert annulé.
- Limite d'essais (connexion et codes de retrait) : l'essai est noté avant la première attente (requête SQL, hachage), puis effacé si le PIN est bon ou retiré si le code existe. Sinon, des requêtes simultanées passeraient toutes le contrôle avant que le premier échec soit noté : 50 mauvais PIN envoyés en même temps donnaient 50 × 401 ; ils donnent maintenant 5 × 401 et 45 × 429.
- Limites connues :
  - les échecs de connexion et de code de retrait (limiteur) restent en mémoire et repartent de zéro quand l'API redémarre ;
  - un code de retrait est unique sur toute la table, y compris pour les retraits terminés : le million de codes à 6 chiffres finit par s'épuiser (prévoir une purge des vieux retraits ou des codes plus longs) ;
  - deux créations simultanées peuvent, très rarement, tirer le même code libre : la seconde reçoit 409 `CONFLIT` et peut réessayer ;
  - les codes de retrait sont stockés en clair (les PIN sont hachés) : les stocker sous forme d'empreinte HMAC protégerait les codes actifs en cas de fuite de la base ;
  - `POST /retraits` n'exige pas d'`Idempotency-Key` : un double envoi crée un retrait en trop, qui expire et est remboursé ;
  - la limite de connexion est par numéro : quelqu'un peut bloquer un compte une minute en envoyant 5 mauvais PIN (ajouter une limite par adresse IP en production) ;
  - entre l'expiration d'un code et le traitement suivant (5 s au plus), le retrait est affiché `EXPIRE` mais pas encore remboursé ;
  - un rejeu idempotent renvoie la réponse d'origine, telle qu'au moment de la création (statut `EN_ATTENTE`), comme le prévoit le contrat ;
  - l'historique charge toutes les transactions du compte avant de filtrer et paginer : à passer en SQL (`WHERE`, `ORDER BY`, `LIMIT`) pour de gros volumes.
