const fs=require('node:fs');const path=require('node:path');const {LearnedClient}=require('./live-bot.cjs');
const watching=process.argv.includes('--watch');
const gameName=watching?'AI 观战：血红邦国镜像':'AI training validation';
const resultFile=path.join(__dirname,'../../outputs/',watching?'watch-match.json':'training-network-test.json');
if(watching)process.env.CRUCIBOT_MOVE_DELAY_MS='1000';
const host=new LearnedClient('trainer0','training-local','alternative','__none__');
const bot=new LearnedClient('trainer1','training-local','alternative','trainer0');
const report={started:new Date().toISOString(),gameName,test:'Bloodred mirror players use the real lobby/game server and feature policy',commands:{},errors:[],completed:false};
let started=false,finished;const end=new Promise(resolve=>{finished=resolve});
for(const client of [host,bot]){
 client.on('decisionError',error=>{report.errors.push(error);finished('decision-error')});
 client.on('state',state=>{
  if(watching){report.gameId=state.id;report.stage='playing';report.commands={trainer0:host.commandCount,trainer1:bot.commandCount};report.players=Object.fromEntries(Object.entries(state.players).map(([name,p])=>[name,{amber:p.stats.amber,keys:p.stats.keys,deck:p.deckData?.name}]));fs.writeFileSync(resultFile,JSON.stringify(report,null,2));}
  if(state.winner){report.winner=state.winner;report.keys=Object.fromEntries(Object.entries(state.players).map(([name,p])=>[name,p.stats.keys]));report.completed=true;finished('completed');}
 });
}
host.on('room',room=>{
 const players=Object.values(room.players||{});
 if(!started&&players.length===2&&players.every(p=>p.deck?.selected)){started=true;report.gameId=room.id;report.stage='starting';fs.writeFileSync(resultFile,JSON.stringify(report,null,2));host.lobby.emit('startgame',room.id);}
});
async function main(){
 await host.connect();await bot.connect();
 host.lobby.emit('newgame',{name:gameName,gameType:'casual',gameFormat:'normal',allowSpectators:true,showHand:watching,hideDeckLists:false,useGameTimeLimit:false});
 const timeout=setTimeout(()=>finished('timeout'),watching?900000:150000);
 report.result=await end;clearTimeout(timeout);
 report.commands={trainer0:host.commandCount,trainer1:bot.commandCount};
 if(watching){report.stage='finished';fs.writeFileSync(resultFile,JSON.stringify(report,null,2));await new Promise(r=>setTimeout(r,120000));}
 for(const client of [host,bot])client.game?.emit('game','leavegame');
 await new Promise(r=>setTimeout(r,300));
}
main().catch(error=>{report.result='failed';report.errors.push(error.stack)}).finally(()=>{
 host.close();bot.close();report.finished=new Date().toISOString();
 fs.writeFileSync(resultFile,JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));process.exit(report.completed&&!report.errors.length?0:1);
});
