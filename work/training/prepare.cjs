const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../keyteki-master');
const kr = createRequire(path.join(root, 'package.json'));
const db = kr('./server/db');
const bcrypt = kr('bcrypt');
const ConfigService = kr('./server/services/ConfigService');
const CardService = kr('./server/services/CardService');
const DeckService = kr('./server/services/DeckService');
const implementations = kr('./server/game/cards');
const cards = new CardService(new ConfigService());
const decks = new DeckService(new ConfigService(), cards);
const stem = 'alternative';
const response = require('./alternative-response.json');
async function main() {
    const allCards = await cards.getAllCards();
    const parsed = await decks.parseDeckResponse('trainer0', response);
    parsed.isAlliance = false;
    const missing = parsed.cards.filter(card => !implementations[card.id]).map(card => card.id);
    if (missing.length) throw new Error('Missing rule implementations: ' + missing.join(', '));
    const normalCount = parsed.cards.filter(card => !card.isNonDeck && allCards[card.id].type !== 'prophecy').reduce((sum, card) => sum + card.count, 0);
    const prophecyCount = parsed.cards.filter(card => allCards[card.id].type === 'prophecy').reduce((sum, card) => sum + card.count, 0);
    if (normalCount !== 36 || prophecyCount !== 0) throw new Error('Unexpected deck size');
    const ids = {};
    for (const username of ['trainer0', 'trainer1', 'test0', 'test1']) {
        let [user] = await db.query('SELECT "Id", "Username" FROM "Users" WHERE "Username"=$1', [username]);
        if (!user) {
            const password = username.startsWith('trainer') ? 'training-local' : 'password';
            [user] = await db.query('INSERT INTO "Users" ("Username", "Email", "Password", "Registered", "Verified", "Disabled", "RegisterIp", "Settings_OrderAbilities", "Settings_ConfirmOneClick", "Settings_UseHalfSizedCards", "Settings_CardSize", "Settings_Background") VALUES ($1,$2,$3,NOW(),true,false,$4,false,false,false,$5,$6) RETURNING "Id", "Username"', [username, username + '@example.com', bcrypt.hashSync(password, 10), '127.0.0.1', 'normal', 'none']);
        }
        const existing = await db.query('SELECT "Id" FROM "Decks" WHERE "Uuid"=$1 AND "UserId"=$2', [response.data.id, user.Id]);
        const deck = existing.length ? await decks.getById(existing[0].Id) : await decks.insertDeck({...parsed}, {id:user.Id});
        ids[username] = deck.id;
    }
    const audit = {deckId:response.data.id, name:parsed.name, expansion:parsed.expansion, houses:parsed.houses, normalCards:normalCount, prophecyCards:prophecyCount, enhancedCopies:parsed.cards.filter(card => card.enhancements?.length).length, missingRuleImplementations:missing, serverDeckIds:ids, cards:parsed.cards.map(card=>({id:card.id,name:allCards[card.id].name,count:card.count,house:card.house,enhancements:card.enhancements,prophecyId:card.prophecyId}))};
    fs.writeFileSync(path.join(__dirname, '../../outputs/'+stem+'-deck-audit.json'), JSON.stringify(audit, null, 2));
    console.log(JSON.stringify(audit, null, 2));
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{await cards.shutdown();await db.shutdown()});
