# RestAPI : MadaPay et le skill Claude « restapi »

Ce dépôt contient deux choses qui vont ensemble :

1. **MadaPay**, une API REST de mobile money prête à l'emploi : comptes, bénéficiaires, transferts avec frais et
   plafond journalier, annulation, historique, retraits chez un agent avec code à usage unique. Elle tourne en
   Node.js 22, Express 5 et PostgreSQL 17, et démarre avec Docker Compose. Elle est sécurisée (JWT, rôles,
   idempotence, ETag, limitation de débit) et testée.
2. **Le skill Claude `restapi`**, qui résume la méthode suivie pour construire MadaPay en quatre étapes et un
   mini-projet. Une fois installé dans votre compte Claude, il guide la création de n'importe quelle API REST
   suivant les mêmes règles, et en particulier d'une API de mobile money personnalisée à partir de ce dépôt.

## Sommaire

1. [Contenu du dépôt](#1-contenu-du-dépôt)
2. [Démarrer l'API MadaPay](#2-démarrer-lapi-madapay)
3. [Personnaliser l'API pour votre mobile money](#3-personnaliser-lapi-pour-votre-mobile-money)
4. [Le skill Claude « restapi »](#4-le-skill-claude--restapi-)
5. [Origine et licence](#5-origine-et-licence)

## 1. Contenu du dépôt

```
RestAPI/
├── madapay/                  l'API
│   ├── server.js             démarrage, ordre des middlewares
│   ├── src/                  routes, services (règles métier), données (SQL), erreurs, sécurité
│   ├── tests/                tests unitaires Jest (sans base)
│   ├── Dockerfile
│   ├── docker-compose.yml    services api et db (PostgreSQL), volume de données
│   ├── .env.example          modèle des secrets
│   └── README.md             détails techniques et choix d'implémentation
├── contrat/
│   ├── openapi.yaml          le contrat OpenAPI 3.1 complet (avec les retraits)
│   └── seed.json             les comptes de départ, chargés au premier démarrage
├── scripts/
│   └── demo-retraits.sh      démonstration complète des retraits (bash, curl, jq)
└── skills/
    └── restapi/              le skill Claude (SKILL.md et references/)
```

## 2. Démarrer l'API MadaPay

### 2.1 Prérequis

| Outil | Linux | Windows (PowerShell) |
|---|---|---|
| Git | `sudo apt install git` | `winget install Git.Git` (donne aussi Git Bash) |
| Docker | `sudo apt install docker.io docker-compose`, puis `sudo usermod -aG docker $USER` et se reconnecter | `winget install Docker.DockerDesktop`, puis lancer Docker Desktop |
| Node.js 22 (pour les tests unitaires) | via [nvm](https://github.com/nvm-sh/nvm) : `nvm install 22` | `winget install OpenJS.NodeJS.LTS` |
| jq (pour le script de démo) | `sudo apt install jq` | `winget install jqlang.jq` |

Sous Windows, lancez les commandes de ce README dans **Git Bash** : elles sont alors identiques à celles de Linux.

### 2.2 Cloner et configurer

```bash
git clone https://github.com/MisaShelby/RestAPI.git
cd RestAPI/madapay
cp .env.example .env
```

Ouvrez `.env` et donnez une valeur aléatoire aux deux secrets, par exemple avec `openssl rand -hex 32` :

```
JWT_SECRET=…
POSTGRES_PASSWORD=…
```

`.env` est ignoré par Git : ne le publiez jamais.

### 2.3 Lancer

```bash
docker compose up -d --build
docker compose ps            # db « healthy », api « running »
docker compose logs api      # « MadaPay écoute sur http://localhost:8080 (7 comptes en base) »
```

L'API répond sur http://localhost:8080. Au premier démarrage, elle crée les tables et charge `contrat/seed.json`.
Les données restent dans le volume Docker `donnees-postgres` entre deux redémarrages.

Pour lire le contrat dans un navigateur, collez le contenu de `contrat/openapi.yaml` dans https://editor.swagger.io.

### 2.4 Comptes de démonstration

| Rôle | Téléphone | Code PIN | Solde (Ar) |
|---|---|---|---:|
| CLIENT | 0321111111 | 1111 | 500 000 |
| CLIENT | 0332222222 | 2222 | 300 000 |
| CLIENT | 0343333333 | 3333 | 10 000 000 |
| CLIENT | 0346666666 | 6666 | 5 000 |
| CLIENT | 0347777777 | 7777 | 10 000 000 |
| AGENT | 0384444444 | 4444 | 0 |
| ADMIN | 0385555555 | 5555 | 0 |

### 2.5 Premières requêtes

```bash
B=http://localhost:8080

# 1. Se connecter (client Rasoa) et garder le jeton
TOKEN=$(curl -s -X POST $B/auth/token -H 'Content-Type: application/json' \
  -d '{"telephone":"0321111111","code_pin":"1111"}' | jq -r .access_token)
AUTH="Authorization: Bearer $TOKEN"

# 2. Lire son compte
CID=$(curl -s $B/comptes -H "$AUTH" | jq -r '.elements[0].id')
curl -s $B/comptes/$CID -H "$AUTH" | jq

# 3. Ajouter un bénéficiaire
BID=$(curl -s -X POST $B/comptes/$CID/beneficiaires -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"nom":"Rakoto Andry","telephone":"0331234567"}' | jq -r .id)

# 4. Faire un transfert de 25 000 Ar (l'en-tête Idempotency-Key est obligatoire)
curl -s -X POST $B/transferts -H "$AUTH" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: essai-transfert-0001" \
  -d "{\"compte_source_id\":\"$CID\",\"beneficiaire_id\":\"$BID\",\"montant\":25000}" | jq

# 5. Créer un retrait de 20 000 Ar : la réponse contient le code à 6 chiffres
CODE=$(curl -s -X POST $B/retraits -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"compte_id\":\"$CID\",\"montant\":20000}" | jq -r .code)

# 6. L'agent valide le retrait avec ce code
AGENT=$(curl -s -X POST $B/auth/token -H 'Content-Type: application/json' \
  -d '{"telephone":"0384444444","code_pin":"4444"}' | jq -r .access_token)
curl -s -X POST $B/retraits/validation -H "Authorization: Bearer $AGENT" \
  -H 'Content-Type: application/json' -d "{\"code\":\"$CODE\"}" | jq

# 7. Historique du compte
curl -s "$B/comptes/$CID/transactions?tri=-date" -H "$AUTH" | jq
```

Le script `scripts/demo-retraits.sh` joue le scénario complet des retraits et chacune de leurs erreurs :

```bash
cd madapay
docker compose down -v && MADAPAY_DELAI_RETRAIT=10 docker compose up -d
bash ../scripts/demo-retraits.sh
```

### 2.6 Les routes

Toutes les routes demandent `Authorization: Bearer <jeton>`, sauf `POST /auth/token`.

| Route | Rôle |
|---|---|
| `POST /auth/token` | connexion par téléphone et code PIN, jeton valable 1 h |
| `GET /comptes` | liste paginée (un client ne voit que son compte), filtre `?telephone=` |
| `GET /comptes/{id}` | un compte, avec `ETag` (304 si `If-None-Match` correspond) |
| `POST`, `GET /comptes/{id}/beneficiaires` | ajouter ou lister des bénéficiaires |
| `GET`, `PATCH`, `DELETE /comptes/{id}/beneficiaires/{id}` | lire, modifier (merge-patch, `If-Match`), supprimer |
| `POST /transferts` | transfert avec frais, plafond et idempotence (`Idempotency-Key`) |
| `GET /transferts/{id}` | un transfert |
| `POST /transferts/{id}/annulation` | annulation dans les 60 s, avec remboursement |
| `GET /comptes/{id}/transactions` | historique paginé, filtres `statut`, `du`, `au`, tri `date`, `montant` |
| `POST /retraits` | retrait chez un agent : débit et code à 6 chiffres |
| `POST /retraits/validation` | validation du code par un agent (usage unique) |
| `GET /retraits/{id}` | un retrait (sans le code) |

### 2.7 Les erreurs

Toutes les erreurs sont au format `application/problem+json` (RFC 9457), avec un `code` stable :

| Statut | `code` |
|---|---|
| 400 | `VALIDATION` (avec un tableau `erreurs` par champ) |
| 401 | `NON_AUTHENTIFIE` |
| 403 | `INTERDIT` |
| 404 | `INTROUVABLE`, `CODE_RETRAIT_INCONNU` |
| 409 | `CONFLIT`, `IDEMPOTENCE_CONFLIT`, `TRANSFERT_NON_ANNULABLE`, `RETRAIT_DEJA_VALIDE`, `RETRAIT_EXPIRE` |
| 412 | `VERSION_OBSOLETE` |
| 422 | `MONTANT_TROP_FAIBLE`, `SOLDE_INSUFFISANT`, `PLAFOND_DEPASSE` |
| 429 | `LIMITE_DEBIT` (avec `Retry-After`) |
| 500 | `ERREUR_INTERNE` |

### 2.8 Variables d'environnement

| Variable | Rôle | Défaut |
|---|---|---|
| `JWT_SECRET` | clé de signature des jetons (obligatoire) | aucun |
| `POSTGRES_PASSWORD` | mot de passe de la base (obligatoire avec Docker) | aucun |
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | connexion PostgreSQL (remplies par `docker-compose.yml`) | |
| `PORT` | port de l'API | 8080 |
| `MADAPAY_SEED` | fichier des données de départ | `../contrat/seed.json` |
| `MADAPAY_FENETRE_ANNULATION` | délai d'annulation d'un transfert, en secondes | 60 |
| `MADAPAY_DELAI_RETRAIT` | validité d'un code de retrait, en secondes | 900 |

### 2.9 Tests

```bash
cd madapay
npm install
npm test          # 21 tests unitaires : frais, plafond, annulation, retraits (sans base)
```

Charge légère, avec ApacheBench (`sudo apt install apache2-utils`) :

```bash
ab -n 200 -c 20 -H "Authorization: Bearer $TOKEN" http://localhost:8080/comptes/$CID
```

Mesure de référence : environ 480 requêtes par seconde, 95e centile vers 55 ms, aucune erreur.

### 2.10 Repartir d'une base neuve

```bash
docker compose down -v && docker compose up -d
```

Le `-v` supprime le volume. C'est obligatoire après une modification de `madapay/src/schema.sql`, car
`CREATE TABLE IF NOT EXISTS` ne modifie pas une table existante.

## 3. Personnaliser l'API pour votre mobile money

Faites d'abord une copie du dépôt pour votre projet (bouton « Use this template » ou « Fork » sur GitHub, ou
`git clone` puis un nouveau `git remote`).

| Ce que vous voulez changer | Où |
|---|---|
| Montant minimal, taux et minimum des frais, seuil sans frais | `madapay/src/regles.js` (`MONTANT_MINIMAL`, `SEUIL_SANS_FRAIS`, `FRAIS_MINIMUM`, `calculerFrais`) |
| Délai d'annulation, durée de validité d'un code de retrait | variables `MADAPAY_FENETRE_ANNULATION`, `MADAPAY_DELAI_RETRAIT` |
| Plafond journalier, comptes de départ | `contrat/seed.json` |
| Monnaie et affichage des montants (`25 375 Ar`) | `formatAr` dans `madapay/src/regles.js`, et les textes des erreurs |
| Format des numéros de téléphone | `madapay/src/validation.js` (`REGEX_TELEPHONE`, `MESSAGE_TELEPHONE`) et le schéma `Telephone` du contrat |
| Rôles et droits | `madapay/src/droits.js` et `CHECK (role IN …)` dans `madapay/src/schema.sql` |
| Titres des erreurs et adresse des `type` (`https://madapay.example/erreurs/…`) | `madapay/src/problemes.js` |
| Nom de la base, ports | `madapay/docker-compose.yml` |

Pour ajouter une fonctionnalité (par exemple les dépôts chez un agent), suivez le même ordre que pour les retraits :

1. décrire les routes, les corps, les réponses et les erreurs dans `contrat/openapi.yaml` ;
2. écrire les règles dans un service (`src/serviceDepot.js`) et leurs tests unitaires (`tests/depots.test.js`) ;
3. ajouter la table dans `src/schema.sql` et les requêtes dans `src/donnees.js` ;
4. écrire les routes (`src/depots.js`) et les brancher dans `server.js` ;
5. relancer `npm test`, puis `docker compose down -v && docker compose up -d --build`, puis vérifier avec `curl` ;
6. mettre à jour ce README.

Le skill `restapi` (section 4) connaît cette méthode et ces fichiers. Demandez-lui par exemple :
« Ajoute les dépôts chez un agent à mon API MadaPay. »

## 4. Le skill Claude « restapi »

### 4.1 Ce qu'il apporte

Le skill donne à Claude la méthode suivie pour MadaPay :

- **Étape 0** : écrire le contrat OpenAPI d'abord.
- **Étape 1 : lecture.** Listes paginées, lecture par identifiant, erreurs RFC 9457, route inconnue.
- **Étape 2 : écriture.** CRUD, `Location`, merge-patch, validation par champ, règles métier en 422, historique filtré
  et trié, actions sous forme de sous-ressources.
- **Étape 3 : sécurité.** JWT, 401 ou 403, rôles et propriété, idempotence, ETag et `If-Match`, limitation de
  débit, concurrence.
- **Étape 4 : production.** Gestionnaire d'erreurs unique, services testables, tests unitaires sans base,
  PostgreSQL avec transactions et verrous, Docker Compose, secrets, test de charge.
- **Étape 5 : une fonctionnalité complète**, du contrat à la démonstration.

Il contient aussi une liste de contrôle avant livraison, les pièges déjà rencontrés et leur solution, et les règles
d'un mobile money (frais, plafond, transferts, retraits, codes d'erreur), avec les endroits à modifier pour
personnaliser MadaPay.

```
skills/restapi/
├── SKILL.md                        la méthode, la liste de contrôle, les pièges
└── references/
    ├── conception-rest.md          URI, statuts, erreurs, validation, pagination, ordre des contrôles, contrat
    ├── securite-fiabilite.md       JWT, rôles, PIN, limite de débit, idempotence, ETag, concurrence
    ├── production.md               architecture, tests, PostgreSQL, Docker, charge, livraison
    └── mobile-money.md             règles du domaine, codes d'erreur, comptes de démo, personnalisation
```

### 4.2 L'installer dans votre compte Claude (claude.ai)

Une fois installé dans votre compte, le skill est disponible partout où vous êtes connecté à ce compte
(claude.ai et les applications Claude), sans copier de fichier sur chaque PC.

1. Créez l'archive du skill. Le dossier `restapi` doit être à la racine de l'archive.

   Linux ou Git Bash :
   ```bash
   cd RestAPI/skills
   python3 -m zipfile -c restapi.zip restapi        # ou : zip -r restapi.zip restapi
   ```

   Windows PowerShell :
   ```powershell
   cd RestAPI\skills
   Compress-Archive -Path restapi -DestinationPath restapi.zip
   ```
2. Sur https://claude.ai, ouvrez **Paramètres**, puis la section des **Capacités**, et trouvez **Skills**. Les
   libellés peuvent changer d'une version à l'autre. Activez les Skills si ce n'est pas déjà fait (l'exécution de code
   doit être activée).
3. Cliquez sur **Importer un skill** (« Upload skill ») et choisissez `restapi.zip`.
4. Vérifiez que `restapi` apparaît dans la liste et qu'il est activé.

Pour une mise à jour : modifiez les fichiers dans `skills/restapi/`, recréez l'archive, supprimez l'ancienne version
dans les paramètres, puis importez la nouvelle.

### 4.3 L'installer seulement dans Claude Code sur un PC

C'est une variante locale, à utiliser si vous ne voulez pas passer par le compte. Copiez le dossier `restapi` dans le
dossier des skills de Claude Code :

- Linux ou macOS : `cp -r skills/restapi ~/.claude/skills/restapi`
- Windows : `xcopy /E /I skills\restapi %USERPROFILE%\.claude\skills\restapi`

Puis redémarrez Claude Code. La commande `/skills` doit lister `restapi`.

### 4.4 L'utiliser

Le skill se déclenche tout seul quand vous parlez d'une API REST, d'un back-end HTTP, de paiement ou de mobile
money. Vous pouvez aussi le demander par son nom (« avec le skill restapi, … »). Exemples :

- « Avec le skill restapi, crée une API de portefeuille mobile pour une coopérative au Sénégal, en francs CFA, à
  partir de https://github.com/MisaShelby/RestAPI. Frais de 1 % au-dessus de 5 000 FCFA, plafond de 500 000 FCFA par
  jour. »
- « Écris le contrat OpenAPI d'une API de réservation de salles, avec les erreurs au format RFC 9457. »
- « Ajoute les dépôts chez un agent à mon API MadaPay, avec le contrat, le service, les tests et le script de
  démonstration. »
- « Relis ma route `POST /paiements` : statuts, ordre des contrôles, idempotence, concurrence. »
- « Passe mon API Express en PostgreSQL avec Docker Compose, sans casser mes tests. »
- « Mon test de concurrence échoue parfois : deux transferts simultanés débitent deux fois. »

Pour de meilleurs résultats, donnez à Claude le lien de ce dépôt ou ouvrez-le dans Claude Code : il pourra partir du
code existant au lieu de tout réécrire.

## 5. Origine et licence

MadaPay est le fil rouge d'une série de TP sur les web services REST (Master 2, ITU Madagascar). Les règles métier et
le contrat de départ viennent de ce cours. `contrat/openapi.yaml` garde la licence indiquée dans son en-tête
(CC-BY-NC-4.0, usage pédagogique). Les tests de conformité et les énoncés du cours ne sont pas inclus dans ce dépôt.
