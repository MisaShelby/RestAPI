# Mise en production

Sommaire :

1. Architecture en couches
2. Gestionnaire d'erreurs unique
3. Tests unitaires
4. Tests HTTP et de conformité
5. PostgreSQL
6. Docker Compose
7. Test de charge
8. Livraison

## 1. Architecture en couches

```
route       → HTTP : droits, validation du corps, transaction, statut et en-têtes de la réponse
service     → règles métier : montant minimal, plafond, frais, solde, débit, statuts
données     → requêtes SQL, et seulement elles
problemes   → ErreurApi, fabriques d'erreurs, gestionnaire unique
```

Le service ne connaît ni `req` ni `res`. Il reçoit des objets simples et la date (`maintenant = new Date()`), et
appelle les fonctions de données. On peut donc le tester sans serveur et sans base, en remplaçant le module de
données. Les contrôles communs à plusieurs opérations vont dans une seule fonction, réutilisée partout.
Exemple : `controlerSortie(compte, montant, maintenant)` pour les transferts et les retraits.

## 2. Gestionnaire d'erreurs unique

Les routes lèvent des erreurs (`throw interdit(…)`) et n'écrivent jamais de réponse d'erreur. Un seul module
transforme toute erreur en `application/problem+json` :

```js
function versErreurApi(err) {
  if (err instanceof ErreurApi) return err;
  if (err?.type === 'entity.parse.failed') return erreurValidation([{ champ: 'corps', message: 'JSON mal formé.' }]);
  if (err?.code === '23505') return conflit('Cette ressource existe déjà.'); // contrainte UNIQUE
  if (err?.status >= 400 && err.status < 500) return new ErreurApi(err.status, 'VALIDATION', err.message);
  return new ErreurApi(500, 'ERREUR_INTERNE', 'Erreur inattendue côté serveur.');
}

function routeInconnue(req) {
  throw introuvable(`La route ${req.method} ${req.path} n'existe pas.`);
}

