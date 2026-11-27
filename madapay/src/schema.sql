CREATE TABLE IF NOT EXISTS comptes (
  seq                bigserial UNIQUE,
  id                 uuid PRIMARY KEY,
  telephone          text NOT NULL UNIQUE,
  titulaire          text NOT NULL,
  solde              bigint NOT NULL CHECK (solde >= 0),
  plafond_journalier bigint NOT NULL,
  role               text NOT NULL CHECK (role IN ('CLIENT', 'AGENT', 'ADMIN')),
  pin_hache          text NOT NULL,
  created_at         timestamptz NOT NULL,
  updated_at         timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS beneficiaires (
  seq        bigserial UNIQUE,
  id         uuid PRIMARY KEY,
  compte_id  uuid NOT NULL REFERENCES comptes (id),
  nom        text NOT NULL,
  telephone  text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (compte_id, telephone)
);

CREATE TABLE IF NOT EXISTS transferts (
  seq              bigserial UNIQUE,
  id               uuid PRIMARY KEY,
  compte_source_id uuid NOT NULL REFERENCES comptes (id),
  beneficiaire_id  uuid NOT NULL,
  montant          bigint NOT NULL CHECK (montant > 0),
  frais            bigint NOT NULL,
  total_debite     bigint NOT NULL,
  motif            text,
  statut           text NOT NULL,
  created_at       timestamptz NOT NULL,
  updated_at       timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS transferts_compte_date ON transferts (compte_source_id, created_at);

CREATE TABLE IF NOT EXISTS retraits (
  seq          bigserial UNIQUE,
  id           uuid PRIMARY KEY,
  compte_id    uuid NOT NULL REFERENCES comptes (id),
  montant      bigint NOT NULL CHECK (montant > 0),
  frais        bigint NOT NULL,
  total_debite bigint NOT NULL,
  code         text NOT NULL UNIQUE,
  statut       text NOT NULL CHECK (statut IN ('EN_ATTENTE', 'VALIDE', 'EXPIRE')),
  expire_le    timestamptz NOT NULL,
  valide_le    timestamptz,
  valide_par   uuid REFERENCES comptes (id),
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS retraits_compte_date ON retraits (compte_id, created_at);
CREATE INDEX IF NOT EXISTS retraits_a_expirer ON retraits (expire_le) WHERE statut = 'EN_ATTENTE';

CREATE TABLE IF NOT EXISTS transactions (
  seq          bigserial PRIMARY KEY,
  id           uuid NOT NULL UNIQUE,
  compte_id    uuid NOT NULL REFERENCES comptes (id),
  transfert_id uuid REFERENCES transferts (id),
  retrait_id   uuid REFERENCES retraits (id),
  type         text NOT NULL,
  montant      bigint NOT NULL,
  date         timestamptz NOT NULL,
  CHECK (num_nonnulls(transfert_id, retrait_id) = 1)
);
CREATE INDEX IF NOT EXISTS transactions_compte ON transactions (compte_id);

CREATE TABLE IF NOT EXISTS idempotence (
  cle        text PRIMARY KEY,
  empreinte  text NOT NULL,
  reponse    json,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
