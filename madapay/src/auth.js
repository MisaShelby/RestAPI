const jwt = require('jsonwebtoken');
const { identifiantsDe } = require('./donnees');
const { hacherPin, verifierPin } = require('./pin');
const { verifierLimite, noterEchec, effacerEchecs } = require('./limiteur');
const { nonAuthentifie } = require('./problemes');
const {
  MESSAGE_TELEPHONE, estTelephone, lireCorps, refuserChampsInconnus, leverSiErreurs,
} = require('./validation');

const SECRET = process.env.JWT_SECRET;
const DUREE_JETON_S = 3600;
const PIN_FICTIF = hacherPin('0000');

function verifierIdentifiants(corps) {
  const erreurs = [];
  refuserChampsInconnus(corps, ['telephone', 'code_pin'], erreurs);
  if (!estTelephone(corps.telephone)) {
    erreurs.push({ champ: 'telephone', message: MESSAGE_TELEPHONE });
  }
  if (typeof corps.code_pin !== 'string' || !/^\d{4}$/.test(corps.code_pin)) {
    erreurs.push({ champ: 'code_pin', message: 'Le code PIN comporte exactement 4 chiffres.' });
  }
  leverSiErreurs(erreurs);
}

async function connexion(req, res) {
  const corps = lireCorps(req);
  verifierIdentifiants(corps);
  verifierLimite(corps.telephone);
  noterEchec(corps.telephone); // compté avant d'attendre

  const compte = await identifiantsDe(corps.telephone);
  const pinValide = await verifierPin(corps.code_pin, compte ? compte.pinHache : await PIN_FICTIF); // même durée
  if (!compte || !pinValide) throw nonAuthentifie('Téléphone ou code PIN incorrect.');
  effacerEchecs(corps.telephone);

  const jeton = jwt.sign({ role: compte.role }, SECRET, {
    subject: compte.compteId, expiresIn: DUREE_JETON_S, algorithm: 'HS256',
  });
  res.set('Cache-Control', 'no-store');
  res.json({ access_token: jeton, token_type: 'Bearer', expires_in: DUREE_JETON_S, role: compte.role });
}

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

module.exports = { connexion, authentifier };