function gestionnaireErreurs(err, req, res, next) {          // 4 paramètres : gestionnaire d'erreurs pour Express
  if (res.headersSent) return next(err);
  const erreur = versErreurApi(err);
  if (erreur.status >= 500) console.error(err);              // la pile reste côté serveur
  if (erreur.entetes) res.set(erreur.entetes);               // WWW-Authenticate, Retry-After
  res.status(erreur.status).type('application/problem+json').json({
    type: `https://exemple.test/erreurs/${erreur.code.toLowerCase().replaceAll('_', '-')}`,
    title: TITRES[erreur.code] || 'Erreur', status: erreur.status, code: erreur.code,
    instance: req.originalUrl, detail: erreur.message, ...(erreur.erreurs && { erreurs: erreur.erreurs }),
  });
}
// à la fin de server.js, après toutes les routes :
app.use(routeInconnue);
app.use(gestionnaireErreurs);
```

Pour vérifier : `grep` de `status(4`, `status(5` et `problem+json` en dehors de ce module ; il ne doit rien rester.

## 3. Tests unitaires

Les tests unitaires n'utilisent ni réseau ni base. Avec Jest, on remplace le module de données :

```js
jest.mock('../src/donnees', () => ({
  montantSortiLeJour: jest.fn(), modifierSolde: jest.fn(), insererTransfert: jest.fn(), enregistrerTransaction: jest.fn(),
}));
const donnees = require('../src/donnees');

test('un transfert qui dépasse le plafond est refusé sans débit', async () => {
  donnees.montantSortiLeJour.mockResolvedValue(1900000);
  await expect(creerTransfert(compte, beneficiaire, { montant: 200000 }))
    .rejects.toMatchObject({ status: 422, code: 'PLAFOND_DEPASSE' });
  expect(donnees.modifierSolde).not.toHaveBeenCalled();
});
```

Les cas à couvrir au minimum :

- **les calculs aux bornes** : frais à 1 000, 1 001, 2 000 et 33 333 ; plafond atteint exactement, puis 1 de trop ;
- **chaque refus**, en vérifiant qu'**aucune écriture** n'a eu lieu ;
- **les règles qui dépendent du temps**, à 1 s, à la dernière seconde permise et à la limite, avec une date injectée ;
- **les états interdits** : déjà annulé, déjà utilisé, expiré.

Pour s'assurer que les tests servent à quelque chose, introduire exprès un bug (`>` changé en `>=`, une condition
supprimée), vérifier qu'au moins un test échoue, puis remettre le code.

## 4. Tests HTTP et de conformité

- Une suite HTTP (pytest + httpx, ou supertest) parle à l'API démarrée et vérifie les statuts, le format des erreurs
  et les règles. On la lance sur une **base neuve**, car certains tests consomment le plafond du jour ou les soldes.
- Un script de démonstration (bash + curl + jq) joue le scénario complet et chaque erreur. Il sert à la vérification
  à la main, à la vidéo et à la documentation.
- Dans un script bash qui lance un serveur en arrière-plan, ne jamais faire `wait` sans argument : il attendrait le
  serveur. Attendre les numéros de processus voulus, avec `wait "${pids[@]}"`.

## 5. PostgreSQL

- `schema.sql` avec `CREATE TABLE IF NOT EXISTS`, joué à chaque démarrage. Si la table principale est vide, on charge
  `seed.json` (PIN hachés), le tout sous `pg_advisory_xact_lock` pour qu'un seul processus le fasse.
- Une colonne `seq bigserial` dans chaque table donne l'ordre d'insertion, utile pour paginer et départager.
- Contraintes utiles : `UNIQUE (compte_id, telephone)` (doublons), `CHECK (solde >= 0)` (dernier filet),
  `CHECK (num_nonnulls(transfert_id, retrait_id) = 1)` (une ligne liée à une seule opération).
- Types : régler les parseurs du pilote `pg` pour que `bigint` soit un nombre et `timestamptz` une chaîne ISO. Les
  ETag restent alors stables entre une création et une lecture.

```js
types.setTypeParser(types.builtins.INT8, Number);
const lireDate = types.getTypeParser(types.builtins.TIMESTAMPTZ);
types.setTypeParser(types.builtins.TIMESTAMPTZ, (texte) => lireDate(texte).toISOString());
```

- Transactions sans passer le client partout, grâce à `AsyncLocalStorage` :

```js
const transactionEnCours = new AsyncLocalStorage();
const requete = (texte, valeurs) => (transactionEnCours.getStore() ?? pool).query(texte, valeurs);

async function transaction(travail) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultat = await transactionEnCours.run(client, travail);
    await client.query('COMMIT');
    return resultat;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
```

- Le pilote lit `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` et `PGDATABASE` tout seul.
- Après un changement de `schema.sql`, `CREATE TABLE IF NOT EXISTS` ne modifie rien : il faut une base neuve
  (`docker compose down -v`) ou une migration.

## 6. Docker Compose

`Dockerfile` :

```dockerfile
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js ./
COPY src ./src
USER node
EXPOSE 8080
CMD ["node", "server.js"]
```

`docker-compose.yml`, version courte :

```yaml
services:
  db:
    image: postgres:17-alpine
    environment:
      POSTGRES_DB: madapay
      POSTGRES_USER: madapay
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?POSTGRES_PASSWORD manquant dans .env}
    volumes: [donnees-postgres:/var/lib/postgresql/data]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U madapay -d madapay"], interval: 2s, retries: 30 }
  api:
    build: .
    init: true                     # transmet l'arrêt à Node.js
    ports: ["8080:8080"]
    environment:
      JWT_SECRET: ${JWT_SECRET:?JWT_SECRET manquant dans .env}
      PGHOST: db
      PGUSER: madapay
      PGDATABASE: madapay
      PGPASSWORD: ${POSTGRES_PASSWORD:?}
    depends_on: { db: { condition: service_healthy } }
volumes:
  donnees-postgres:
```

- `${VAR:?message}` : `docker compose` refuse de démarrer si le secret manque, au lieu de partir avec une valeur vide.
- `.dockerignore` : `node_modules`, `tests`, `.env`.
- `docker compose down -v && docker compose up -d --build` : base neuve. Un simple redémarrage garde les données.
- Pannes déjà rencontrées :
  - `permission denied` sur `/var/run/docker.sock` : l'utilisateur n'a pas encore le groupe `docker`
    (`newgrp docker`, ou se reconnecter) ;
  - téléchargement d'image qui échoue sur un réseau instable : réessayer, ou prendre l'image officielle sur le miroir
    `public.ecr.aws/docker/library/<image>` puis la renommer avec `docker tag`.

## 7. Test de charge

```bash
ab -n 200 -c 20 -H "Authorization: Bearer $TOKEN" http://localhost:8080/comptes/$ID
```

On peut aussi utiliser `hey -n 200 -c 20` ou un script k6. Il faut lire trois valeurs :

- `Failed requests` ;
- la ligne `Non-2xx responses`, absente s'il n'y a pas d'erreur ;
- la ligne `95%`.

Pour trouver une piste d'amélioration à partir de mesures, pas au hasard :

- une requête à la fois (`-c 1`) donne le temps de travail réel ;
- avec `-c 20`, la médiane vaut à peu près « 20 ÷ débit » : c'est de l'attente ;
- `-k` (connexions gardées ouvertes) montre si l'ouverture des connexions coûte cher ;
- `docker stats` pendant une charge plus longue montre qui sature. Node.js plafonne à un cœur, d'où la piste « un
  processus par cœur » (`cluster` ou plusieurs conteneurs derrière nginx), à condition de sortir les états gardés en
  mémoire, comme le limiteur.

Noter les chiffres (requêtes/s, médiane, 95e centile, 5xx) et la piste dans `PERFORMANCE.md`.

## 8. Livraison

- `README.md` : démarrage avec Docker, variables d'environnement, organisation du code, choix d'implémentation et
  limites connues.
- `.env.example` fourni, `.env` jamais rendu. Retirer `node_modules`, `.venv` et `__pycache__` d'une archive.
- Un bilan des tests produit sur une base neuve (`pytest … | tee bilan.txt`).
- Un journal d'usage de l'IA, s'il est demandé : invite, résultat, modifications, pour chaque usage.
