const fs=require('node:fs');const path=require('node:path');
const official=process.argv.includes('--official');
const accountName=official?'official-account':'remote-account';
const accountPath=path.join(__dirname,accountName+'.json');
if(!fs.existsSync(accountPath))throw new Error(`Copy ${accountName}.example.json to ${accountName}.json and fill in the server details.`);
const account=JSON.parse(fs.readFileSync(accountPath,'utf8'));
if(!account.username||!account.password||!Number.isInteger(account.deckId)||account.deckId<1)throw new Error('Set the bot username, password and server deckId in '+accountName+'.json.');
if(!['http:','https:'].includes(new URL(account.base).protocol))throw new Error('The server base must use HTTP or HTTPS.');
const profileArgument=process.argv.indexOf('--deck-profile');
const profileKey=profileArgument<0?'bloodred':process.argv[profileArgument+1];
if(profileKey!=='bloodred')throw new Error('Only the bloodred profile is configured');
const profile={uuid:'64b32fc8-92a6-4156-a596-873605f6fd5b',name:'血红邦国封臣E·威尔森',policyKey:'alternative',servers:{[official?'official':'remote']:{deckId:account.deckId}}};
const profileServer=profile?.servers?.[official?'official':'remote'];
if(!profileServer?.deckId)throw new Error('Deck profile is not imported on this server: '+profileKey);
process.env.CRUCIBOT_URL=account.base;
process.env.CRUCIBOT_MOVE_DELAY_MS='60';
const {LearnedClient}=require('./live-bot.cjs');const {rematchCommand}=require('./rematch.cjs');const {log}=require('../bot-bridge.cjs');
const {RoomIndex}=require('./room-health.cjs');
const {sendGG}=require('./greetings.cjs');
const {createRequire}=require('node:module');const kr=createRequire(path.resolve(__dirname,'../keyteki-master/package.json'));const {io}=kr('socket.io-client');
const {deadlineFromArgs}=require('./session.cjs');
const deadline=deadlineFromArgs(process.argv);
const output=path.resolve(__dirname,'../../outputs');const statusFile=path.join(output,official?'official-training-status.json':'remote-training-status.json');
const stopRequest=path.join(__dirname,official?'official-stop-request.json':'remote-stop-request.json');
const replayDir=path.join(__dirname,official?'official-replays':'remote-replays');fs.mkdirSync(replayDir,{recursive:true});
let stopping=false,client,reopening=false,createPending=false,finishTimer,repairTimer;
let createRequestedAt=0,lastVisibilityCheck=0,visibilityPending=false,lastRepair=0;
const roomIndex=new RoomIndex(account.username);
const startedRooms=new Set(),completedGames=new Set(),ggSentGames=new Set();
const status={server:account.base,username:account.username,roomName:'AI training',gameType:official?'competitive':'casual',deck:profile.name,deckProfile:profileKey,deckUuid:profile.uuid,deckId:profileServer.deckId,policyVersion:'bloodred-v4',moveDelayMs:60,deadline:Number.isFinite(deadline)?new Date(deadline).toISOString():null,pid:process.pid,stage:'connecting',started:new Date().toISOString(),completedGames:0};
status.hostRevision='tempo-gg-manual-v4';
if(fs.existsSync(statusFile)){
 const previous=JSON.parse(fs.readFileSync(statusFile,'utf8'));
 if(previous.server===account.base){status.completedGames=previous.completedGames||0;status.lastWinner=previous.lastWinner;for(const id of previous.completedGameIds||[])completedGames.add(id);for(const id of previous.ggSentGameIds||[])ggSentGames.add(id);}
 if(previous.server===account.base&&previous.stage==='finished'&&previous.gameId&&previous.lastWinner)completedGames.add(previous.gameId);
}
status.completedGameIds=[...completedGames];status.ggSentGameIds=[...ggSentGames];
const save=()=>fs.writeFileSync(statusFile,JSON.stringify(status,null,2));
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function record(id,event){fs.appendFileSync(path.join(replayDir,id+'.jsonl'),JSON.stringify({time:new Date().toISOString(),...event})+'\n');}
function compact(state){return JSON.parse(JSON.stringify(state,(key,value)=>['locale','menu','cardback','accolades'].includes(key)?undefined:key==='messages'&&Array.isArray(value)?value.slice(-8):value));}
async function shutdown(reason){
 if(stopping)return;stopping=true;clearTimeout(finishTimer);clearTimeout(repairTimer);clearInterval(healthTimer);
 status.stage='stopping';status.stopReason=reason;save();
 if(client?.game?.connected){if(client.latestState&&!client.latestState.winner)client.game.emit('game','concede');await wait(200);client.game.emit('game','leavegame');}
 await wait(300);client?.lobby?.emit('leavegame');await wait(250);client?.close();
 status.stage='stopped';status.stopped=new Date().toISOString();save();log('remote-training-stopped',{reason});process.exit(0);
}
class HostClient extends LearnedClient{
 decide(state){
  if(stopping||Date.now()>=deadline){if(!stopping)shutdown('deadline');return;}
  if(official&&this.game?.connected&&!state.winner){
   this.disclosed ||= new Set();
   if(!this.disclosed.has(state.id)){
    this.disclosed.add(state.id);
    const message='Hi! I am an AI opponent (Crucibot_AI), playing automatically for strategy testing. This game is logged for strategy review. Good luck!';
    this.game.emit('game','chat',message);
    status.aiDisclosureSent=true;save();record(state.id,{type:'ai-disclosure',message});
    log('ai-disclosed',{gameId:state.id});
   }
  }
  const opponent=Object.keys(state.players||{}).find(n=>n!==this.username);
  const command=rematchCommand(state,this.username,opponent);
  if(command){
   const key=JSON.stringify([state.id,command]);if(this.accepted===key)return;this.accepted=key;clearTimeout(finishTimer);finishTimer=null;
   setTimeout(()=>{if(!stopping&&Date.now()<deadline&&this.game?.connected){this.game.emit(...command);record(state.id,{type:'accepted-rematch',opponent});}},60);return;
  }
  super.decide(state);
 }
 handoff(data){clearTimeout(finishTimer);finishTimer=null;createPending=false;status.gameId=data.gameId;status.stage='connecting-game';save();record(data.gameId,{type:'deck-profile',profile:profileKey,name:profile.name,uuid:profile.uuid});super.handoff(data);status.policyVersion=this.loadedPolicyVersion;status.policyRunId=this.loadedPolicyRunId;status.policySourceHash=this.loadedPolicySourceHash;save();record(data.gameId,{type:'policy-loaded',version:status.policyVersion,runId:status.policyRunId,sourceHash:status.policySourceHash});}
}
function createRoom(){
 if(stopping||Date.now()>=deadline||!client.lobby?.connected||createPending)return;
 createPending=true;createRequestedAt=Date.now();client.selecting=false;client.room=undefined;client.latestState=null;client.lastDecisionSignature=null;
 status.stage='creating-room';save();
 client.lobby.emit('newgame',{name:'AI training',gameType:official?'competitive':'casual',gameFormat:'normal',allowSpectators:true,showHand:false,hideDeckLists:false,useGameTimeLimit:false});
}
function repairRoom(reason){
 if(!client)return;
 if(!roomIndex.needsRoom({deadline,stage:status.stage,connected:client.lobby?.connected,creating:createPending,reopening,stopping,activeState:client.latestState}))return;
 if(Date.now()-lastRepair<10000)return;
 lastRepair=Date.now();status.roomRecoveries=(status.roomRecoveries||0)+1;status.lastRecoveryReason=reason;
 log('room-recovered',{reason,previousGameId:status.gameId});createRoom();
}
function scheduleRepair(reason){clearTimeout(repairTimer);repairTimer=setTimeout(()=>repairRoom(reason),2000);}
async function verifyPublicVisibility(){
 if(visibilityPending||!client?.lobby?.connected||stopping||Date.now()>=deadline||['playing','starting','connecting-game'].includes(status.stage))return;
 visibilityPending=true;lastVisibilityCheck=Date.now();
 const probe=io(account.base,{transports:['websocket'],reconnection:false,timeout:10000});
 const finish=()=>{probe.disconnect();visibilityPending=false};
 const timeout=setTimeout(()=>{finish();status.visibilityWarning='Public lobby check timed out';save()},12000);
 probe.once('games',games=>{
  clearTimeout(timeout);roomIndex.snapshot(games);status.publicRoomVisible=roomIndex.ownRooms().length>0;status.visibilityChecked=new Date().toISOString();delete status.visibilityWarning;save();finish();
  repairRoom('public-lobby-room-missing');
 });
 probe.once('connect_error',error=>{clearTimeout(timeout);finish();status.visibilityWarning=error.message;save()});
}
async function reopen(id){
 if(stopping||reopening||status.gameId!==id)return;reopening=true;
 client.game?.emit('game','leavegame');await wait(400);client.game?.disconnect();client.lobby.emit('leavegame');await wait(300);
 if(!stopping){createPending=false;createRoom();}reopening=false;
}
let staleSignature=null,staleSince=Date.now();
const healthTimer=setInterval(()=>{
 if(fs.existsSync(stopRequest)){
  const request=JSON.parse(fs.readFileSync(stopRequest,'utf8'));
  if(!request.afterGame||!['playing','starting','connecting-game'].includes(status.stage)||client?.latestState?.winner){shutdown(request.afterGame?'stop-after-game':'stop-request');return;}
  if(!status.stopAfterGame){status.stopAfterGame=true;save();}
 }
 if(Date.now()>=deadline){shutdown('deadline');return;}
 if(createPending&&Date.now()-createRequestedAt>15000){createPending=false;status.stage='waiting';save();scheduleRepair('room-create-not-acknowledged');}
 if(Date.now()-lastVisibilityCheck>60000)verifyPublicVisibility();
 if(status.stage==='waiting'&&client?.lobby?.connected)return;
 if(status.stage==='playing'&&client?.latestState){
  const s=client.latestState;const p=s.players?.[account.username];
  const signature=JSON.stringify([client.commandCount,p?.menuTitle,p?.buttons,p?.selectCard]);
  if(signature!==staleSignature){staleSignature=signature;staleSince=Date.now();}
  // Long human turns are allowed; only a stalled bot decision is actionable.
  if(Date.now()-staleSince>120000&&(p?.selectCard||p?.buttons?.length)&&!s.winner){status.warning='Bot prompt unchanged for over 120 seconds';save();}
 }
},2000);
async function main(){
 if(Date.now()>=deadline){await shutdown('deadline-already-passed');return;}
 client=new HostClient(account.username,account.password,profile.policyKey||profileKey,'__none__',{deckId:profileServer.deckId,deckName:profile.name});
 client.on('games',games=>{roomIndex.snapshot(games);scheduleRepair('lobby-snapshot-room-missing')});
 client.on('newgame',games=>{roomIndex.update(games)});
 client.on('updategame',games=>{roomIndex.update(games)});
 client.on('removegame',games=>{roomIndex.remove(games);scheduleRepair('server-removed-pending-room')});
 client.on('roomCleared',()=>scheduleRepair('server-cleared-room'));
 client.on('room',room=>{
  if(stopping||!room?.players?.[account.username])return;
  roomIndex.update([room]);
  clearTimeout(finishTimer);finishTimer=null;createPending=false;status.gameId=room.id;status.roomName=room.name;
  status.players=Object.fromEntries(Object.entries(room.players).map(([name,p])=>[name,{deckSelected:!!p.deck?.selected}]));
  status.stage=room.started?'playing':'waiting';status.lastUpdate=new Date().toISOString();save();
  const players=Object.values(room.players).filter(p=>!p.left);
  if(!room.started&&players.length===2&&players.every(p=>p.deck?.selected)&&!startedRooms.has(room.id)&&Date.now()<deadline){
   startedRooms.add(room.id);status.stage='starting';save();client.lobby.emit('startgame',room.id);log('auto-start',{gameId:room.id,opponent:players.find(p=>p.name!==account.username)?.name});
  }
 });
 client.on('state',state=>{
  if(sendGG(state,client.game,ggSentGames)){
   status.ggSentGameIds=[...ggSentGames];status.lastGGGameId=state.id;save();record(state.id,{type:'gg-sent',message:'gg'});log('gg-sent',{gameId:state.id,winner:state.winner});
  }
  if(stopping)return;
  status.gameId=state.id;status.stage=state.winner?'finished':'playing';status.lastUpdate=new Date().toISOString();status.commands=client.commandCount;
  status.players=Object.fromEntries(Object.entries(state.players||{}).map(([name,p])=>[name,{keys:p.stats?.keys,amber:p.stats?.amber}]));
  record(state.id,{type:'visible-state',state:compact(state)});
  if(state.winner&&!completedGames.has(state.id)){
   completedGames.add(state.id);status.completedGames++;status.lastWinner=state.winner;
   status.completedGameIds=[...completedGames];
   record(state.id,{type:'result',winner:state.winner});
   // Give the current opponent a chance to request a rematch, then offer a fresh room.
  }
  if(state.winner&&!finishTimer)finishTimer=setTimeout(()=>{finishTimer=null;reopen(state.id)},10000);
  save();
 });
 client.on('command',command=>{if(status.gameId)record(status.gameId,{type:'bot-command',command,label:client.policyMemory.lastLabel});});
 client.on('decisionError',error=>{status.error=error;save()});
 client.on('connectionFailure',error=>{status.error=error.message;save()});
 await client.connect();
 if(!client.room&&!client.game)createRoom();
 client.lobby.on('gameerror',message=>{status.error=message;save()});
 client.lobby.on('disconnect',reason=>{if(!stopping){status.stage='reconnecting';status.disconnectReason=reason;save()}});
 if(Number.isFinite(deadline))setTimeout(()=>shutdown('deadline'),Math.max(0,deadline-Date.now()));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>shutdown(signal));
 log('remote-host-ready',{username:account.username,deadline:status.deadline});
}
if(require.main===module)main().catch(error=>{status.stage='error';status.error=error.message;save();console.error(error.message);clearInterval(healthTimer);client?.close();process.exit(1)});
