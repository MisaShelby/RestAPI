# Conception REST

Sommaire :

1. URI et verbes
2. Statuts
3. Format des erreurs (RFC 9457)
4. Validation
5. Ordre des contrôles
6. Pagination, filtres et tri
7. Statuts dérivés
8. Le contrat OpenAPI

## 1. URI et verbes

- Une URI désigne une **ressource**, nommée par un nom au pluriel : `/comptes`, `/comptes/{id}/beneficiaires`,
  `/transferts/{id}`. Pas de verbe dans l'URI.
- Une action métier qui n'est pas un CRUD devient une sous-ressource nommée par un nom :
  `POST /transferts/{id}/annulation`, `POST /retraits/validation`. Elle se lit « créer une annulation ».
- Un secret (code de retrait, mot de passe, jeton) ne va jamais dans l'URI : elle finit dans les journaux des serveurs
  et des proxys. Le mettre dans le corps.
- Une inscription est une création : `POST /comptes`, pas `/register`. Une route publique se déclare dans le contrat
  avec `security: []`.

| Verbe | Usage | Succès |
|---|---|---|
| `GET` | lire une ressource ou une liste | 200 (304 avec `If-None-Match`) |
| `POST` | créer, ou déclencher une action nommée | 201 + `Location` + corps ; 200 pour une action ou un rejeu idempotent |
| `PATCH` | modifier une partie (`application/merge-patch+json`) | 200 + corps |
| `PUT` | remplacer entièrement (rarement utile ici) | 200 |
| `DELETE` | supprimer | 204 sans corps |

## 2. Statuts

| Statut | Quand | `code` habituel |
|---|---|---|
| 400 | requête mal formée : JSON invalide, champ manquant, inconnu ou mal typé, paramètre hors limites | `VALIDATION` |
| 401 | appelant inconnu : jeton absent, faux, expiré, autre schéma que `Bearer` (+ `WWW-Authenticate: Bearer`) | `NON_AUTHENTIFIE` |
| 403 | appelant connu, mais sans le droit (rôle ou propriétaire) | `INTERDIT` |
| 404 | ressource inexistante, route inconnue, référence inconnue dans le corps | `INTROUVABLE` ou plus précis |
| 409 | conflit avec l'état : doublon, action interdite par l'état (déjà annulé, code déjà utilisé), clé d'idempotence réutilisée avec un autre corps | `CONFLIT`, `TRANSFERT_NON_ANNULABLE`… |
| 412 | `If-Match` ne correspond plus à la version actuelle | `VERSION_OBSOLETE` |
| 422 | requête correcte, refusée par une règle métier (solde, plafond, montant minimal) | `SOLDE_INSUFFISANT`… |
| 429 | trop d'essais (+ `Retry-After` en secondes) | `LIMITE_DEBIT` |
| 500 | erreur inattendue ; le client ne reçoit qu'un message générique | `ERREUR_INTERNE` |

Repères pour choisir :

- **400 ou 422** : 400 si la forme est fausse (le schéma OpenAPI suffit à le voir) ; 422 si la forme est bonne mais
  qu'une règle métier refuse. Un montant de 50 Ar est un entier valide, mais sous le minimum : 422.
- **404 ou 409 pour une action impossible** : 404 si la cible n'existe pas ; 409 si elle existe mais que son état
  interdit l'action.
- **Rester cohérent** : un nouveau cas réutilise le statut d'un cas déjà présent dans le contrat, et on le justifie
  par ce précédent.

## 3. Format des erreurs (RFC 9457)

```json
{
  "type": "https://madapay.example/erreurs/solde-insuffisant",
  "title": "Solde insuffisant",
  "status": 422,
  "code": "SOLDE_INSUFFISANT",
  "instance": "/transferts",
  "detail": "Le solde (10 000 Ar) ne couvre pas le montant et les frais (25 375 Ar).",
  "erreurs": [{ "champ": "montant", "message": "…" }]
}
```

- `Content-Type: application/problem+json` pour **toutes** les erreurs.
- `code` est stable et listé dans le contrat (`enum`). Les clients et les tests s'appuient sur lui, pas sur le texte.
- `type` est dérivé du code (`SOLDE_INSUFFISANT` donne `…/solde-insuffisant`), et `title` vient d'une table
  code → titre.
- `detail` est une phrase utile, avec les montants formatés. Pour un 500, ne jamais exposer la pile ni le message
  interne.
- `erreurs` n'existe que pour les 400 de validation, avec un élément par champ fautif.

