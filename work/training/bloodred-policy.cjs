const crypto=require('node:crypto'),base=require('./policy.cjs'),tempo=require('./tempo.cjs'),t=require('./tactics.cjs');
const {promptCommand}=require('./prompt-policy.cjs');
const tuning={denial:1,removal:1,engine:1,cycling:1,archive:1};
const text=v=>typeof v==='string'?v:v?.text||'';
const cards=p=>Object.entries(p?.cardPiles||{}).flatMap(([zone,cs])=>Array.isArray(cs)?cs.map(c=>({...c,zone})):[]);
const board=p=>(p.cardPiles?.cardsInPlay||[]).filter(c=>(c.type||base.metadata(c).type)==='creature');
const amber=c=>Number(c.tokens?.amber||0);
function signature(s,n){return crypto.createHash('sha1').update(base.signature(s,n)+JSON.stringify(s.players?.[n]?.cardDamage||{})).digest('hex');}
function denial(enemy,captured=0,raised=0){const a=Number(enemy.stats?.amber||0),cost=Number(enemy.stats?.keyCost||6);captured=Math.min(a,captured);return a>=cost&&a-captured<cost+raised?(t.keyCount(enemy)>=2?48:19):captured*1.5+raised*0.7;}
const flanks=line=>line.length>1?[line[0],line[line.length-1]]:line;
function flagsAmount(me,enemy){const ends=[...flanks(board(me)),...flanks(board(enemy))];return ends.some((c,i)=>ends.some((other,j)=>i!==j&&tempo.houses(c).some(h=>tempo.inHouse(other,h))))?2:1;}
function lineValue(line,me,enemy){let score=0;for(let i=0;i<line.length;i++){
 const c=line[i],neighbors=[line[i-1],line[i+1]].filter(Boolean);
 if(c.id==='rose-of-sharon')score+=Math.max(0,...neighbors.map(t.power))*(me.stats?.keys?.red?2:1)*1.5;
 if(c.id==='ley-earl-of-hurl'&&i>0&&i<line.length-1)score+=7;
 if(c.id==='indigo-halyard'&&enemy.stats?.keys?.blue)score+=neighbors.reduce((sum,n)=>sum+Math.min(6,t.threat(n,me,enemy)),0)*0.5;
 if((i===0||i===line.length-1)&&tempo.inHouse(c,'skyborn'))score+=0.5;
 }return score;}
