// Konsistente Sicherung der SQLite-Datenbank (auch im laufenden Betrieb). Eine Datei je Wochentag → 7 Tage.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const src = resolve(process.env.DB_PATH || 'data/winterdienst.db');
const dir = join(dirname(src), 'backup');
mkdirSync(dir, { recursive: true });
const day = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][new Date().getDay()];
const out = join(dir, `winterdienst-${day}.db`);
if (existsSync(out)) rmSync(out);
const db = new DatabaseSync(src);
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
db.close();
console.log(`${new Date().toISOString()} Sicherung: ${out}`);
