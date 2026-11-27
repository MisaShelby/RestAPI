const { erreurValidation } = require('./problemes');

const REGEX_TELEPHONE = /^03[2348]\d{7}$/;
const REGEX_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGE_TELEPHONE = 'Le numéro doit comporter 10 chiffres et commencer par 032, 033, 034 ou 038.';

const estTelephone = (valeur) => typeof valeur === 'string' && REGEX_TELEPHONE.test(valeur);
const estUuid = (valeur) => typeof valeur === 'string' && REGEX_UUID.test(valeur);

function lireCorps(req) {
  const corps = req.body ?? {};
  if (typeof corps !== 'object' || Array.isArray(corps)) {
    throw erreurValidation([{ champ: 'corps', message: 'Le corps doit être un objet JSON.' }]);
  }
  return corps;
}

function refuserChampsInconnus(corps, autorises, erreurs) {
  for (const champ of Object.keys(corps)) {
    if (!autorises.includes(champ)) erreurs.push({ champ, message: 'Champ inconnu.' });
  }
}

function verifierUuidObligatoire(corps, champ, erreurs) {
  if (!(champ in corps)) {
    erreurs.push({ champ, message: `${champ} est obligatoire.` });
  } else if (!estUuid(corps[champ])) {
    erreurs.push({ champ, message: `${champ} doit être un UUID.` });
  }
}

function verifierMontant(corps, erreurs) {
  if (!('montant' in corps)) {
    erreurs.push({ champ: 'montant', message: 'Le montant est obligatoire.' });
  } else if (!Number.isSafeInteger(corps.montant) || corps.montant < 1) {
    erreurs.push({ champ: 'montant', message: 'Le montant doit être un entier strictement positif, en Ariary.' });
  }
}

function lireEntier(valeur, defaut, min, max) {
  if (valeur === undefined) return defaut;
  if (!/^-?\d+$/.test(String(valeur))) return null;
  const n = Number(valeur);
  return n >= min && n <= max ? n : null;
}

function lirePagination(query, erreurs) {
  const page = lireEntier(query.page, 1, 1, Number.MAX_SAFE_INTEGER);
  const taille = lireEntier(query.taille, 20, 1, 100);
  if (page === null) erreurs.push({ champ: 'page', message: 'page doit être un entier supérieur ou égal à 1.' });
  if (taille === null) erreurs.push({ champ: 'taille', message: 'taille doit être un entier entre 1 et 100.' });
  return { page, taille };
}

function paginer(liste, page, taille) {
  const debut = (page - 1) * taille;
  return { page, taille, total: liste.length, elements: liste.slice(debut, debut + taille) };
}

function leverSiErreurs(erreurs) {
  if (erreurs.length > 0) throw erreurValidation(erreurs);
}

module.exports = {
  MESSAGE_TELEPHONE, estTelephone, estUuid, lireCorps, refuserChampsInconnus, verifierUuidObligatoire,
  verifierMontant, lirePagination, paginer, leverSiErreurs,
};
