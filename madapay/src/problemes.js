const TITRES = {
  VALIDATION: 'Requête invalide',
  NON_AUTHENTIFIE: 'Non authentifié',
  INTERDIT: 'Accès interdit',
  INTROUVABLE: 'Ressource introuvable',
  CONFLIT: 'Conflit',
  IDEMPOTENCE_CONFLIT: "Conflit d'idempotence",
  VERSION_OBSOLETE: 'Précondition échouée',
  MONTANT_TROP_FAIBLE: 'Montant trop faible',
  SOLDE_INSUFFISANT: 'Solde insuffisant',
  PLAFOND_DEPASSE: 'Plafond journalier dépassé',
  TRANSFERT_NON_ANNULABLE: 'Transfert non annulable',
  CODE_RETRAIT_INCONNU: 'Code de retrait inconnu',
  RETRAIT_DEJA_VALIDE: 'Code de retrait déjà utilisé',
  RETRAIT_EXPIRE: 'Code de retrait expiré',
  LIMITE_DEBIT: 'Trop de requêtes',
  ERREUR_INTERNE: 'Erreur interne',
};

class ErreurApi extends Error {
  constructor(status, code, detail, { erreurs, entetes } = {}) {
    super(detail);
    this.status = status;
    this.code = code;
    this.erreurs = erreurs;
    this.entetes = entetes;
  }
}

const erreurValidation = (erreurs, detail = 'Un ou plusieurs champs sont invalides.') =>
  new ErreurApi(400, 'VALIDATION', detail, { erreurs });
const nonAuthentifie = (detail) =>
  new ErreurApi(401, 'NON_AUTHENTIFIE', detail, { entetes: { 'WWW-Authenticate': 'Bearer' } });
const interdit = (detail) => new ErreurApi(403, 'INTERDIT', detail);
const introuvable = (detail, code = 'INTROUVABLE') => new ErreurApi(404, code, detail);
const conflit = (detail, code = 'CONFLIT') => new ErreurApi(409, code, detail);
const versionObsolete = () =>
  new ErreurApi(412, 'VERSION_OBSOLETE', 'La ressource a changé depuis votre dernière lecture (If-Match).');
const erreurMetier = (code, detail) => new ErreurApi(422, code, detail);
const limiteDebit = (secondes, quoi = 'de connexion') =>
  new ErreurApi(429, 'LIMITE_DEBIT', `Trop d'échecs ${quoi}. Réessayez dans ${secondes} s.`,
    { entetes: { 'Retry-After': String(secondes) } });

function versErreurApi(err) {
  if (err instanceof ErreurApi) return err;
  if (err?.type === 'entity.parse.failed') {
    return erreurValidation([{ champ: 'corps', message: 'JSON mal formé.' }],
      "Le corps de la requête n'est pas un JSON valide.");
  }
  if (err?.code === '23505') return conflit('Cette ressource existe déjà.'); // contrainte UNIQUE
  if (err?.status >= 400 && err.status < 500) return new ErreurApi(err.status, 'VALIDATION', err.message);
  return new ErreurApi(500, 'ERREUR_INTERNE', 'Erreur inattendue côté serveur.');
}

function routeInconnue(req) {
  throw introuvable(`La route ${req.method} ${req.path} n'existe pas.`);
}

function gestionnaireErreurs(err, req, res, next) {
  if (res.headersSent) return next(err);
  const erreur = versErreurApi(err);
  if (erreur.status >= 500) console.error(err);
  if (erreur.entetes) res.set(erreur.entetes);

  const corps = {
    type: `https://madapay.example/erreurs/${erreur.code.toLowerCase().replaceAll('_', '-')}`,
    title: TITRES[erreur.code] || 'Erreur',
    status: erreur.status,
    code: erreur.code,
    instance: req.originalUrl,
  };
  if (erreur.message) corps.detail = erreur.message;
  if (erreur.erreurs) corps.erreurs = erreur.erreurs;
  res.status(erreur.status).type('application/problem+json').json(corps);
}

module.exports = {
  ErreurApi, erreurValidation, nonAuthentifie, interdit, introuvable, conflit, versionObsolete, erreurMetier, limiteDebit,
  routeInconnue, gestionnaireErreurs,
};
