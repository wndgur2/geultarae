PRAGMA journal_mode=WAL;
PRAGMA secure_delete=ON;
CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY, password TEXT NOT NULL, recovery TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user TEXT REFERENCES users ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY,user TEXT REFERENCES users ON DELETE CASCADE,created INTEGER NOT NULL,content TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS books(id TEXT PRIMARY KEY,user TEXT REFERENCES users ON DELETE CASCADE,created INTEGER NOT NULL,meta TEXT NOT NULL,cover BLOB,visible INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS parts(book TEXT REFERENCES books ON DELETE CASCADE,n INTEGER,body TEXT NOT NULL,PRIMARY KEY(book,n));
CREATE TABLE IF NOT EXISTS shelf(user TEXT REFERENCES users ON DELETE CASCADE,book TEXT,saved INTEGER DEFAULT 0,position TEXT,modified INTEGER NOT NULL,PRIMARY KEY(user,book));
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,book TEXT REFERENCES books ON DELETE CASCADE,user TEXT REFERENCES users ON DELETE CASCADE,reason TEXT NOT NULL,created INTEGER,closed INTEGER DEFAULT 0, UNIQUE(book,user));
CREATE TABLE IF NOT EXISTS activity(user TEXT REFERENCES users ON DELETE CASCADE,week INTEGER,PRIMARY KEY(user,week));
CREATE TRIGGER IF NOT EXISTS remove_shelf AFTER DELETE ON books BEGIN DELETE FROM shelf WHERE book=OLD.id; END;
CREATE INDEX IF NOT EXISTS available ON books(visible,created DESC);
CREATE INDEX IF NOT EXISTS owned ON books(user);
CREATE INDEX IF NOT EXISTS drafts_by_user ON drafts(user);
CREATE INDEX IF NOT EXISTS recent ON activity(week);
CREATE TABLE IF NOT EXISTS authors(
    id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
    user TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
    pen TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    UNIQUE(user,pen)
);
CREATE TRIGGER IF NOT EXISTS author_on_publish AFTER INSERT ON books BEGIN
    INSERT OR IGNORE INTO authors(user,pen) VALUES(NEW.user,json_extract(NEW.meta,'$.author'));
END;
CREATE TRIGGER IF NOT EXISTS author_on_edit AFTER UPDATE OF meta ON books BEGIN
    INSERT OR IGNORE INTO authors(user,pen) VALUES(NEW.user,json_extract(NEW.meta,'$.author'));
END;
-- Also covers books written by a previous release during a rollback.
INSERT OR IGNORE INTO authors(user,pen)
SELECT DISTINCT user,json_extract(meta,'$.author') FROM books;
CREATE TABLE IF NOT EXISTS subscriptions(
    user TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
    author TEXT NOT NULL,
    PRIMARY KEY(user,author)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS subscribed_author ON subscriptions(author);
-- Original authors s0..s8 are bundled with the client.
CREATE TRIGGER IF NOT EXISTS remove_subscriptions AFTER DELETE ON authors BEGIN
    DELETE FROM subscriptions WHERE author=OLD.id;
END;
-- What an account agreed to: 'signup' or the id of a published book.
CREATE TABLE IF NOT EXISTS consents(user TEXT NOT NULL REFERENCES users ON DELETE CASCADE,what TEXT NOT NULL,terms TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(user,what)) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS remove_consent AFTER DELETE ON books BEGIN
    DELETE FROM consents WHERE user=OLD.user AND what=OLD.id;
END;
-- Why a book is hidden, and the author's request to publish it again.
CREATE TABLE IF NOT EXISTS notices(book TEXT PRIMARY KEY REFERENCES books ON DELETE CASCADE,reason TEXT NOT NULL,created INTEGER NOT NULL,appeal TEXT,appealed INTEGER);
-- AI apps an account lets upload and publish. Only hashes of their tokens are kept.
CREATE TABLE IF NOT EXISTS codes(code TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users ON DELETE CASCADE,client TEXT NOT NULL,name TEXT NOT NULL,host TEXT NOT NULL,redirect TEXT NOT NULL,challenge TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY,user TEXT NOT NULL REFERENCES users ON DELETE CASCADE,client TEXT NOT NULL,name TEXT NOT NULL,host TEXT NOT NULL,terms TEXT NOT NULL,created INTEGER NOT NULL,access TEXT NOT NULL UNIQUE,refresh TEXT NOT NULL UNIQUE,previous TEXT,expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS granted ON grants(user);
-- Pictures inside a text, as JPEG. A book keeps the id of its draft, so they stay when it is published.
CREATE TABLE IF NOT EXISTS pictures(book TEXT NOT NULL,n INTEGER NOT NULL,data BLOB NOT NULL,PRIMARY KEY(book,n));
CREATE TRIGGER IF NOT EXISTS remove_pictures AFTER DELETE ON books BEGIN DELETE FROM pictures WHERE book=OLD.id; END;
CREATE TRIGGER IF NOT EXISTS remove_draft_pictures AFTER DELETE ON drafts BEGIN
    DELETE FROM pictures WHERE book=OLD.id AND NOT EXISTS(SELECT 1 FROM books WHERE id=OLD.id);
END;
-- How often a book was opened. Says nothing about who did. Includes the bundled s0..s8.
CREATE TABLE IF NOT EXISTS views(book TEXT PRIMARY KEY,n INTEGER NOT NULL) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS remove_views AFTER DELETE ON books BEGIN DELETE FROM views WHERE book=OLD.id; END;
PRAGMA user_version=3;
