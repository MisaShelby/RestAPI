const MONTANT_MINIMAL = 100;
const SEUIL_SANS_FRAIS = 1000;
const FRAIS_MINIMUM = 50;

function lireSecondes(variable, defaut) {
  const valeur = Number(process.env[variable]);
  return Number.isFinite(valeur) && valeur > 0 ? valeur : defaut;
}

const FENETRE_ANNULATION_S = lireSecondes('MADAPAY_FENETRE_ANNULATION', 60);
const DELAI_RETRAIT_S = lireSecondes('MADAPAY_DELAI_RETRAIT', 900);

function calculerFrais(montant) {
  if (montant <= SEUIL_SANS_FRAIS) return 0;
  return Math.max(FRAIS_MINIMUM, Math.floor((montant * 15 + 999) / 1000)); // 1,5 % arrondi supérieur
}

const formatAr = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} Ar`; // 25375 -> 25 375 Ar

function statutCourant(transfert, maintenant = Date.now()) {
  const age = maintenant - Date.parse(transfert.cree_le);
  if (transfert.statut === 'EN_ATTENTE' && age >= FENETRE_ANNULATION_S * 1000) return 'REUSSIE';
  return transfert.statut;
}

function statutRetrait(retrait, maintenant = Date.now()) {
  if (retrait.statut === 'EN_ATTENTE' && maintenant >= Date.parse(retrait.expire_le)) return 'EXPIRE';
  return retrait.statut;
}

module.exports = {
  MONTANT_MINIMAL, FENETRE_ANNULATION_S, DELAI_RETRAIT_S, calculerFrais, formatAr, statutCourant, statutRetrait,
};
