CREATE TABLE registration_settings (
    id INTEGER PRIMARY KEY CHECK(id=1),
    open INTEGER NOT NULL CHECK(open IN (0,1))
);
INSERT INTO registration_settings(id,open) VALUES(1,0);
