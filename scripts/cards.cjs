const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const { spawnSync } = require('node:child_process');

const engine = resolve(__dirname, '../work/keyteki-master');
const engineRequire = createRequire(resolve(engine, 'package.json'));
const db = engineRequire('./server/db');

async function main() {
    const existing = await db.query('SELECT 1 FROM "Cards" LIMIT 1');
    const images = process.argv.includes('--images');
    if (!existing.length) run(['--no-images']);
    if (!images) return;
    const deck = require('../work/training/alternative-deck.json');
    const packs = [...new Set(deck.cards.map(({ card }) => card.packCode))].filter(Boolean);
    run(['--skip-replace', '--code', packs.join(',')]);
}

function run(options) {
    const result = spawnSync(process.execPath, ['server/scripts/fetchdata.js', ...options], { cwd: engine, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Keyteki card import failed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => db.shutdown());
