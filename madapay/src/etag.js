const { createHash } = require('node:crypto');
const { versionObsolete } = require('./problemes');

const etagDe = (ressource) =>
  `"${createHash('sha256').update(JSON.stringify(ressource)).digest('base64url').slice(0, 22)}"`;

const valeurs = (entete) => entete.split(',').map((v) => v.trim());

const nonModifie = (req, etag) =>
  valeurs(req.get('If-None-Match') ?? '').some((v) => v === '*' || v.replace(/^W\//, '') === etag); // comparaison faible

function verifierIfMatch(req, ressource) {
  const entete = req.get('If-Match');
  if (entete === undefined) return;
  const etag = etagDe(ressource);
  if (!valeurs(entete).some((v) => v === '*' || v === etag)) throw versionObsolete();
}

module.exports = { etagDe, nonModifie, verifierIfMatch };
