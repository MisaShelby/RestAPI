# Le domaine mobile money

Sommaire :

1. Modèle de données
2. Montants et frais
3. Plafond journalier
4. Transferts et annulation
5. Retraits chez un agent
6. Historique
7. Catalogue des codes d'erreur
8. Comptes de démonstration
9. Personnaliser le modèle MadaPay

## 1. Modèle de données

| Table | Colonnes principales |
|---|---|
| `comptes` | `id`, `telephone` (unique), `titulaire`, `solde`, `plafond_journalier`, `role`, `pin_hache` |
| `beneficiaires` | `id`, `compte_id`, `nom`, `telephone` ; unique `(compte_id, telephone)` |
| `transferts` | `id`, `compte_source_id`, `beneficiaire_id`, `montant`, `frais`, `total_debite`, `motif`, `statut` |
| `retraits` | `id`, `compte_id`, `montant`, `frais`, `total_debite`, `code` (unique), `statut`, `expire_le`, `valide_le`, `valide_par` |
| `transactions` | `id`, `compte_id`, `transfert_id` **ou** `retrait_id`, `type`, `montant`, `date` |
| `idempotence` | `cle`, `empreinte`, `reponse` |

Toutes les tables sauf `transactions` (qui a `date`) ont aussi `created_at` et `updated_at` (`timestamptz`), et
`updated_at` change à chaque modification. Le JSON garde les noms du contrat grâce à `AS` dans le SQL :
`created_at AS cree_le`, et `CASE WHEN statut = 'ANNULEE' THEN updated_at END AS mis_a_jour_le`.

Seul le compte source est modélisé : le crédit du destinataire est hors du périmètre. On peut l'ajouter avec une
transaction `CREDIT` sur le compte destinataire, dans la même transaction SQL.

## 2. Montants et frais

- Montants en **entiers**, dans la plus petite unité de la monnaie (l'ariary ici ; les centimes pour l'euro). Jamais
  de nombre à virgule : `0.1 + 0.2 !== 0.3`.
- Frais de MadaPay : 0 jusqu'à 1 000 Ar, sinon 1,5 % arrondi à l'unité supérieure, avec un minimum de 50 Ar. Calcul en
  entiers :

```js
function calculerFrais(montant) {
  if (montant <= 1000) return 0;
  return Math.max(50, Math.floor((montant * 15 + 999) / 1000)); // 1,5 % arrondi supérieur
}
```

  Quelques valeurs : 1 000 donne 0 ; 1 001 donne 50 ; 2 000 donne 50 ; 20 000 donne 300 ; 33 333 donne 500.
- Le compte est débité de `montant + frais` **à la création** de l'opération. Montant minimal : 100. En dessous :
  422 `MONTANT_TROP_FAIBLE`.

## 3. Plafond journalier

- 2 000 000 par compte et par jour, sur la **somme des montants** (frais exclus) des sorties du jour.
- Les transferts et les retraits partagent le **même** plafond. Sinon, on pourrait sortir 2 000 000 par transfert
  et encore 2 000 000 en espèces.
- On ne compte pas un transfert annulé ni un retrait expiré, puisqu'ils ont été remboursés.
- Atteindre exactement le plafond est permis (`>` et non `>=`). Au-delà : 422 `PLAFOND_DEPASSE`, sans débit.
- Le jour est le jour UTC du serveur. Le dire dans la documentation : pour UTC+3, le cumul repart de zéro à 3 h
  du matin, heure locale.

```sql
SELECT (SELECT COALESCE(SUM(montant), 0) FROM transferts
         WHERE compte_source_id = $1 AND statut <> 'ANNULEE' AND created_at >= $2 AND created_at < $3)
     + (SELECT COALESCE(SUM(montant), 0) FROM retraits
         WHERE compte_id = $1 AND statut <> 'EXPIRE' AND created_at >= $2 AND created_at < $3) AS total
```

## 4. Transferts et annulation

- `POST /transferts` avec `Idempotency-Key` et `{compte_source_id, beneficiaire_id, montant, motif?}`.
  Réponse 201 : `statut: EN_ATTENTE`, `montant`, `frais`, `total_debite`.
- Statuts : `EN_ATTENTE`, `REUSSIE`, `ECHOUEE`, `ANNULEE`. `EN_ATTENTE` devient `REUSSIE` après 60 s (statut dérivé
  à la lecture).
- `POST /transferts/{id}/annulation`, seulement tant que le transfert est `EN_ATTENTE` :
  - remboursement de `total_debite` ;
  - statut `ANNULEE` ;
  - transaction `REMBOURSEMENT`.

  Sinon, 409 `TRANSFERT_NON_ANNULABLE`. Si `If-Match` est obsolète : 412.
- Le bénéficiaire doit appartenir au compte source. Sinon, 404.

## 5. Retraits chez un agent

| Route | Qui | Réponse |
|---|---|---|
| `POST /retraits` `{compte_id, montant}` | CLIENT titulaire (ou ADMIN) | 201, débit, `code` à 6 chiffres renvoyé **une seule fois** |
| `POST /retraits/validation` `{code}` | AGENT ou ADMIN | 200, `statut: VALIDE` |
| `GET /retraits/{id}` | titulaire, AGENT, ADMIN | 200, jamais le code |

Les règles :

- Le code compte 6 chiffres, il est tiré avec `crypto.randomInt`, et il est unique en base. Il passe dans le corps,
  jamais dans l'URI.
- Le code est à usage unique. La validation lit le retrait avec `SELECT … FOR UPDATE`, dans une transaction : sur
  plusieurs validations simultanées, une seule réussit.
