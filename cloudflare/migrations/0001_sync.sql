CREATE TABLE sessions (
  digest TEXT PRIMARY KEY NOT NULL,
  expires INTEGER NOT NULL
);

CREATE TABLE trip_vault (
  owner TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  payload BLOB NOT NULL
);