function insertion(line,card,index,me,enemy){const changed=line.filter(c=>c.uuid!==card.uuid);changed.splice(index,0,card);return lineValue(changed,me,enemy);}
function survivesForFollowup(attacker,enemy,me){
 const defender=t.legalDefenders(board(enemy)).sort((a,b)=>t.fightValue(attacker,b,enemy,me)-t.fightValue(attacker,a,enemy,me)||a.id.localeCompare(b.id))[0];if(!defender)return false;
 const ownRules=base.metadata(attacker).text||'',rules=base.metadata(defender).text||'',hazard=Number(/hazardous\s+(\d+)/i.exec(rules)?.[1]||0);
 if(t.ward(attacker)&&!hazard)return true;
 if(/skirmish/i.test(ownRules))return t.ward(attacker)||t.health(attacker)>hazard;
 if(/poison/i.test(rules))return false;
 // Conservatively require survival even without armor or unused elusive.
 return t.health(attacker)>hazard+t.power(defender);
}
function choose(state,name,parameters=base.defaults,memory={},rng=Math.random){
 const me=state.players?.[name];if(!me||state.winner)return null;
 const protocol=promptCommand(state,name);if(protocol){memory.last=protocol;memory.lastLabel='bloodred:prompt-control';return protocol;}
 const enemy=Object.entries(state.players).find(([n])=>n!==name)?.[1]||{},own=cards(me),ours=board(me),theirs=board(enemy),hand=own.filter(c=>c.zone==='hand');
 const cfg={...tuning,...parameters.bloodred},weights={...parameters,card:{...parameters.card}},boosts={};
 const parabytes=ours.filter(c=>c.id==='parabyte').length,held=ours.reduce((n,c)=>n+amber(c),0);
 const bestHit=amount=>Math.max(0,...theirs.map(c=>t.damageValue(c,amount,enemy,me)));
 for(const c of own){let bonus=0;if(c.zone==='hand'){
  if(c.id==='parabyte')bonus+=cfg.denial*Math.max(0,denial(enemy,1,held+parabytes+1)-t.denialValue(enemy));
  if(c.id==='veil-of-ectoplasm'&&ours.length){const n=own.filter(x=>x.zone==='discard'&&tempo.inHouse(x,'geistoid')).length;bonus+=cfg.denial*Math.max(0,denial(enemy,n,Math.min(n,Number(enemy.stats?.amber||0))*parabytes)-t.denialValue(enemy,n));}
  if(c.id==='against-all-flags')bonus+=cfg.denial*Math.max(0,denial(enemy,flagsAmount(me,enemy))-t.denialValue(enemy))+Math.min(Number(enemy.stats?.amber||0),flagsAmount(me,enemy));
  if(c.id==='pke-syphonator')bonus+=cfg.engine*Math.min(12,(Number(enemy.numArchivesCards)||(enemy.cardPiles?.archives||[]).length)*2);
  if(c.id==='seeker-missiles'&&[...flanks(ours),...flanks(theirs)].some(x=>tempo.inHouse(x,'skyborn')))bonus+=cfg.removal*bestHit(2)*0.25;
  if(c.id==='wurm-tunnel'&&[...ours,...theirs].some(x=>amber(x)>0))bonus+=cfg.cycling*4;
  if(c.id==='junk-restoration')bonus+=cfg.cycling*2;
  if(['wellstring','rose-of-sharon'].includes(c.id)&&theirs.length)bonus+=cfg.engine*2;
 }
 if(c.id)boosts[c.id]=Math.max(boosts[c.id]||0,bonus);
 }
 for(const [id,bonus]of Object.entries(boosts))weights.card[id]=(parameters.card?.[id]||0)+bonus;
 // Each allocation click changes cardDamage without changing the board. Do not
 // treat repeated legal two-damage allocations as rejected duplicate clicks.
 const allocation=JSON.stringify(me.cardDamage||{});if(memory.bloodredAllocation!==allocation){memory.signature=null;memory.tried=new Set();memory.bloodredAllocation=allocation;}
 const command=base.choose(state,name,weights,memory,rng);if(!command)return null;
 const menu=text(me.menuTitle).toLowerCase(),prompt=text(me.promptTitle).toLowerCase(),source=me.controls?.find(c=>c.source)?.source;
 const actor=own.find(c=>c.uuid===memory.actorUuid)||own.find(c=>c.id===source?.id&&c.zone==='cardsInPlay');
 const options=[];const add=(cmd,score,label)=>{if(!memory.tried?.has(JSON.stringify(cmd)))options.push({command:cmd,score,label});};
 const button=(b,score,label)=>add(['game',b.command||'menuButton',b.arg??null,b.uuid,b.method??null],score,label);
 if(/which key.*forge/.test(menu+' '+prompt))for(const b of (me.buttons||[]).filter(b=>!b.disabled)){
  const label=text(b.text).toLowerCase();let score=0;
  if(/blue/.test(label))score=2+own.filter(c=>['razor-s-gambit','indigo-halyard'].includes(c.id)&&['hand','cardsInPlay','archives'].includes(c.zone)).length*3;
  if(/red/.test(label))score=1+own.filter(c=>c.id==='rose-of-sharon'&&['hand','cardsInPlay','archives'].includes(c.zone)).reduce((n,c)=>n+(c.zone==='cardsInPlay'?10:4),0);
  button(b,score,'bloodred:forge-'+label);
 }
 if(/which flank.*place/.test(menu)&&source?.type==='creature')for(const b of (me.buttons||[]).filter(b=>!b.disabled)){
  const label=text(b.text).toLowerCase();let score=-Infinity;
  if(label==='left')score=insertion(ours,source,0,me,enemy);if(label==='right')score=insertion(ours,source,ours.length,me,enemy);
  if(/deploy/.test(label))score=Math.max(...ours.map((c,i)=>insertion(ours,source,i+(label.includes('right')?1:0),me,enemy)));
  if(Number.isFinite(score))button(b,score,'bloodred:position-'+label);
 }
 if(me.selectCard){const selectable=own.filter(c=>c.selectable&&!c.selected),enemySelectable=cards(enemy).filter(c=>c.selectable&&!c.selected);
  if(/select a card to deploy/.test(menu)&&source?.type==='creature')for(const c of selectable.filter(c=>c.zone==='cardsInPlay')){const index=ours.findIndex(x=>x.uuid===c.uuid)+(menu.includes('right')?1:0);add(['game','cardClicked',c.uuid],insertion(ours,source,index,me,enemy),'bloodred:deploy-next-to-'+c.id);}
  else if(source?.id==='seeker-missiles'&&me.cardDamage!==undefined){
   for(const c of [...selectable,...enemySelectable].filter(c=>c.zone==='cardsInPlay'&&c.type==='creature')){
    const allocated=Number(me.cardDamage[c.uuid]?.damage||0);const killAt=t.health(c)+t.armor(c);let score;
    if(c.zone==='cardsInPlay'&&enemySelectable.some(x=>x.uuid===c.uuid)){
     score=t.damageValue(c,allocated+2,enemy,me)-t.damageValue(c,allocated,enemy,me)+t.threat(c,enemy,me)*0.25;
     if(allocated>=killAt||t.ward(c)&&allocated>0)score=-100;
    }else score=-200-t.threat(c,me,enemy);
    add(['game','cardClicked',c.uuid],score,'bloodred:missile-'+c.id);
   }
  }
  else if(source?.id==='sloppy-labwork'&&/archive/.test(menu))for(const c of selectable.filter(c=>c.zone==='hand'))add(['game','cardClicked',c.uuid],base.cardValue(c,parameters)+(tempo.inHouse(c,me.activeHouse)?-30:8),'bloodred:archive-'+c.id);
  else if(['razor-s-gambit','indigo-halyard'].includes(source?.id)&&!/attack|bonus icon/.test(menu))for(const c of selectable.filter(c=>c.zone==='cardsInPlay'&&c.type==='creature')){
   const fight=t.bestFight(c,enemy,me),followup=c.id==='wellstring'&&fight>0&&survivesForFollowup(c,enemy,me)?bestHit(3)*0.4:0;
   add(['game','cardClicked',c.uuid],fight+followup,'bloodred:ready-fighter-'+c.id);
  }
  else if(source?.id==='wurm-tunnel'&&!/bonus icon/.test(menu))for(const c of [...selectable,...enemySelectable].filter(c=>c.zone==='cardsInPlay'&&amber(c)>0)){
   const friendly=selectable.some(x=>x.uuid===c.uuid),opensForge=friendly&&parabytes&&Number(enemy.stats?.amber)>=Number(enemy.stats?.keyCost||6)-parabytes;
   add(['game','cardClicked',c.uuid],friendly?(opensForge?-30:8):5,'bloodred:remove-captured-'+c.id);
  }
  else if(source?.id==='rose-of-sharon'&&!/deploy|bonus icon|attack|fight/.test(menu)){
   const ownTargets=selectable.filter(c=>c.zone==='cardsInPlay'),enemyTargets=enemySelectable.filter(c=>c.zone==='cardsInPlay');
   if(ownTargets.length&&!enemyTargets.length)for(const c of ownTargets)add(['game','cardClicked',c.uuid],t.power(c),'bloodred:rose-neighbor-'+c.id);
   if(enemyTargets.length){const index=ours.findIndex(c=>c.uuid===actor?.uuid),neighbors=[ours[index-1],ours[index+1]].filter(Boolean),remembered=neighbors.find(c=>c.uuid===memory.bloodredRoseNeighbor);const amount=t.power(remembered)||Math.max(0,...neighbors.map(t.power));for(const c of enemyTargets)add(['game','cardClicked',c.uuid],t.damageValue(c,amount,enemy,me),'bloodred:rose-damage-'+c.id);}
  }
 }
 if(options.length){options.sort((a,b)=>b.score-a.score||a.label.localeCompare(b.label));const selected=options[0];memory.last=selected.command;memory.lastLabel=selected.label;if(selected.label.startsWith('bloodred:rose-neighbor-'))memory.bloodredRoseNeighbor=selected.command[2];return selected.command;}
 return command;
}
module.exports={...base,choose,signature,tuning,denial,flagsAmount,lineValue,insertion,survivesForFollowup};
