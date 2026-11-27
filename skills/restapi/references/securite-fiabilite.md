# Sécurité et fiabilité

Sommaire :

1. Authentification par jeton
2. Rôles et propriété (401 ou 403)
3. Codes PIN et secrets
4. Limitation de débit
5. Idempotence
6. ETag, `If-None-Match` et `If-Match`
7. Concurrence

## 1. Authentification par jeton

- `POST /auth/token` est la seule route publique. Elle reçoit `{telephone, code_pin}` et renvoie
  `{access_token, token_type: "Bearer", expires_in: 3600, role}`, avec `Cache-Control: no-store`.
- Jeton JWT signé en HS256, valable 1 h. Il contient seulement `sub` (id du compte) et `role`, plus `iat` et `exp`.
  Jamais le PIN ni le téléphone.
- La clé vient de `JWT_SECRET`. Si elle manque, l'API refuse de démarrer, plutôt que de signer avec une clé vide.
- À la vérification, fixer l'algorithme accepté (`algorithms: ['HS256']`) pour refuser `alg: none` et les jetons
  signés avec un autre algorithme.

```js
function authentifier(req, res, next) {
  const [, jeton] = /^Bearer (\S+)$/i.exec(req.get('Authorization') || '') || [];
  if (!jeton) throw nonAuthentifie('Jeton Bearer absent.');
  let contenu;
  try {
    contenu = jwt.verify(jeton, SECRET, { algorithms: ['HS256'] });
  } catch {
    throw nonAuthentifie('Jeton invalide ou expiré.');
  }
  req.utilisateur = { compteId: contenu.sub, role: contenu.role };
  next();
}
```

Ordre dans Express : déclarer `app.post('/auth/token', …)` (et toute autre route publique) **avant**
`app.use(authentifier)`.

## 2. Rôles et propriété (401 ou 403)

- **401** : on ne sait pas qui appelle (+ `WWW-Authenticate: Bearer`).
- **403** : on sait qui appelle, mais il n'a pas le droit.

| Rôle | Lire | Modifier |
|---|---|---|
| CLIENT | ses propres comptes et ressources | ses propres ressources |
| AGENT | tout | rien, sauf son action métier (valider un retrait) |
| ADMIN | tout | tout |

```js
const estTitulaire = (u, id) => u.role === 'CLIENT' && u.compteId === id;
const peutLire = (u, id) => ['ADMIN', 'AGENT'].includes(u.role) || estTitulaire(u, id);
const peutModifier = (u, id) => u.role === 'ADMIN' || estTitulaire(u, id);
```

- Lister explicitement les rôles autorisés : un rôle inconnu n'a aucun droit.
- Contrôler les droits **avant** de chercher la ressource, pour ne pas révéler son existence.
- Dans une liste, filtrer par droits dans la requête : `id = ANY($1)` pour un client, aucun filtre pour un agent.

## 3. Codes PIN et secrets

- Stocker les PIN hachés avec un sel : `scrypt$sel$empreinte`. Comparer avec `timingSafeEqual`, en temps constant.
- Pour un identifiant inconnu, calculer quand même un hachage factice. Sinon, la réponse rapide révèle que le
  numéro n'existe pas.

```js
const PIN_FICTIF = hacherPin('0000');

verifierLimite(corps.telephone);
noterEchec(corps.telephone);                       // compté avant d'attendre (voir section 4)
const compte = await identifiantsDe(corps.telephone);
const pinValide = await verifierPin(corps.code_pin, compte ? compte.pinHache : await PIN_FICTIF);
if (!compte || !pinValide) throw nonAuthentifie('Téléphone ou code PIN incorrect.');
effacerEchecs(corps.telephone);                    // réussite : on repart de zéro
```

- Un secret à usage unique (code de retrait) n'est renvoyé qu'une fois, dans la réponse 201, jamais par un `GET`.
- Aucun secret dans le code, le dépôt ou l'image Docker : variables d'environnement, `.env` ignoré par Git et par
  `.dockerignore`.

## 4. Limitation de débit

5 échecs en 60 s pour une même clé, puis 429 `LIMITE_DEBIT` avec `Retry-After` (le temps restant avant que l'échec
le plus ancien sorte de la fenêtre).

- Clé de connexion : le téléphone.
- Clé pour les codes de retrait : `retrait:<id de l'agent>`. Un agent qui essaie des codes au hasard est bloqué, les
  autres agents ne le sont pas.
- **Compter l'essai tout de suite, avant le premier `await`**, puis le retirer s'il réussit. Si on note l'échec
  seulement après le contrôle asynchrone (hachage du PIN, requête SQL), des milliers de requêtes envoyées en même
  temps passent toutes `verifierLimite` avant que le premier échec soit noté, et la limite ne sert plus à rien.
  Vérifié : 50 connexions simultanées avec un mauvais PIN donnent 5 × 401 et 45 × 429.
