const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{Worker}=require('node:worker_threads'),{spawnSync}=require('node:child_process');
const policy=require('./bloodred-policy.cjs'),{random}=require('./simulator.cjs'),online=require('./bloodred-online-opponents.json');
const args=process.argv.slice(2),opt=(key,fallback)=>{const i=args.indexOf('--'+key);return i<0?fallback:args[i+1];};
if(args.includes('--help')||args.includes('-h')){
 console.log('Usage: node train-bloodred.cjs [--self-play] [--rerank] [--generations N] [--population N] [--initial MODEL] [--preflight] [--deadline ISO_TIME]');
 process.exit(0);
}
const generations=Number(opt('generations',8)),population=Number(opt('population',8)),games=Number(opt('games',48)),workers=Number(opt('workers',8));
const selfPlay=args.includes('--self-play'),seedOffset=Number(opt('seed-offset',0));
const out=path.resolve(__dirname,'../../outputs'),runId='bloodred-'+new Date().toISOString().replace(/[:.]/g,'-'),runDir=path.join(__dirname,'runs',runId);fs.mkdirSync(runDir,{recursive:true});
const sources=['policy.cjs','tempo.cjs','tactics.cjs','simulator.cjs','card-tactics.cjs','bloodred-policy.cjs','prompt-policy.cjs'];const sourceHash=crypto.createHash('sha256').update(sources.map(f=>fs.readFileSync(path.join(__dirname,f))).join('')).digest('hex');for(const f of [...sources,'bloodred-worker.cjs','train-bloodred.cjs'])fs.copyFileSync(path.join(__dirname,f),path.join(runDir,f));
const base=policy.defaults,started=Date.now(),deadline=Date.parse(opt('deadline',new Date(Date.now()+7200000).toISOString()));const initialFile=opt('initial',null),initialData=initialFile?JSON.parse(fs.readFileSync(initialFile)):null;let total=0,id=0,champion=initialData?(initialData.champion||initialData.weights):{...base,card:{},bloodred:{...policy.tuning}},history=[],halt=false;
const status={runId,pid:process.pid,stage:'preflight',sourceHash,initialWeightsFrom:initialFile,selfPlay,seedOffset,started:new Date(started).toISOString(),deadline:new Date(deadline).toISOString(),workers,trainingMethod:'Deck-specific rules and evolutionary parameter search in local Keyteki. Public opponent deck lists from today; no public games or model API calls.'};
const atomic=(file,value)=>{const tmp=file+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value,null,2));for(let retry=0;;retry++){try{fs.renameSync(tmp,file);return;}catch(e){if(!['EPERM','EACCES','EBUSY'].includes(e.code)||retry>=39)throw e;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,25);}}};
function progress(stage,extra={}){Object.assign(status,{stage,gamesCompleted:total,updated:new Date().toISOString(),elapsedSeconds:Math.round((Date.now()-started)/1000),...extra});atomic(path.join(out,'bloodred-training-progress.json'),status);console.log(JSON.stringify(status));}
class Pool{
 constructor(){this.queue=[];this.slots=Array.from({length:workers},()=>{const slot={};this.start(slot);return slot;});}
 start(slot){slot.worker=new Worker(path.join(__dirname,'bloodred-worker.cjs'),{resourceLimits:{maxOldGenerationSizeMb:512}});slot.worker.on('message',m=>{if(!slot.job||m.id!==slot.job.task.id)return;if(m.progress){slot.progress=m.progress;return;}const job=slot.job;slot.job=null;clearTimeout(slot.timer);m.error?job.reject(new Error(m.error)):job.resolve(m.result);this.pump();});slot.worker.on('error',e=>{if(slot.job){clearTimeout(slot.timer);slot.job.reject(e);slot.job=null;}while(this.queue.length)this.queue.shift().reject(e);});}
 run(task){return new Promise((resolve,reject)=>{this.queue.push({task:{id:++id,...task},resolve,reject});this.pump();});}
 pump(){for(const slot of this.slots)if(!slot.job&&this.queue.length){slot.job=this.queue.shift();slot.progress=null;const job=slot.job;slot.timer=setTimeout(()=>{if(slot.job!==job)return;slot.worker.terminate();slot.job=null;const stat={keys:0,amber:0,turns:0,board:0,cardsPlayed:0};job.resolve({seed:job.task.seed,winner:null,stalled:true,errors:['Local simulation wall-clock limit (40 seconds)'],stats:[stat,stat],trace:[],lastProgress:slot.progress});this.start(slot);this.pump();},40000);slot.worker.postMessage(slot.job.task);}}
 async close(){for(const slot of this.slots)clearTimeout(slot.timer);await Promise.all(this.slots.map(s=>s.worker.terminate()));}
}
const pool=new Pool();
const opponentWeights=()=>base;
async function evaluate(weights,tasks,stage,variant='new'){
 const rows=await Promise.all(tasks.map((task,index)=>pool.run({...task,variant,weights,opponentWeights:task.opponentWeights||opponentWeights(task.opponent)}).then(result=>{total++;const row={stage,index,task,...result};fs.appendFileSync(path.join(runDir,'games.jsonl'),JSON.stringify(row)+'\n');if(result.stalled||result.errors.length)atomic(path.join(runDir,'failure-'+total+'.json'),row);if(total%24===0)progress(stage);return row;})));
 const wins=rows.filter(r=>r.winner==='p0').length,bad=rows.filter(r=>r.stalled||r.errors.length).length;return {games:rows.length,wins,losses:rows.filter(r=>r.winner==='p1').length,failures:bad,winRate:wins/rows.length,score:(wins-bad*3)/rows.length+rows.reduce((sum,r)=>sum+0.002*(r.stats[0].keys-r.stats[1].keys),0)/rows.length,results:rows};
}
const schedule=(names,seeds,baseSeed)=>names.flatMap((opponent,i)=>Array.from({length:seeds},(_,j)=>['p0','p1'].map(firstPlayer=>({opponent,seed:baseSeed+i*1000+j,firstPlayer}))).flat());
function mutate(parent,rng,scale){const next=JSON.parse(JSON.stringify(parent)),normal=()=>Array.from({length:6},rng).reduce((a,b)=>a+b,0)-3;for(const key of ['hand','ready','amber','creature','power','draw','control','archive','reap','action','targetThreat','houseArchive'])if(rng()<0.7)next[key]=Math.max(key==='power'?0.02:0.15,Math.min(key==='power'?0.5:9,parent[key]*Math.exp(normal()*scale)));for(const key of Object.keys(policy.tuning))if(rng()<0.6)next.bloodred[key]=Math.max(0.2,Math.min(3,parent.bloodred[key]*Math.exp(normal()*scale)));for(const c of require('./alternative-deck.json').cards)if(rng()<0.4)next.card[c.id]=Math.max(-5,Math.min(5,(next.card[c.id]||0)+normal()*scale*4));return next;}
const compact=r=>({...r,results:undefined});const group=r=>Object.fromEntries([...new Set(r.results.map(g=>g.task.opponent))].map(name=>{const rows=r.results.filter(g=>g.task.opponent===name);return [name,{games:rows.length,wins:rows.filter(g=>g.winner==='p0').length,failures:rows.filter(g=>g.stalled||g.errors.length).length}];}));
function paired(before,after){let gains=0,losses=0;for(let i=0;i<before.results.length;i++){const b=before.results[i],a=after.results[i];if(b.winner!=='p0'&&a.winner==='p0')gains++;if(b.winner==='p0'&&a.winner!=='p0')losses++;}const n=gains+losses;let p=0,term=2**(-n);for(let k=0;k<=n;k++){if(k>=gains)p+=term;term*=(n-k)/(k+1);}return {gains,losses,oneSidedP:p};}
async function main(){progress('preflight');const names=[...online.train.map((d,i)=>'train'+i),...online.heldout.map((d,i)=>'heldout'+i),'mirror'];
 const reused=opt('reuse',null);if(reused){const previousHash=crypto.createHash('sha256').update(sources.map(f=>fs.readFileSync(path.join(reused,f))).join('')).digest('hex');if(previousHash!==sourceHash)throw new Error('Cannot reuse baseline after policy changes');status.reusedFrom=reused;}
 const previousPre=reused?JSON.parse(fs.readFileSync(path.join(reused,'preflight.json'))):null;
 const preflightTasks=schedule(names,1,1126000000),beforePre=previousPre?.before||await evaluate(base,preflightTasks,'preflight-old','old'),afterPre=previousPre?.after||await evaluate(champion,preflightTasks,'preflight-new');
 const excluded=names.filter(name=>[...beforePre.results,...afterPre.results].some(r=>r.task.opponent===name&&(r.stalled||r.errors.length)));atomic(path.join(runDir,'preflight.json'),{before:beforePre,after:afterPre,excluded});
 if(args.includes('--preflight')){progress('preflight-complete',{excluded,failures:beforePre.failures+afterPre.failures});return;}
 if(afterPre.results.some(r=>(r.stalled||r.errors.length)&&['mirror'].includes(r.task.opponent)))throw new Error('Native deck preflight failed; fix policy before searching');
 const trainNames=names.filter(n=>(n.startsWith('train')||['mirror'].includes(n))&&!excluded.includes(n)),heldout=names.filter(n=>n.startsWith('heldout')&&!excluded.includes(n));if(trainNames.length<5||heldout.length<3)throw new Error('Not enough supported diverse opponent decks');
 const validationNames=[...heldout,'mirror'];const heldoutTasks=schedule(validationNames,15,1217000000);const baseline=reused?JSON.parse(fs.readFileSync(path.join(reused,'baseline.json'))):await evaluate(base,heldoutTasks,'heldout-baseline','old');atomic(path.join(runDir,'baseline.json'),baseline);if(baseline.failures)throw new Error('Heldout baseline has incomplete games; inspect before changing the benchmark');
 let initial;
 if(reused&&args.includes('--reuse-warm')){
  const reusedCandidate=JSON.parse(fs.readFileSync(path.join(reused,'candidate.json'))),priorReport=JSON.parse(fs.readFileSync(path.join(reused,'report.json'))),priorInitialData=JSON.parse(fs.readFileSync(path.resolve(priorReport.initialWeightsFrom))),priorInitial=priorInitialData.champion||priorInitialData.weights;
  const dataset=JSON.stringify(champion)===JSON.stringify(reusedCandidate.weights)?'validation.json':JSON.stringify(champion)===JSON.stringify(priorInitial)?'rules-validation.json':null;
  if(!dataset)throw new Error('Warm reuse requires exactly matching weights');initial=JSON.parse(fs.readFileSync(path.join(reused,dataset)));status.reusedWarmFrom=path.join(reused,dataset);
 }else initial=await evaluate(champion,heldoutTasks,'rules-validation');
 atomic(path.join(runDir,'rules-validation.json'),initial);
 const rng=random(2026111022);let hall=[champion];
 for(let generation=1;generation<=generations;generation++){
  if(Date.now()>deadline-480000){halt=true;break;}
  const candidates=[champion,...Array.from({length:population-1},(_,i)=>mutate(i===population-2?{...base,card:{},bloodred:{...policy.tuning}}:champion,rng,0.7/(1+generation*0.12)))];
  const publicTrain=trainNames.filter(n=>n.startsWith('train'));
  const publicAt=i=>publicTrain[((generation+seedOffset)*7+i)%publicTrain.length];
  const cycle=selfPlay?['mirror',publicAt(0),'mirror',publicAt(1),publicAt(2),publicAt(3),'mirror',publicAt(4),publicAt(5),publicAt(6)]:trainNames;
  const tasks=Array.from({length:games},(_,i)=>{const opponent=cycle[Math.floor(i/2)%cycle.length];return {opponent,seed:1130000000+(generation+seedOffset)*10000+Math.floor(i/2),firstPlayer:i%2?'p1':'p0',...(selfPlay&&opponent==='mirror'?{opponentVariant:'new',opponentWeights:hall[Math.max(0,hall.length-1-Math.floor(i/24))]}:{})};});
  const results=[];for(let i=0;i<candidates.length;i++){if(Date.now()>deadline-480000){halt=true;break;}progress('search',{generation,candidate:i+1,population,trainOpponents:trainNames,heldoutOpponents:heldout,excluded});const result=await evaluate(candidates[i],tasks,'search-g'+generation+'-c'+i);results.push({candidateIndex:i,weights:candidates[i],...result});}
  if(!results.length)break;
  results.sort((a,b)=>b.score-a.score);champion=results[0].weights;hall.push(champion);history.push({generation,results:results.map(compact)});atomic(path.join(runDir,'checkpoint.json'),{generation,champion,history});progress('generation-complete',{generation,bestWinRate:results[0].winRate});
 }
 const rankedSnapshots=[];
 if(args.includes('--rerank')&&Date.now()<deadline-600000){
  const poolWeights=hall.filter((w,i,a)=>a.findIndex(other=>JSON.stringify(other)===JSON.stringify(w))===i);
  const tasks=Array.from({length:96},(_,i)=>{const opponent=trainNames[Math.floor(i/2)%trainNames.length];return {opponent,seed:1146000000+seedOffset*10000+Math.floor(i/2),firstPlayer:i%2?'p1':'p0',...(selfPlay&&opponent==='mirror'?{opponentVariant:'new',opponentWeights:hall[hall.length-1]}:{})};});
  for(let i=0;i<poolWeights.length;i++){progress('rerank',{snapshot:i+1,snapshots:poolWeights.length});const result=await evaluate(poolWeights[i],tasks,'rerank-'+i);rankedSnapshots.push({weights:poolWeights[i],...compact(result)});}
  rankedSnapshots.sort((a,b)=>b.score-a.score);champion=rankedSnapshots[0].weights;atomic(path.join(runDir,'snapshot-ranking.json'),rankedSnapshots);
 }
 const validation=await evaluate(champion,heldoutTasks,'candidate-validation'),pair=paired(baseline,validation);atomic(path.join(runDir,'validation.json'),validation);
 const candidate={schema:3,type:'evolution-optimized-linear-priority-policy',deckKey:'alternative',deckId:require('./alternative-deck.json').uuid,deckName:require('./alternative-deck.json').name,policyVersion:'bloodred-v4',weights:champion,sourceFiles:sources,sourceHash,runId,created:new Date().toISOString(),validatedImprovement:false};atomic(path.join(out,'policy-bloodred-candidate.json'),candidate);atomic(path.join(runDir,'candidate.json'),candidate);
 const checks=spawnSync(process.execPath,[path.join(__dirname,'bloodred-check.cjs')],{env:{...process.env,CRUCIBOT_TEST_MODEL:path.join(out,'policy-bloodred-candidate.json')},encoding:'utf8'});atomic(path.join(runDir,'regressions.json'),{status:checks.status,stdout:checks.stdout,stderr:checks.stderr});
 const improvement=validation.winRate-baseline.winRate,approved=validation.failures===0&&baseline.failures===0&&checks.status===0&&validation.wins-baseline.wins>=Math.ceil(0.05*baseline.games)&&pair.oneSidedP<0.05;
 const existingFile=path.join(out,'policy-alternative.json'),existing=fs.existsSync(existingFile)?JSON.parse(fs.readFileSync(existingFile)):null;
 const replacesIncumbent=approved&&(!existing||existing.sourceHash!==sourceHash||validation.wins>=(existing.comparison?.candidate?.wins||0));
 const report={...status,finished:new Date().toISOString(),haltedForDeadline:halt,sourceHash,gamesCompleted:total,excluded,baseline:compact(baseline),rules:compact(initial),candidate:compact(validation),paired:pair,improvement,perOpponent:{baseline:group(baseline),candidate:group(validation)},promoted:approved,leap:approved&&validation.wins-baseline.wins>=Math.ceil(0.15*baseline.games)&&pair.oneSidedP<0.01,regressionsPassed:checks.status===0,runDirectory:runDir,history,rankedSnapshots};
 if(replacesIncumbent){candidate.validatedImprovement=true;candidate.comparison={baseline:compact(baseline),candidate:compact(validation),...pair,improvement};atomic(path.join(out,'policy-alternative.json'),candidate);}
 report.replacesIncumbent=replacesIncumbent;
 atomic(path.join(out,'bloodred-iteration-report.json'),report);atomic(path.join(runDir,'report.json'),report);progress('complete',{promoted:approved,leap:report.leap,baselineWinRate:baseline.winRate,candidateWinRate:validation.winRate,failures:validation.failures,improvement});console.log(JSON.stringify({...report,history:undefined}));
}
main().catch(e=>{progress('failed',{error:e.stack});process.exitCode=1;}).finally(()=>pool.close());
