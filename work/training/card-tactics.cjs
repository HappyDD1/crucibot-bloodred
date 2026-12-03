const data=require('./card-data.json'),tempo=require('./tempo.cjs'),tactics=require('./tactics.cjs');
const text=c=>(data[c?.id]?.text||'').toLowerCase();
const board=p=>(p.cardPiles?.cardsInPlay||[]).filter(c=>(c.type||data[c.id]?.type)==='creature');
const discard=p=>p.cardPiles?.discard||[];
const amberIcons=c=>Number(c.cardPrintedAmber??data[c.id]?.amber??0)+(c.enhancements||[]).filter(x=>x==='amber').length;
function purgeStrength(card,enemy,me){
 let value=1;
 if((card.type||data[card.id]?.type)==='creature')value+=tactics.threat(card,enemy,me);
 if(/draw|archive|return.*hand|play.*discard|shuffle.*discard/.test(text(card)))value+=4;
 if(/steal|keys cost|cannot play|purge|destroy/.test(text(card)))value+=3;
 value+=({'timetraveller':12,'help-from-future-self':10,'infurnace':8,'wellstring':7,'rose-of-sharon':7,'parabyte':7})[card.id]||0;
 return value;
}
function ownPurgeEmergency(me,enemy){
 const amount=Number(enemy.stats?.amber||0)-Number(enemy.stats?.keyCost||6)+1;
 if(tactics.keyCount(enemy)<2||amount<1)return false;
 const maximum=p=>discard(p).map(amberIcons).sort((a,b)=>b-a).slice(0,2).reduce((a,b)=>a+b,0);
 return maximum(me)>=amount&&maximum(enemy)<amount;
}
function purgeTarget(card,me,enemy){
 const atCheck=Number(enemy.stats?.amber)>=Number(enemy.stats?.keyCost||6);
 if(card.enemy)return 100+purgeStrength(card,enemy,me)+amberIcons(card)*(atCheck?(tactics.keyCount(enemy)>=2?1000:12):1);
 if(ownPurgeEmergency(me,enemy))return 20+amberIcons(card)*20-purgeStrength(card,me,enemy)*0.2;
 return -1000;
}
function venomTarget(card,me,enemy){return card.enemy?100+tactics.threat(card,enemy,me)*2+(tactics.health(card)<=2?6:0)-tactics.armor(card)*3:-1000;}
function fateValue(card,me,enemy,prophecyId){
 if(prophecyId==='signs-point-to-yes')enemy={...enemy,stats:{...enemy.stats,amber:Math.max(Number(enemy.stats?.amber||0),Number(enemy.stats?.keyCost||6))}};
 const ownShadows=board(me).filter(c=>tempo.inHouse(c,'shadows')).length;
 const enemyBoard=board(enemy),enemyHand=(enemy.cardPiles?.hand||[]).length;
 switch(card.id){
  case 'strug':return 3+tactics.denialValue(enemy,2);
  case 'neotechnic-gopher':return 4;
  case 'eddy-of-dis':return 4+Math.min(2,discard(me).length*0.15);
  case 'predatory-lending':{const transferred=Math.min(ownShadows,Number(enemy.stats?.amber||0));return 0.5+transferred*2+(transferred?tactics.denialValue(enemy,transferred):0);}
  case 'sleight':return 0.5+Math.min(ownShadows,enemyBoard.length)*3;
  case 'rage-reset':return 0.5+Math.floor((prophecyId==='signs-point-to-yes'?Math.min(2,enemyHand):enemyHand)/2)*1.8;
  case 'unstable-dale':return 0.5+enemyBoard.reduce((sum,c)=>sum+tactics.damageValue(c,3,enemy,me)*0.35,0);
 }
 const fate=text(card).split('fate:')[1]||'';
 if(!fate)return -100;
 if(/your opponent.*draw/.test(fate))return 4;
 if(/your opponent gains 3/.test(fate))return 7;
 if(/lose [1-9]|discard.*hand|destroy.*friendly/.test(fate))return 4;
 return 1;
}
function loadFate(card,me,enemy,cardValue,prophecyId){
 if(!/fate:/i.test(text(card)))return -100;
 const useNow=card.canPlay&&tempo.inHouse(card,me.activeHouse);
 return fateValue(card,me,enemy,prophecyId)*1.4+(useNow?0:7)+Math.max(0,4-cardValue)*0.3-(useNow?4:0);
}
function prophecyScore(prophecy,me,enemy,bestLoad){
 if(prophecy.id==='bad-omen')return -Infinity;
 let score=19+Math.max(0,bestLoad)*0.55;
 if(prophecy.id==='signs-point-to-yes')score+=8;
 if(prophecy.id==='trust-your-feelings')score+=4+Math.min(4,Math.max(0,...(enemy.stats?.houses||[]).map(h=>board(enemy).filter(c=>tempo.inHouse(c,h)).length)));
 if(prophecy.id==='the-cards-will-tell')score+=4+Math.min(6,board(enemy).filter(c=>/draw/.test(text(c))).length*2);
 return score;
}
module.exports={amberIcons,purgeStrength,ownPurgeEmergency,purgeTarget,venomTarget,fateValue,loadFate,prophecyScore};