## 4. Validation

- Rassembler **toutes** les erreurs d'un corps avant de répondre, pas seulement la première.
- Refuser les champs inconnus (`additionalProperties: false` dans le contrat) : une faute de frappe sur un champ
  facultatif ne doit pas passer en silence.
- Typage strict : un montant est un entier (`Number.isSafeInteger`), jamais une chaîne ni un décimal.
- Formats précis : téléphone `^03[2348][0-9]{7}$`, code PIN `^\d{4}$`, UUID. Un identifiant qui n'est pas un UUID
  donne 404 et pas 500 : le tester avant d'interroger la base.
- Corps absent ou qui n'est pas un objet JSON : 400. Accepter `application/json`, et
  `application/merge-patch+json` pour `PATCH`.
- `PATCH` vide : 400. Seuls les champs présents changent.
- Les en-tête obligatoires (`Idempotency-Key`) sont validés comme des champs (`champ: "Idempotency-Key"`).

## 5. Ordre des contrôles

Pour une écriture (exemple : `POST /transferts`) :

1. **401** : jeton (middleware global) ;
2. **403** : rôle en lecture seule (un AGENT qui veut écrire), avant même de lire le corps ;
3. **400** : validation du corps et des en-têtes ;
4. **403** : propriété (le compte source est-il celui de l'appelant ?) ;
5. **rejeu idempotent** : même clé et même corps, on renvoie la réponse d'origine ;
6. **404** : existence du compte, puis du bénéficiaire (qui doit appartenir au compte) ;
7. **422** : montant minimal, plafond, puis solde ;
8. **écriture**, dans une transaction.

Pour une lecture : propriété (403) **avant** existence (404). Sinon, un 404 ou un 403 révèle si une ressource
existe. Exception : quand il faut lire la ressource pour connaître son propriétaire (un transfert), on répond 404
puis 403.

## 6. Pagination, filtres et tri

- Paramètres `page` (à partir de 1, défaut 1) et `taille` (1 à 100, défaut 20). Hors limites ou non entier : 400.
- Réponse : `{ "page", "taille", "total", "elements" }`. Une page au-delà de la fin renvoie `elements: []`.
- Filtres exacts (`?telephone=`, `?statut=`) ; dates `du` et `au` au format `AAAA-MM-JJ`, `au` inclus. Refuser une
  date impossible (`2026-02-30`) et `au < du`.
- Tri `tri=date|-date|montant|-montant`. Toujours un **départage stable** (numéro d'insertion), sinon deux lignes à
  la même date changent d'ordre d'une page à l'autre.
- Un CLIENT ne voit que ses propres éléments : le filtre de droits s'applique dans la requête, avant la pagination.

## 7. Statuts dérivés

Un statut qui dépend du temps (un transfert `EN_ATTENTE` devient `REUSSIE` après 60 s, un code de retrait devient
`EXPIRE` après 15 min) se **calcule à la lecture** par une fonction pure :

```js
function statutCourant(t, maintenant = Date.now()) {
  if (t.statut === 'EN_ATTENTE' && maintenant - Date.parse(t.cree_le) >= FENETRE_S * 1000) return 'REUSSIE';
  return t.statut;
}
```

On évite ainsi une tâche planifiée pour changer un simple libellé, et le paramètre `maintenant` rend la règle
testable. On ne stocke que les changements qui ont un effet : annulation ou remboursement.

## 8. Le contrat OpenAPI

- OpenAPI 3.1 :
  - `info.description` contient les règles métier, les rôles et les conventions ;
  - `components` regroupe `parameters`, `responses` (erreurs réutilisables), `schemas` et `securitySchemes`
    (`bearerAuth`) ;
  - sécurité globale, et `security: []` sur les routes publiques.
- Chaque route a : `operationId`, `summary`, `description` (les règles), le corps avec exemple, toutes les réponses,
  y compris les erreurs avec exemple.
- Le schéma `Probleme` liste tous les `code` possibles, y compris `ERREUR_INTERNE`.
- Les schémas d'entrée ont `additionalProperties: false` et `required`.
- Un secret renvoyé une seule fois s'écrit avec un schéma dédié : `RetraitCree` = `allOf` [`Retrait`, `{code}`].
- Valider : `pip install openapi-spec-validator && openapi-spec-validator openapi.yaml`. Dans les exemples YAML, mettre
  entre guillemets une valeur qui contient `: ` (deux-points et espace).
