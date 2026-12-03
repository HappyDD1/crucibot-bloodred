const path = require('node:path');
const {createRequire}=require('node:module');
const kr=createRequire(path.resolve(__dirname,'../keyteki-master/package.json'));
const Game=kr('./server/game/game');
const Settings=kr('./server/settings');
const cardData=require('./card-data.json');
const {choose,signature,defaults}=require('./policy.cjs');
function random(seed) { let x=seed>>>0;return ()=>{x+=0x6D2B79F5;let t=x;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;}; }
function play(deckA,deckB,weightsA=defaults,weightsB=defaults,options={}) {
    for(const [index,deck] of [deckA,deckB].entries())if(!deck.cards?.length||deck.cards.some(c=>!c.card?.id))throw new Error('Simulation deck '+index+' is missing card rule metadata');
    const originalRandom=Math.random;
    const rng=random(options.seed||1); Math.random=rng;
    const details={name:'Local AI training',id:'train-'+(options.seed||1),owner:{username:'p0'},gameFormat:'normal',players:['p0','p1'].map((username,index)=>({id:'train-'+index,user:Settings.getUserWithDefaultsSet({username,settings:{optionSettings:{orderForcedAbilities:false,confirmOneClick:false}}})}))};
    const router={gameWon:()=>{},playerLeft:()=>{},handleError:(game,error)=>{throw error;}};
    const game=new Game(details,{router,cardData});
    const plays={p0:0,p1:0};
    game.on('onCardPlayed',event=>{const name=event.player?.name||event.context?.player?.name||event.card?.controller?.name;if(name in plays)plays[name]++;});
    // Engine events are diagnostics only; choosers still receive public getState views.
    const audit=[];
    if(options.audit)for(const type of ['onActivateProphecy','onFulfillProphecy','onFate','onPlaceUnder','onCardPurged','onCardAttached'])game.on(type,event=>{
        if(type==='onCardPurged'&&event.context?.source?.id!=='infurnace')return;
        if(type==='onCardAttached'&&event.card?.id!=='bonerot-venom')return;
        audit.push({type,round:game.round,player:event.player?.name||event.context?.player?.name,source:event.context?.source?.id,card:event.card?.id,owner:event.card?.owner?.name,parent:event.parent?.id,parentController:event.parent?.controller?.name,activePlayer:game.activePlayer?.name});
    });
    game.started=true;
    if(options.firstPlayer) game.activePlayer=game.getPlayerByName(options.firstPlayer);
    game.selectDeck('p0',JSON.parse(JSON.stringify(deckA)));
    game.selectDeck('p1',JSON.parse(JSON.stringify(deckB)));
    const memories=[{},{}],trace=[];let steps=0, idle=0; const errors=[];
    const policies=[weightsA,weightsB];
    try {
        game.initialise();
        while(!game.winner && steps<(options.maxSteps||1800) && game.round<=(options.maxRounds||70)) {
            let moved=false;
            const players=game.getPlayers();
            for(let i=0;i<2 && !game.winner;i++) {
                const name=players[i].name, state=game.getState(name);
                const chooser=(i===0?options.chooseA:options.chooseB)||choose;
                const command=chooser(state,name,policies[i],memories[i],rng);
                if(!command) continue;
                const before=signature(state,name);
                game.commands[command[1]](name,...command.slice(2));
                game.continue();steps++;
                const after=signature(game.getState(name),name);
                if(before!==after) {moved=true;idle=0;} else idle++;
                if(options.trace) trace.push({step:steps,player:name,round:game.round,phase:game.currentPhase,prompt:state.players[name].menuTitle,label:memories[i].lastLabel,command:command.slice(0,3),changed:before!==after,amber:state.players[name].stats.amber});
                if(idle>30) break;
            }
            if(!moved) idle++;
            if(idle>30) break;
        }
    }catch(error){errors.push(error.stack);}
    finally{Math.random=originalRandom;}
    const stats=game.getPlayers().map(player=>({keys:Object.values(player.keys).filter(Boolean).length,amber:player.amber,turns:player.turn,board:player.cardsInPlay.length,cardsPlayed:plays[player.name]}));
    const result={seed:options.seed,firstPlayer:game.firstPlayer?.name,winner:game.winner?.name||null,rounds:game.round,steps,stats,errors,stalled:!game.winner,trace};
    if(options.audit)result.audit=audit;
    if(!game.winner){result.prompts=game.getPlayers().map(p=>({name:p.name,prompt:p.currentPrompt(),cards:p.getState(p).cardPiles.hand}));result.views=Object.fromEntries(game.getPlayers().map(p=>[p.name,game.getState(p.name)]));}
    return result;
}
module.exports={play,random};
if(require.main===module){const fs=require('node:fs');const target=require('./alternative-deck.json');const result=play(target,target,defaults,defaults,{seed:Number(process.argv[2]||1),trace:true});fs.writeFileSync(path.join(__dirname,'probe.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({...result,trace:result.trace.slice(-14),prompts:result.prompts?.map(p=>({name:p.name,prompt:p.prompt}))},null,2));}
