const { limiteDebit } = require('./problemes');

const MAX_ECHECS = 5;
const FENETRE_MS = 60 * 1000;
const echecs = new Map();

const echecsRecents = (cle, maintenant) =>
  (echecs.get(cle) || []).filter((date) => maintenant - date < FENETRE_MS);

function verifierLimite(cle, quoi) {
  const maintenant = Date.now();
  const recents = echecsRecents(cle, maintenant);
  if (recents.length >= MAX_ECHECS) {
    throw limiteDebit(Math.ceil((recents[0] + FENETRE_MS - maintenant) / 1000), quoi); // fin du plus ancien
  }
}

function noterEchec(cle) {
  const maintenant = Date.now();
  echecs.set(cle, [...echecsRecents(cle, maintenant), maintenant]);
  return maintenant;
}

function retirerEchec(cle, date) {
  const liste = echecs.get(cle) || [];
  const position = liste.indexOf(date);
  if (position >= 0) liste.splice(position, 1);
}

const effacerEchecs = (cle) => echecs.delete(cle);

setInterval(() => {
  const maintenant = Date.now();
  for (const cle of echecs.keys()) {
    if (echecsRecents(cle, maintenant).length === 0) echecs.delete(cle);
  }
}, FENETRE_MS).unref();

module.exports = {
  verifierLimite, noterEchec, retirerEchec, effacerEchecs,
};
