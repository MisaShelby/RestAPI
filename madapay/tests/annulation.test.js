jest.mock('../src/donnees', () => ({
  montantSortiLeJour: jest.fn(),
  modifierSolde: jest.fn(),
  insererTransfert: jest.fn(),
  marquerAnnule: jest.fn(),
  enregistrerTransaction: jest.fn(),
}));

const donnees = require('../src/donnees');
const { annulerTransfert } = require('../src/serviceTransfert');
const { FENETRE_ANNULATION_S } = require('../src/regles');

const CREE_LE = '2026-11-27T10:00:00.000Z';
const apres = (secondes) => new Date(Date.parse(CREE_LE) + secondes * 1000);
const nouveauTransfert = (statut) => ({
  id: 't-1', compte_source_id: 'compte-1', montant: 20000, frais: 300, total_debite: 20300, statut, cree_le: CREE_LE,
});

beforeEach(() => jest.clearAllMocks());

describe('annulation', () => {
  test.each([1, FENETRE_ANNULATION_S - 1])('EN_ATTENTE depuis %i s : annulé et remboursé', async (secondes) => {
    const t = nouveauTransfert('EN_ATTENTE');
    const date = apres(secondes).toISOString();

    await annulerTransfert(t, apres(secondes));
    expect(t.statut).toBe('ANNULEE');
    expect(donnees.modifierSolde).toHaveBeenCalledWith('compte-1', 20300);
    expect(donnees.marquerAnnule).toHaveBeenCalledWith('t-1', date);
    expect(donnees.enregistrerTransaction).toHaveBeenCalledWith('compte-1', 't-1', 'REMBOURSEMENT', 20300, date);
  });

  test.each([
    ['délai dépassé, devenu REUSSIE', 'EN_ATTENTE', FENETRE_ANNULATION_S],
    ['déjà ANNULEE', 'ANNULEE', 10],
  ])('plus EN_ATTENTE (%s) : refusé en 409', async (_, statut, secondes) => {
    const t = nouveauTransfert(statut);

    await expect(annulerTransfert(t, apres(secondes)))
      .rejects.toMatchObject({ status: 409, code: 'TRANSFERT_NON_ANNULABLE' });
    expect(t.statut).toBe(statut);
    expect(donnees.modifierSolde).not.toHaveBeenCalled();
    expect(donnees.marquerAnnule).not.toHaveBeenCalled();
    expect(donnees.enregistrerTransaction).not.toHaveBeenCalled();
  });
});