- Il expire après un délai réglable (`MADAPAY_DELAI_RETRAIT`, 900 s par défaut). Mettre 10 s pour une démonstration.
- Un retrait expiré sans validation est remboursé automatiquement :
  - montant et frais recrédités ;
  - statut `EXPIRE` ;
  - transaction `REMBOURSEMENT`.

  Cela se fait toutes les 5 s, et aussi juste avant chaque validation, un retrait par transaction
  (`FOR UPDATE SKIP LOCKED LIMIT 1`).
- Après 5 codes inconnus en 60 s, l'agent reçoit 429.

Les erreurs :

| Cas | Statut | `code` | Raison du choix |
|---|---|---|---|
| code inconnu | 404 | `CODE_RETRAIT_INCONNU` | la cible n'existe pas, comme une référence inconnue dans un corps |
| code déjà utilisé | 409 | `RETRAIT_DEJA_VALIDE` | la ressource existe, son état interdit l'action |
| code expiré | 409 | `RETRAIT_EXPIRE` | même raison ; le détail précise que le compte est remboursé |
| solde, plafond, montant minimal | 422 | `SOLDE_INSUFFISANT`, `PLAFOND_DEPASSE`, `MONTANT_TROP_FAIBLE` | règles métier |
| client qui valide, agent qui crée, compte d'un autre | 403 | `INTERDIT` | appelant connu, sans le droit |

Limites connues et améliorations possibles :

- `POST /retraits` n'exige pas d'`Idempotency-Key`. Un double envoi crée un retrait en trop, qui expire et qui est
  remboursé. On peut appliquer le même mécanisme qu'aux transferts.
- Le code est unique sur toute la table : le million de codes à 6 chiffres finit par s'épuiser. On peut rendre
  l'unicité partielle (`WHERE statut = 'EN_ATTENTE'`), purger les vieux retraits ou allonger le code.
- Deux créations simultanées peuvent, rarement, tirer le même code : la contrainte `UNIQUE` renvoie 409, et le client
  réessaie.
- Les codes sont en clair en base. Une empreinte HMAC, avec une clé secrète, protégerait les codes actifs en cas de
  fuite.

## 6. Historique

- `GET /comptes/{id}/transactions` : paginé, filtres `statut`, `du`, `au`, tri `date`, `-date`, `montant`,
  `-montant` (`-date` par défaut).
- Types : `DEBIT` (transfert), `RETRAIT`, `FRAIS`, `REMBOURSEMENT` (et `CREDIT` si on modélise le destinataire).
- Chaque transaction porte `transfert_id` ou `retrait_id`, et le **statut actuel** de l'opération liée : il est
  calculé, pas recopié.

## 7. Catalogue des codes d'erreur

| `code` | Statut |
|---|---|
| `VALIDATION` | 400 (ou 413 pour un corps trop gros) |
| `NON_AUTHENTIFIE` | 401 |
| `INTERDIT` | 403 |
| `INTROUVABLE`, `CODE_RETRAIT_INCONNU` | 404 |
| `CONFLIT`, `IDEMPOTENCE_CONFLIT`, `TRANSFERT_NON_ANNULABLE`, `RETRAIT_DEJA_VALIDE`, `RETRAIT_EXPIRE` | 409 |
| `VERSION_OBSOLETE` | 412 |
| `MONTANT_TROP_FAIBLE`, `SOLDE_INSUFFISANT`, `PLAFOND_DEPASSE` | 422 |
| `LIMITE_DEBIT` | 429 |
| `ERREUR_INTERNE` | 500 |

## 8. Comptes de démonstration

Ces comptes viennent de `contrat/seed.json`, chargé au premier démarrage :

| Rôle | Téléphone | PIN | Solde | Usage |
|---|---|---|---|---|
| CLIENT | 0321111111 | 1111 | 500 000 | parcours courant |
| CLIENT | 0332222222 | 2222 | 300 000 | « le compte d'un autre » |
| CLIENT | 0343333333 | 3333 | 10 000 000 | idempotence, concurrence, charge |
| CLIENT | 0346666666 | 6666 | 5 000 | solde insuffisant |
| CLIENT | 0347777777 | 7777 | 10 000 000 | plafond journalier |
| AGENT | 0384444444 | 4444 | 0 | lecture, validation des retraits |
| ADMIN | 0385555555 | 5555 | 0 | tous les droits |

## 9. Personnaliser le modèle MadaPay

Pour un autre service de mobile money, une autre monnaie ou un autre pays, partir du dépôt
https://github.com/MisaShelby/RestAPI. Voici où se trouve chaque réglage :

| Ce qu'on veut changer | Où |
|---|---|
| Montant minimal, frais, seuil sans frais, délai d'annulation, délai d'un code | `madapay/src/regles.js` (et les variables `MADAPAY_*`) |
| Plafond journalier, comptes de départ | `contrat/seed.json` (`plafond_journalier`, `comptes`) |
| Format du téléphone (préfixes, longueur) | `madapay/src/validation.js` (`REGEX_TELEPHONE`, `MESSAGE_TELEPHONE`) et `Telephone` dans le contrat |
| Rôles et droits | `madapay/src/droits.js` et la contrainte `CHECK (role IN …)` dans `schema.sql` |
| Titres des erreurs, adresse des `type` | `madapay/src/problemes.js` (`TITRES`, `https://madapay.example/erreurs/…`) |
| Nom de la base, ports | `madapay/docker-compose.yml` |
| Formatage des montants (`25 375 Ar`) | `formatAr` dans `madapay/src/regles.js` |

Ajouter une fonctionnalité (par exemple les dépôts chez un agent) se fait dans cet ordre :

1. le contrat ;
2. les règles dans un service, avec ses tests unitaires ;
3. les tables et les requêtes ;
4. la route ;
5. le script de démonstration ;
6. le README.

Après un changement de `schema.sql` : `docker compose down -v && docker compose up -d --build`.
