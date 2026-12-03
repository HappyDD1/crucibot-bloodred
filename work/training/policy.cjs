const crypto = require('node:crypto');
const cardData = require('./card-data.json');
const tactics=require('./tactics.cjs');
const tempo=require('./tempo.cjs');
const cardTactics=require('./card-tactics.cjs');
const defaults = {
    hand: 1.6, ready: 2.5, amber: 1.4, creature: 1.8, power: 0.12,
    draw: 0.7, control: 1.1, archive: 0.7, discardRisk: -1.4,
    reap: 3.5, fight: 0.8, action: 2.2, prophecy: 0.8, capture: 0.5,
    targetThreat: 1, houseArchive: 0.6, card: {}
};
const text = value => typeof value === 'string' ? value : (value?.text || '');
const plain = value => text(value).toLowerCase().replace(/[’‘]/g, "'");
function metadata(card) { return cardData[card?.id] || {}; }
function cardsOf(player) { return Object.entries(player?.cardPiles || {}).flatMap(([zone,cards]) => Array.isArray(cards) ? cards.map(card=>({...card,zone})) : []); }
function visibleCards(state, username) {
    return Object.entries(state.players || {}).flatMap(([owner,player])=>cardsOf(player).flatMap(card=>{
        if(!card.facedown)return [{...card,owner,enemy:owner!==username}];
        if(!card.selectable)return [];
        // The server may allow choosing an unknown opponent hand slot. Keep only
        // its public click identity and flags, never hidden card characteristics.
        return [{uuid:card.uuid,zone:card.zone,owner,enemy:owner!==username,facedown:true,selectable:true,selected:card.selected}];
    }));
}
function cardValue(card, weights) {
    const data = metadata(card);
    const creature = (card.type || data.type) === 'creature';
    return (creature ? weights.creature : 0.5) + weights.power * Number(card.modifiedPower || data.power || 0)
        + weights.amber * Number(card.cardPrintedAmber ?? data.amber ?? 0) + (weights.card?.[card.id] || 0)
        + (/draw/i.test(data.text || '') ? weights.draw : 0)
        + (/archive/i.test(data.text || '') ? weights.archive : 0)
        + (/destroy|purge|steal|loses/i.test(data.text || '') ? weights.control : 0);
}
function signature(state, username) {
    const me = state.players?.[username] || {};
    return crypto.createHash('sha1').update(JSON.stringify({phase:me.phase,prompt:me.promptTitle,menu:me.menuTitle,buttons:me.buttons,controls:me.controls,cards:me.cardPiles,prophecies:me.prophecyCards,stats:me.stats,house:me.activeHouse,active:me.activePlayer,opponent:Object.entries(state.players||{}).filter(([name])=>name!==username).map(([,p])=>({stats:p.stats,cards:p.cardPiles}))})).digest('hex');
}
function choose(state, username, parameters = defaults, memory = {}, rng = Math.random) {
    const weights = {...defaults, ...parameters, card: parameters.card || {}};
    const me = state.players?.[username];
    if (!me || state.winner) return null;
    const enemy = Object.entries(state.players).find(([name])=>name!==username)?.[1] || {};
    const prompt = plain(me.promptTitle), menu = plain(me.menuTitle);
    const buttons = (me.buttons || []).filter(button=>!button.disabled);
    const own = cardsOf(me), all = visibleCards(state,username);
    const activeHouse = me.activeHouse;
    const sig = signature(state,username);
    if (sig !== memory.signature) { memory.signature = sig; memory.tried = new Set(); }
    else if (memory.last) memory.tried.add(JSON.stringify(memory.last));
    const actions = [];
    const add = (command, score, label) => {
        if (!memory.tried.has(JSON.stringify(command))) actions.push({command,score,label});
    };
    const buttonCommand = button => ['game', button.command || 'menuButton', button.arg ?? null, button.uuid, button.method ?? null];
    const source = me.controls?.find(control=>control.source)?.source;
    const actor=own.find(c=>c.uuid===memory.actorUuid) || own.find(c=>c.id===source?.id&&c.zone==='cardsInPlay');
    const enemyCreatures=cardsOf(enemy).filter(c=>c.zone==='cardsInPlay'&&c.type==='creature');
    const venomBoard=JSON.stringify(Object.entries(state.players).map(([name,p])=>[name,p.cardPiles?.cardsInPlay]));
    const danger=Math.max(0,...enemyCreatures.map(c=>tactics.threat(c,enemy,me)));
    const sourceText = plain(metadata(source).text);
    const main = me.phase === 'main' && prompt === 'play phase';
    if (!buttons.length && !me.selectCard && !main) return null;
    const selectedCards = all.filter(card=>card.selected);
    const limit = Number(me.menuTitle?.values?.amount || 0);
    for (const button of buttons) {
        const label = plain(button.text);
        let score = 0;
        if (/cancel/.test(label)) score = -30;
        if (/start the game|keep hand|forge/.test(label)) score = 100;
        if (label === 'mulligan') score = -10;
        if (/end turn|done/.test(label)) score = main ? -100 : -4;
        if (label==='done' && limit && selectedCards.length>=limit) score=100;
        if (/^yes$/.test(label) && /end your turn/.test(menu)) score = 100;
        if (/^no$/.test(label) && /end your turn/.test(menu)) score = -100;
        if (/choose.*house|active house/.test(menu) || (me.phase==='house' && (me.houses||me.stats?.houses||[]).includes(label))) {
            const inHouse = own.filter(card=>tempo.inHouse(card,label));
            score = inHouse.filter(card=>card.zone==='hand').reduce((sum,card)=>sum + weights.hand + cardValue(card,weights),0)
                + inHouse.filter(card=>card.zone==='cardsInPlay' && !card.exhausted).length * weights.ready
                + inHouse.filter(card=>card.zone==='archives').length * weights.houseArchive;
        }
        if (/archive.*hand|take.*archives/.test(menu)) {
            const useful = own.filter(card=>card.zone==='archives' && tempo.inHouse(card,activeHouse)).length;
            score = /^yes$|all cards/.test(label) ? (useful*weights.houseArchive + (own.filter(card=>card.zone==='archives').length>=4 ? 2 : -1)) : 0;
        }
        if (/reap/.test(label)) score = weights.reap + (Number(me.stats?.amber)<Number(me.stats?.keyCost||6) ? 1 : 0);
        if (/fight/.test(label)) score = weights.fight + (Number(enemy.stats?.amber)>=Number(enemy.stats?.keyCost||6) ? 1 : 0);
        if (/action ability|omni ability|use.*action/.test(label)) score = weights.action;
        if (/play this|play.*creature|play.*action|play.*artifact|play.*upgrade/.test(label)) score = 8;
        if (/discard this card/.test(label)) score = -2;
        if (/left/.test(label)) score = 1;
        if (/right/.test(label)) score = 0.9;
        if (/activate prophecy/.test(menu)) score = /^yes$/.test(label) ? 5 : -2;
        if (/name.*house|choose.*house/.test(menu) && me.phase!=='house') {
            score = cardsOf(enemy).filter(card=>card.zone==='cardsInPlay' && (card.printedHouse||metadata(card).house)===label).length;
        }
        if(me.phase==='house' && (me.houses||me.stats?.houses||[]).includes(label)){
            const fighters=own.filter(c=>c.zone==='cardsInPlay'&&c.type==='creature'&&!c.exhausted&&tempo.inHouse(c,label));
            score+=Math.max(0,...fighters.map(c=>tactics.bestFight(c,enemy,me)-4.5));
            if(label==='skyborn'&&danger>=6)score+=own.filter(c=>c.zone==='hand'&&['bomb-arang','seeker-missiles'].includes(c.id)).length*3;
        }
        if(/fight/.test(label) && !/ready.*fight/.test(label))score=tactics.bestFight(actor,enemy,me);
        if(/reap/.test(label)&&actor?.id==='wellstring'&&enemyCreatures.length)score+=Math.max(...enemyCreatures.map(c=>tactics.damageValue(c,3,enemy,me)))*0.6;
        if(/reap/.test(label)){
            if(actor?.id==='parabyte')score+=tactics.denialValue(enemy);
            if(actor?.id==='harvest-skimmer')score+=1.5;
            if(Number(me.stats?.amber)+1===Number(me.stats?.keyCost||6))score+=tactics.keyCount(me)>=2?4:2;
        }
        if(/action ability/.test(label)&&actor?.id==='cændle-unit')score=Number(enemy.stats?.amber)>0?weights.action+tactics.denialValue(enemy):-10;
        if(/action ability/.test(label)&&actor?.id==='rose-of-sharon'){
            const line=own.filter(c=>c.zone==='cardsInPlay'&&c.type==='creature'),index=line.findIndex(c=>c.uuid===actor.uuid);
            const damage=Math.max(tactics.power(line[index-1]),tactics.power(line[index+1]));
            score=enemyCreatures.length&&damage?Math.max(...enemyCreatures.map(c=>tactics.damageValue(c,damage,enemy,me))):-10;
        }
        if(actor?.id==='de-doss'&&/play.*upgrade/.test(label)&&!own.some(c=>c.zone==='cardsInPlay'&&c.type==='creature'))score=-20;
        if(/play (this|.*creature|.*action|.*artifact|.*upgrade)/.test(label)&&actor?.id!=='de-doss')score=Math.max(score,12);
        if(source?.id==='quantum-mouse'&&/draw/.test(label))score=5;
        if(source?.id==='infurnace'&&/discard pile/.test(menu)){
            const emergency=cardTactics.ownPurgeEmergency(me,enemy);
            if(/opponent/.test(label))score=emergency?-100:100;
            if(/^mine$/.test(label))score=emergency?200:(cardsOf(enemy).some(c=>c.zone==='discard')?-100:0);
        }
        if(source?.id==='infurnace'&&label==='done'){
            const enoughOwn=selectedCards.length&&selectedCards.every(c=>!c.enemy)&&selectedCards.reduce((sum,c)=>sum+cardTactics.amberIcons(c),0)>Number(enemy.stats?.amber||0)-Number(enemy.stats?.keyCost||6);
            if(selectedCards.length>=2||enoughOwn||!cardsOf(enemy).some(c=>c.zone==='discard')&&!cardTactics.ownPurgeEmergency(me,enemy))score=10000;
        }
        if(source?.id==='bonerot-venom'&&/play.*upgrade/.test(label)&&!enemyCreatures.length)score=-100;
        if (button.card) score += cardValue(button.card,weights);
        add(buttonCommand(button),score,'button:'+label);
    }
    if (main && me.activePlayer) {
        for (const card of own) {
            if (!card.canPlay || !['hand','cardsInPlay','discard'].includes(card.zone)) continue;
            // A sole legal host is attached automatically by the engine. Avoid
            // initiating Venom when it can only hurt us, including after Cancel.
            if(card.id==='bonerot-venom'&&card.zone!=='cardsInPlay'&&(!enemyCreatures.length||memory.venomBlockedBoard===venomBoard))continue;
            let score = card.zone==='cardsInPlay' ? weights.ready+1 : weights.hand + cardValue(card,weights);
            const data=metadata(card), rules=plain(data.text);
            if(card.zone==='hand')score+=tempo.playTempo(card,me,own.filter(c=>c.zone==='hand'));
            if(card.zone==='cardsInPlay'&&card.type==='creature')score+=Math.max(0,tactics.bestFight(card,enemy,me)-4.5);
            if(card.zone==='cardsInPlay'&&card.id==='rose-of-sharon'&&enemyCreatures.length&&danger>=6)score+=8;
            if(card.zone==='hand'&&card.id==='bomb-arang'&&enemyCreatures.length)score+=Math.max(...enemyCreatures.map(c=>tactics.damageValue(c,3,enemy,me)))*0.4;
            if(card.zone==='hand'&&card.id==='against-all-flags')score+=tactics.denialValue(enemy,1);
            if(card.zone==='hand'&&card.id==='veil-of-ectoplasm'){
                const count=own.filter(c=>c.zone==='discard'&&(c.printedHouse||metadata(c).house)==='geistoid').length;
                if(own.some(c=>c.zone==='cardsInPlay'&&c.type==='creature'))score+=tactics.denialValue(enemy,count);
            }
            if(card.zone==='hand'&&card.id==='parabyte')score+=tactics.denialValue(enemy);
            if(card.zone==='cardsInPlay'&&card.id==='cændle-unit')score+=tactics.denialValue(enemy);
            if(card.zone==='hand'&&card.id==='de-doss'){
                const hosts=own.filter(c=>c.zone==='cardsInPlay'&&c.type==='creature');
                score+=hosts.length?4: -30;
            }
            if (/discard your hand/.test(rules) && card.zone==='hand') score += weights.discardRisk * Math.max(0, own.filter(c=>c.zone==='hand').length-1);
            if (card.zone==='hand' && /each creature|all creatures/.test(rules)) {
                score += weights.control * (cardsOf(enemy).filter(c=>c.type==='creature'&&c.zone==='cardsInPlay').length-own.filter(c=>c.type==='creature'&&c.zone==='cardsInPlay').length);
            }
            add(['game','cardClicked',card.uuid],score,'card:'+card.id);
        }
        const fateCards = own.filter(card=>card.zone==='hand' && /fate:/i.test(metadata(card).text||''));
        for (const prophecy of me.prophecyCards || []) {
            if (prophecy.id!=='bad-omen' && prophecy.canActivateProphecy && fateCards.length) {
                const bestLoad=Math.max(...fateCards.map(card=>cardTactics.loadFate(card,me,enemy,cardValue(card,weights),prophecy.id)));
                const score=cardTactics.prophecyScore(prophecy,me,enemy,bestLoad)+weights.prophecy;
                add(['game','clickProphecy',prophecy.uuid],score,'prophecy:'+prophecy.id);
            }
        }
    } else {
        const selectingFate = /prophecy|fate/.test(menu) && /card|choose|place/.test(menu);
        const offensive = /destroy|purge|damage|fight|enemy|opponent|return.*hand/.test(menu+' '+sourceText);
        const archive = /archive/.test(menu) && !/enemy|opponent/.test(menu);
        const selectable=all.filter(card=>me.selectCard&&card.selectable&&!card.selected);
        const explicitBenefit=/capture|heal|ward|ready/.test(menu)&&!/damage|destroy|purge/.test(menu);
        const attaching=source?.id==='de-doss'&&/attach.*upgrade/.test(menu);
        const mostPowerful=/most\s+powerful/.test(sourceText),leastPowerful=/least\s+powerful/.test(sourceText);
        // A rejected multi-selection must be corrected, not treated as complete.
        if(limit&&selectedCards.length>=limit&&(mostPowerful||leastPowerful)&&!buttons.some(b=>plain(b.text)==='done')){
            const direction=mostPowerful?1:-1;
            const chosen=selectedCards.filter(c=>c.selectable).sort((a,b)=>direction*(tactics.power(a)-tactics.power(b)));
            const better=selectable.some(c=>chosen[0]&&direction*tactics.power(c)>direction*tactics.power(chosen[0]));
            if(better)add(['game','cardClicked',chosen[0].uuid],10000,'correct-stat-selection:'+chosen[0].id);
        }
        for (const card of all.filter(card=>me.selectCard && card.selectable && !card.selected)) {
            if(limit && selectedCards.length>=limit) continue;
            if(source?.id==='infurnace' && selectedCards.length>=2) continue;
            if(source?.id==='infurnace' && selectedCards.length && card.owner!==selectedCards[0].owner) continue;
            let score = cardValue(card,weights);
            const discardFromHand=card.zone==='hand'&&!card.enemy&&/discard/.test(menu)&&!/discard pile|from.*discard/.test(menu);
            const recoverFromDiscard=card.zone==='discard'&&!card.enemy&&source?.id==='junk-restoration';
            if(discardFromHand){
                score=10-tempo.retention(card,me,cardValue(card,weights));
            } else if(recoverFromDiscard){
                score=10+tempo.retention(card,{...me,activeHouse},cardValue(card,weights));
                if(tempo.inHouse(card,activeHouse))score+=20;
            } else if (selectingFate && card.owner===username && card.zone==='hand') {
                score=cardTactics.loadFate(card,me,enemy,cardValue(card,weights),source?.id);
            } else if (offensive) {
                score = (card.enemy ? 1 : -1) * (weights.targetThreat*cardValue(card,weights)+2);
                if (/infurnace/.test(source?.id||'')) score = Number(card.cardPrintedAmber||metadata(card).amber||0)*3 + (card.enemy?1:0);
            } else if (archive) score = card.enemy ? -4 : 2+(!card.exhausted&&card.zone==='cardsInPlay'?-2:0)+cardValue(card,weights)*0.25;
            else if (/discard/.test(menu) && card.zone==='hand' && !card.enemy) score = 6-cardValue(card,weights);
            else if (/discard.*top|bottom/.test(menu)) score = cardValue(card,weights)*-1;
            else score += card.enemy ? -1 : 1;
            if(!discardFromHand&&!recoverFromDiscard&&/most powerful/.test(sourceText)) score=100*Number(card.modifiedPower||metadata(card).power||0)+(card.enemy?1:0);
            if(!discardFromHand&&!recoverFromDiscard&&/least powerful/.test(sourceText)) score=-100*Number(card.modifiedPower||metadata(card).power||0)+(card.enemy?1:0);
            if(discardFromHand||recoverFromDiscard){/* Effect-specific choices already scored above. */}
            else if(attaching)score=card.enemy?-100:80-tactics.power(card)*4+tactics.health(card)*0.5-((card.upgrades||[]).some(u=>u.id==='de-doss')?30:0);
            else if(/fight|attack/.test(menu)&&card.enemy)score=tactics.fightValue(actor,card,enemy,me)+10;
            else if(explicitBenefit&&!card.enemy)score=5+tactics.health(card)*0.5+tactics.armor(card)-Number(card.tokens?.amber||0)*0.25;
            else if(source?.id==='rose-of-sharon'&&!card.enemy&&card.zone==='cardsInPlay')score=10+tactics.power(card)*3;
            else if(['razor-s-gambit','indigo-halyard'].includes(source?.id)&&!card.enemy&&card.zone==='cardsInPlay')score=10+tactics.bestFight(card,enemy,me);
            else if(card.enemy&&card.zone==='cardsInPlay'&&card.type==='creature'&&(offensive||['wellstring','rose-of-sharon','bomb-arang','seeker-missiles'].includes(source?.id))){
                let damage=/bonus icon/.test(menu)?1:source?.id==='bomb-arang'||source?.id==='wellstring'?3:null;
                if(source?.id==='rose-of-sharon'){
                    const picked=me.controls?.flatMap(c=>c.targets||[]).find(c=>c.id!==source.id);
                    damage=tactics.power(own.find(c=>c.id===picked?.id))||1;
                }
                score=damage?tactics.damageValue(card,damage,enemy,me):10+tactics.threat(card,enemy,me)*2;
            }
            if(!discardFromHand&&!recoverFromDiscard&&!attaching&&offensive&&selectable.length&&selectable.every(c=>!c.enemy)&&/damage|destroy/.test(menu))score=-tactics.threat(card,me,enemy)-(tactics.health(card)<=1?15:0);
            // Stat-constrained targeting is a legality requirement and must take
            // precedence over enemy threat or card-value preferences.
            if(!discardFromHand&&!recoverFromDiscard&&card.zone==='cardsInPlay'&&card.type==='creature'&&(mostPowerful||leastPowerful))score=(mostPowerful?1:-1)*1000*tactics.power(card)+(card.enemy?1:0);
            if(source?.id==='infurnace'&&card.zone==='discard')score=cardTactics.purgeTarget(card,me,enemy);
            if(source?.id==='bonerot-venom'&&/attach.*upgrade/.test(menu))score=cardTactics.venomTarget(card,me,enemy);
            add(['game','cardClicked',card.uuid],score,'target:'+card.id);
        }
    }
    // Repeated captures can legally reuse the same public state when no aember remains.
    if (!actions.length && me.selectCard && !buttons.length) {
        const retry=all.find(card=>card.selectable&&!card.selected);
        if(retry)actions.push({command:['game','cardClicked',retry.uuid],score:0,label:'repeat-target:'+retry.id});
    }
    if (!actions.length) return null;
    actions.sort((a,b)=>b.score-a.score || a.label.localeCompare(b.label));
    const selected = parameters.epsilon && rng()<parameters.epsilon ? actions[Math.floor(rng()*Math.min(4,actions.length))] : actions[0];
    memory.last = selected.command;
    memory.lastLabel = selected.label;
    if(source?.id==='bonerot-venom'&&/attach.*upgrade/.test(menu)&&selected.label==='button:cancel')memory.venomBlockedBoard=venomBoard;
    if(main&&selected.command[1]==='cardClicked')memory.actorUuid=selected.command[2];
    if(!main&&selected.command[1]==='cardClicked'&&['razor-s-gambit','indigo-halyard'].includes(source?.id)&&own.some(c=>c.uuid===selected.command[2]&&c.zone==='cardsInPlay'))memory.actorUuid=selected.command[2];
    return selected.command;
}
module.exports = {defaults, choose, signature, metadata, cardValue};
