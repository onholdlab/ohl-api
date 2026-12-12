CREATE TABLE accounts(
 uid TEXT PRIMARY KEY,
 heroes TEXT NOT NULL DEFAULT '{"traveler":"M","merchant":"M","gatekeeper":"M"}',
 collection TEXT NOT NULL DEFAULT '{}',
 tickets INTEGER NOT NULL DEFAULT 20 CHECK(tickets>=0),
 pity INTEGER NOT NULL DEFAULT 0 CHECK(pity BETWEEN 0 AND 9),
 seq INTEGER NOT NULL DEFAULT 1,
 last_ms INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE sessions(
 hash TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES accounts(uid), expires INTEGER NOT NULL
);
CREATE INDEX sessions_uid ON sessions(uid);
CREATE TABLE draws(
 uid TEXT NOT NULL REFERENCES accounts(uid), idem TEXT NOT NULL, seq INTEGER NOT NULL,
 event TEXT NOT NULL, at_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL CHECK(end_ms>at_ms),
 snapshot TEXT NOT NULL, roll INTEGER NOT NULL CHECK(roll BETWEEN 0 AND 99),
 hero TEXT NOT NULL CHECK(hero IN ('magician','gatekeeper','messenger')),
 pity INTEGER NOT NULL, tickets INTEGER NOT NULL, duplicate INTEGER NOT NULL,
 PRIMARY KEY(uid,idem), UNIQUE(uid,seq)
);
CREATE TRIGGER settle AFTER INSERT ON draws BEGIN
 UPDATE accounts SET
 tickets=tickets-1, seq=seq+1, last_ms=NEW.at_ms,
 pity=CASE WHEN NEW.hero='magician' THEN 0 ELSE pity+1 END,
 heroes=json_insert(heroes,'$.'||NEW.hero,'M'),
 collection=CASE WHEN NEW.duplicate=1 THEN
 json_set(collection,'$.'||NEW.hero,coalesce(json_extract(collection,'$.'||NEW.hero),0)+1)
 ELSE collection END
 WHERE uid=NEW.uid AND seq=NEW.seq AND pity=NEW.pity AND tickets=NEW.tickets
 AND tickets>0 AND last_ms<=NEW.at_ms-1000;
 SELECT CASE WHEN changes()<>1 THEN raise(ABORT,'stale draw') END;
END;
CREATE TRIGGER immutable BEFORE UPDATE ON draws BEGIN
 SELECT raise(ABORT,'immutable');
END;
CREATE TRIGGER retention BEFORE DELETE ON draws
WHEN unixepoch()*1000 < OLD.end_ms+15552000000 BEGIN
 SELECT raise(ABORT,'retained');
END;
CREATE TABLE runs(
 uid TEXT NOT NULL REFERENCES accounts(uid), seed INTEGER NOT NULL,
 version TEXT NOT NULL, team TEXT NOT NULL, mode INTEGER NOT NULL, tier INTEGER NOT NULL,
 expires INTEGER NOT NULL, log TEXT, clear INTEGER, finished INTEGER,
 PRIMARY KEY(uid,seed)
);
CREATE TABLE percentile_bins(
 season TEXT,version TEXT,mode INTEGER,tier INTEGER,metric TEXT,bucket INTEGER,players INTEGER,
 PRIMARY KEY(season,version,mode,tier,metric,bucket)
) WITHOUT ROWID;

-- R5 CUTOVER
CREATE TABLE events(
 event TEXT PRIMARY KEY NOT NULL,
 end_ms INTEGER CHECK(end_ms IS NULL OR (typeof(end_ms)='integer' AND end_ms>0)),
 frozen INTEGER NOT NULL DEFAULT 0 CHECK(frozen IN (0,1))
);
INSERT INTO events(event,end_ms)
 SELECT event,CASE WHEN event NOT LIKE 'demo-v1-%' THEN max(end_ms) END
 FROM draws GROUP BY event;
CREATE TRIGGER no_event_replace BEFORE INSERT ON events
WHEN EXISTS (SELECT 1 FROM events WHERE event=NEW.event) BEGIN
 SELECT raise(ABORT,'update existing event');
END;
CREATE TRIGGER register_event AFTER INSERT ON draws
WHEN NOT EXISTS (SELECT 1 FROM events WHERE event=NEW.event) BEGIN
 INSERT INTO events(event,end_ms)
 VALUES(NEW.event,CASE WHEN NEW.event NOT LIKE 'demo-v1-%' THEN NEW.end_ms END);
END;
CREATE TRIGGER extend_only BEFORE UPDATE ON events
WHEN NEW.event<>OLD.event OR
 (NEW.end_ms IS NOT NULL AND (OLD.end_ms IS NULL OR NEW.end_ms<OLD.end_ms)) BEGIN
 SELECT raise(ABORT,'event cannot be shortened');
END;
CREATE TRIGGER keep_event BEFORE DELETE ON events BEGIN
 SELECT raise(ABORT,'event cannot be removed');
END;
CREATE TABLE event_unfreeze_audit(
 id INTEGER PRIMARY KEY,
 event TEXT NOT NULL REFERENCES events(event),
 old_frozen INTEGER NOT NULL, new_frozen INTEGER NOT NULL, at_ms INTEGER NOT NULL
);
CREATE TRIGGER audit_unfreeze AFTER UPDATE OF frozen ON events
WHEN OLD.frozen=1 AND NEW.frozen=0 BEGIN
 INSERT INTO event_unfreeze_audit(event,old_frozen,new_frozen,at_ms)
 VALUES(NEW.event,OLD.frozen,NEW.frozen,unixepoch()*1000);
END;
CREATE INDEX draws_event_end ON draws(event,end_ms);
CREATE VIEW expired_draws AS
 SELECT d.rowid AS draw_id FROM events e CROSS JOIN draws d
 WHERE e.frozen=0 AND e.end_ms<=unixepoch()*1000-180*86400000
 AND d.event=e.event AND d.end_ms<=unixepoch()*1000-180*86400000
 AND typeof(d.end_ms)='integer' AND d.end_ms>d.at_ms;
DROP TRIGGER retention;
CREATE TRIGGER retention BEFORE DELETE ON draws
WHEN NOT EXISTS (SELECT 1 FROM expired_draws WHERE draw_id=OLD.rowid) BEGIN
 SELECT raise(ABORT,'retained');
END;

ALTER TABLE runs ADD COLUMN started INTEGER NOT NULL DEFAULT 0;
UPDATE runs SET started=expires-7200000;
CREATE INDEX run_starts ON runs(uid,started);
CREATE INDEX run_expiry ON runs(expires) WHERE finished IS NULL;
UPDATE runs SET clear=0,finished=min(expires,unixepoch()*1000)
 WHERE finished IS NULL AND (expires<=unixepoch()*1000 OR rowid NOT IN
 (SELECT rowid FROM (SELECT rowid,row_number() OVER
 (PARTITION BY uid ORDER BY expires DESC,rowid DESC) AS pos FROM runs WHERE finished IS NULL)
 WHERE pos=1));
CREATE UNIQUE INDEX one_active ON runs(uid) WHERE finished IS NULL;
CREATE TABLE legacy_runs(uid TEXT NOT NULL,seed INTEGER NOT NULL,PRIMARY KEY(uid,seed),
 FOREIGN KEY(uid,seed) REFERENCES runs(uid,seed) ON DELETE CASCADE);
INSERT INTO legacy_runs(uid,seed) SELECT uid,seed FROM runs
 WHERE version='930ad101-1db645df' AND finished IS NULL AND expires>unixepoch()*1000;

CREATE TRIGGER start_run BEFORE INSERT ON runs WHEN NEW.finished IS NULL BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM runs WHERE uid=NEW.uid AND seed=NEW.seed)
 THEN raise(ABORT,'seed collision') END;
 SELECT CASE WHEN (SELECT count(*) FROM runs WHERE uid=NEW.uid AND started>NEW.started-60000)>=5
 THEN raise(ABORT,'start limit') END;
 UPDATE runs SET clear=0,finished=min(NEW.started,expires)
 WHERE uid=NEW.uid AND finished IS NULL;
END;
