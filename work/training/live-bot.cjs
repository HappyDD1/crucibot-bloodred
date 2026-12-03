const fs=require('node:fs');const path=require('node:path');
const {LocalClient,log}=require('../bot-bridge.cjs');
const {choose,defaults,signature}=require('./policy.cjs');
const output=path.resolve(__dirname,'../../outputs');
class LearnedClient extends LocalClient {
 constructor(username,password,deckKey='alternative',opponent='test0',options={}){
  if(deckKey!=='alternative')throw new Error('Only the Bloodred deck is configured.');
  super(username,password,false);this.deckKey=deckKey;this.opponentName=opponent;this.policyMemory={};this.policyWeights=defaults;this.decisionSerial=0;
  this.policyApi={choose,signature};
  this.on('room',room=>{
   if(!room?.players?.[this.username])return;
   if(!room.players[this.username].deck?.selected&&!this.selecting){
    const audit=options.deckId?null:JSON.parse(fs.readFileSync(path.join(output,'alternative-deck-audit.json'),'utf8'));
    const deckId=options.deckId??audit?.serverDeckIds[this.username];
    if(!deckId)throw new Error('No imported deck for '+this.username);
    this.selecting=true;this.lobby.emit('selectdeck',room.id,deckId);
    log('training-deck-selected',{username:this.username,deckKey:this.deckKey,deckName:options.deckName||audit?.name||require('./alternative-deck.json').name});
   }
  });
  this.on('state',state=>this.decide(state));
  const find=games=>{
   const list=Array.isArray(games)?games:Object.values(games||{});
   const room=list.find(game=>!game.started&&game.owner===this.opponentName&&!this.room);
   if(room)this.lobby.emit('joingame',room.id,'');
  };
  this.on('newgame',find);this.on('games',find);
 }
 async connect(){
  await super.connect();
  log('learned-bot-ready',{username:this.username,deckKey:this.deckKey,opponent:this.opponentName});
  return this;
 }
 handoff(data){
  this.policyMemory={};this.lastDecisionSignature=null;this.latestState=null;
  const modelFile=path.join(output,'policy-'+this.deckKey+'.json');
  let model=fs.existsSync(modelFile)?JSON.parse(fs.readFileSync(modelFile,'utf8')):null;
  if(model?.sourceHash){
   const files=model.sourceFiles||['policy.cjs','tempo.cjs','tactics.cjs','simulator.cjs','card-tactics.cjs'];
   const hash=require('node:crypto').createHash('sha256').update(files.map(file=>fs.readFileSync(path.join(__dirname,file))).join('')).digest('hex');
   if(model.sourceHash!==hash){log('policy-source-mismatch',{deckKey:this.deckKey,runId:model.runId});model=null;}
  }
  this.policyWeights=model?.weights||defaults;
  this.policyApi=this.deckKey==='alternative'&&model?.policyVersion==='bloodred-v4'?require('./bloodred-policy.cjs'):{choose,signature};
  this.loadedPolicyVersion=model?.policyVersion||'tempo-v3';this.loadedPolicyRunId=model?.runId||'untrained-baseline';this.loadedPolicySourceHash=model?.sourceHash||null;
  log('policy-loaded',{deckKey:this.deckKey,runId:model?.runId||'untrained-baseline',policyVersion:model?.policyVersion||'tempo-v3',sourceHash:model?.sourceHash,guidanceRunId:model?.guidanceValidation?.runId,validatedImprovement:model?.validatedImprovement||false});
  super.handoff(data);
 }
 decide(state){
  this.latestState=state;
  if(state.winner||this.scheduled)return;
  const sig=this.policyApi.signature(state,this.username);
  if(sig===this.lastDecisionSignature)return;
  this.scheduled=true;
  setTimeout(()=>{
   this.scheduled=false;const latest=this.latestState;
   if(!latest||latest.winner||!this.game?.connected)return;
   try{
    const current=this.policyApi.signature(latest,this.username);
    if(current===this.lastDecisionSignature)return;
    const command=this.policyApi.choose(latest,this.username,this.policyWeights,this.policyMemory);
    this.lastDecisionSignature=current;
    if(!command)return;
    this.commandCount++;this.decisionSerial++;
    log('learned-command',{username:this.username,deckKey:this.deckKey,label:this.policyMemory.lastLabel,command,count:this.commandCount});
    this.game.emit(...command);this.emit('command',command);
    clearTimeout(this.responseWatchdog);
    this.responseWatchdog=setTimeout(()=>{
     if(this.game?.connected && this.latestState && !this.latestState.winner && this.policyApi.signature(this.latestState,this.username)===current){
      this.lastDecisionSignature=null;
      this.decide(this.latestState);
     }
    },1500);
   }catch(error){this.errors++;log('learned-decision-error',{message:error.stack});this.emit('decisionError',{error:error.message});}
  },Number(process.env.CRUCIBOT_MOVE_DELAY_MS||60));
 }
 close(){clearTimeout(this.responseWatchdog);super.close();}
}
if(require.main===module){
 const activeFile=path.join(__dirname,'active-bot.json');
 const active=fs.existsSync(activeFile)?JSON.parse(fs.readFileSync(activeFile,'utf8')):{};
 const client=new LearnedClient(process.env.CRUCIBOT_USERNAME||'test1',process.env.CRUCIBOT_PASSWORD||'password',process.env.CRUCIBOT_TRAINING_DECK||active.deck||'alternative',process.env.CRUCIBOT_OPPONENT||'test0');
 client.connect().catch(error=>{console.error(error);client.close();process.exitCode=1;});
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{client.close();process.exit()});
}
module.exports={LearnedClient};
