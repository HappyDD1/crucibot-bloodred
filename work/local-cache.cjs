const path = require('node:path');
const { createRequire } = require('node:module');
const krequire = createRequire(path.join(__dirname, 'keyteki-master/package.json'));
const ConfigService = krequire('./server/services/ConfigService');
const CardService = krequire('./server/services/CardService');
const db = krequire('./server/db');
const cards = new CardService(new ConfigService());
cards.getAllCards().then(data => console.log(`Card cache ready: ${Object.keys(data).length} cards`))
    .catch(error => { console.error(error); process.exitCode = 1; })
    .finally(async () => { await cards.redis.quit(); await db.shutdown(); });
