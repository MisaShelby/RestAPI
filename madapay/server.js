const express = require('express');
const { initialiser } = require('./src/donnees');
const { routeInconnue, gestionnaireErreurs } = require('./src/problemes');
const { connexion, authentifier } = require('./src/auth');
const retraits = require('./src/retraits');

if ((process.env.JWT_SECRET ?? '').length < 32) {
  console.error('JWT_SECRET manquant ou trop court (32 caractères minimum). Exemple : JWT_SECRET=$(openssl rand -hex 32) npm start');
  process.exit(1);
}

const PORT = process.env.PORT || 8080;
const app = express();
app.set('etag', false);
app.disable('x-powered-by');
const lireJson = express.json({ type: ['application/json', 'application/merge-patch+json'] });

app.post('/auth/token', lireJson, connexion);
app.use(authentifier, lireJson);

app.use(require('./src/comptes'));
app.use(require('./src/beneficiaires'));
app.use(require('./src/transferts'));
app.use(require('./src/historique'));
app.use(retraits.router);

app.use(routeInconnue);
app.use(gestionnaireErreurs);

initialiser()
  .then((nombreComptes) => {
    setInterval(() => {
      retraits.traiterRetraitsExpires().catch((err) => console.error(`Retraits expirés : ${err.message}`));
    }, 5000).unref();
    app.listen(PORT, (err) => {
      if (err) {
        console.error(`Impossible de démarrer sur le port ${PORT} : ${err.message}`);
        process.exit(1);
      }
      console.log(`MadaPay écoute sur http://localhost:${PORT} (${nombreComptes} comptes en base)`);
    });
  })
  .catch((err) => {
    console.error(`Base de données inaccessible : ${err.message}`);
    process.exit(1);
  });
