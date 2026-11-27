const { interdit } = require('./problemes');

const estTitulaire = (utilisateur, compteId) =>
  utilisateur.role === 'CLIENT' && utilisateur.compteId === compteId;

const peutLire = (utilisateur, compteId) =>
  ['ADMIN', 'AGENT'].includes(utilisateur.role) || estTitulaire(utilisateur, compteId);

const peutModifier = (utilisateur, compteId) =>
  utilisateur.role === 'ADMIN' || estTitulaire(utilisateur, compteId);

function comptesVisibles(utilisateur) {
  if (['ADMIN', 'AGENT'].includes(utilisateur.role)) return null;
  return utilisateur.role === 'CLIENT' ? [utilisateur.compteId] : [];
}

function exigerLecture(req, compteId) {
  if (!peutLire(req.utilisateur, compteId)) throw interdit("Ce compte n'est pas le vôtre.");
}

function refuserLectureSeule(req) {
  if (req.utilisateur.role === 'AGENT') throw interdit('Le rôle AGENT ne peut pas faire cette opération.');
}

function exigerAgent(req) {
  if (!['AGENT', 'ADMIN'].includes(req.utilisateur.role)) {
    throw interdit('Seul un agent ou un administrateur peut valider un retrait.');
  }
}

function exigerModification(req, compteId) {
  refuserLectureSeule(req);
  if (!peutModifier(req.utilisateur, compteId)) throw interdit("Ce compte n'est pas le vôtre.");
}

module.exports = {
  comptesVisibles, exigerLecture, refuserLectureSeule, exigerModification, exigerAgent,
};