- Pour la connexion, une réussite efface tous les échecs. Pour les codes de retrait, on retire seulement l'essai
  qui a trouvé un code existant (`retirerEchec(cle, essai)`) : sinon, des réussites intercalées remettraient le
  compteur à zéro.
- Une clé par numéro permet à un tiers de bloquer un compte une minute. En production, ajouter une limite par
  adresse IP.
- En mémoire, le compteur est propre à chaque processus. Avec plusieurs instances, le ranger dans PostgreSQL ou
  Redis.

## 5. Idempotence

Une création qui débite de l'argent doit supporter qu'on la renvoie : réseau coupé, double clic.

- En-tête `Idempotency-Key` obligatoire, de 8 à 64 caractères.
- Clé rangée **par utilisateur** (`<compte du jeton>:<clé>`) : deux clients qui choisissent la même clé ne se gênent
  pas.
- Empreinte du corps (les champs utiles, dans un ordre fixe) :
  - même clé et même corps : **200**, `Idempotency-Replayed: true`, réponse d'origine, aucun nouveau débit ;
  - même clé et autre corps : **409** `IDEMPOTENCE_CONFLIT`.
- On garde la clé 24 h, et seulement pour les créations réussies : après une erreur, le client peut réessayer avec la
  même clé.

Avec PostgreSQL, on réserve la clé **dans la même transaction** que la création :

```sql
INSERT INTO idempotence (cle, empreinte, created_at, updated_at) VALUES ($1, $2, now(), now())
ON CONFLICT (cle) DO UPDATE SET empreinte = EXCLUDED.empreinte, created_at = now(), updated_at = now(), reponse = NULL
  WHERE idempotence.created_at < now() - interval '24 hours'   -- clé expirée : réutilisable
RETURNING cle;
```

- Une ligne renvoyée : clé neuve, on crée, puis `UPDATE idempotence SET reponse = $2`, et on valide (`COMMIT`).
- Pas de ligne : on lit `empreinte` et `reponse`. Si l'empreinte diffère, 409 ; sinon, on rejoue la réponse.
- Huit requêtes simultanées avec la même clé : PostgreSQL fait attendre les sept dernières sur l'index unique,
  jusqu'à la fin de la première. Résultat : un 201 et sept 200.
- Si la création échoue, l'annulation de la transaction (`ROLLBACK`) libère la clé.
- Utiliser une colonne `json` (et non `jsonb`) pour rejouer la réponse avec l'ordre de clés d'origine.

## 6. ETag, `If-None-Match` et `If-Match`

- ETag fort = empreinte SHA-256 du JSON renvoyé : `"${sha256(JSON.stringify(ressource)).slice(0, 22)}"`. Désactiver
  l'ETag automatique du framework (`app.set('etag', false)`) pour garder la maîtrise.
- `GET` avec `If-None-Match` qui correspond : **304** sans corps. La comparaison est faible : on ignore `W/`, et on
  accepte `*` et une liste.
- `PATCH` ou action avec `If-Match` : comparaison forte. Si la version ne correspond plus : **412**
  `VERSION_OBSOLETE`. L'en-tête reste facultatif.
- L'objet renvoyé par la création et celui relu ensuite doivent avoir les mêmes clés, dans le même ordre, avec les
  mêmes formats. Sinon, l'ETag change sans que la ressource ait changé.
- Avec une base : vérifier `If-Match` **dans** la transaction, après le `SELECT … FOR UPDATE`.

## 7. Concurrence

**Données en mémoire (Node.js)** : un bloc sans `await` s'exécute sans être interrompu. Lire le solde, vérifier et
débiter sans `await` entre les deux forme donc une section critique.

**Avec une base**, chaque requête est un `await`. Il faut des transactions et des verrous de ligne :

```js
const { vue } = await transaction(async () => {
  const compte = await compteExistant(id, { verrou: true }); // SELECT … FOR UPDATE
  // lire le cumul du jour, vérifier le solde, débiter, insérer…
});
```

- La création d'un transfert verrouille la ligne du **compte** : deux transferts du même compte passent l'un après
  l'autre et ne lisent jamais le même solde.
- L'annulation verrouille la ligne du **transfert** : sur six annulations simultanées, une seule rembourse, et les
  cinq autres reçoivent 409.
- La validation d'un code verrouille la ligne du **retrait** : une seule validation réussit.
- **Interblocages** : verrouiller toujours dans le même ordre, et peu de lignes à la fois. Une tâche de fond traite
  un élément par transaction, avec `FOR UPDATE SKIP LOCKED LIMIT 1`.
- **Vérifier par un test** : lancer N requêtes en parallèle (`curl … &` puis `wait` sur leurs numéros de processus,
  ou un `ThreadPoolExecutor` en Python), puis contrôler les statuts et le solde final. Répéter plusieurs fois : un
  problème de concurrence ne se montre pas à chaque essai.
