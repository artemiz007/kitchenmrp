import { rmSync } from 'node:fs';
import { openDatabase, DEFAULT_DB_PATH } from './db.mjs';

for (const suffix of ['', '-wal', '-shm']) {
  rmSync(`${DEFAULT_DB_PATH}${suffix}`, { force: true });
}

const db = openDatabase(DEFAULT_DB_PATH);
const counts = {
  rawMaterials: Number(db.prepare('SELECT COUNT(*) AS c FROM Raw_Materials').get().c),
  subRecipes: Number(db.prepare('SELECT COUNT(*) AS c FROM Sub_Recipes').get().c),
  dishes: Number(db.prepare('SELECT COUNT(*) AS c FROM Dishes').get().c),
  events: Number(db.prepare('SELECT COUNT(*) AS c FROM Events').get().c),
};
db.close();

console.log(`Database reset at ${DEFAULT_DB_PATH}`);
console.log(`Seeded ${counts.rawMaterials} raw materials, ${counts.subRecipes} sub-recipes, ${counts.dishes} dishes and ${counts.events} draft events.`);
