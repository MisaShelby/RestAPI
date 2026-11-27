function erreurDe(fonction) {
  try {
    fonction();
  } catch (erreur) {
    return erreur;
  }
  throw new Error("La fonction n'a levé aucune erreur.");
}

module.exports = { erreurDe };
