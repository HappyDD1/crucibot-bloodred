const data=require('./card-data.json');
const rules=c=>(data[c?.id]?.text||'').toLowerCase();
const power=c=>Number(c?.modifiedPower??c?.powerPrinted??data[c?.id]?.power??0);
const health=c=>Math.max(0,power(c)-Number(c?.tokens?.damage||0));
const armor=c=>Number(c?.tokens?.armor??c?.armorPrinted??data[c?.id]?.armor??0);
const ward=c=>!!c?.tokens?.ward;
const keyword=(c,k)=>new RegExp('\\b'+k+'\\b','i').test(rules(c));
const keyCount=p=>typeof p?.stats?.keys==='number'?p.stats.keys:Object.values(p?.stats?.keys||{}).filter(Boolean).length;
function denialValue(enemy,amount=1){
 const amber=Number(enemy.stats?.amber||0),cost=Number(enemy.stats?.keyCost||6);
 if(!amber)return 0;
 return amber>=cost&&amber-amount<cost?(keyCount(enemy)>=2?45:16):amber>=cost?5:2;
}
function threat(c,enemy={},me={}){
 let value=1+power(c)*0.12;const text=rules(c);
 const named={'wellstring':8,'rose-of-sharon':8,'cændle-unit':5,'harvest-skimmer':4,'skippy-the-glorious':4};
 value+=named[c.id]||0;
 if(c.id==='parabyte')value+=6+(enemy.cardPiles?.cardsInPlay||[]).reduce((n,x)=>n+Number(x.tokens?.amber||0),0)*1.5;
 if(/keys cost|cannot forge|cannot play|cannot reap/.test(text))value+=5;
 if(/steal|gain [2-9]|capture [2-9]/.test(text))value+=3;
 if(/after reap.*(damage|deal)|action:.*(damage|deal)/.test(text))value+=2;
 if(/after.*reap.*draw|after reap:.*archive/.test(text))value+=2;
 if((c.upgrades||[]).some(u=>u.id==='de-doss'))value+=7;
 if(c.stunned)value*=0.7;
 return value;
}
function legalDefenders(board){
 const creatures=board.filter(c=>c.type==='creature');
 return creatures.filter((c,i)=>c.taunt||!creatures[i-1]?.taunt&&!creatures[i+1]?.taunt);
}
function fightValue(attacker,defender,enemy={},me={}){
 if(!attacker||attacker.stunned)return -20;
 const elusive=keyword(defender,'elusive');
 const damage=elusive?0:Math.max(0,power(attacker)-armor(defender));
 const kills=!ward(defender)&&(damage>=health(defender)||(keyword(attacker,'poison')&&damage>0));
 const retaliation=keyword(attacker,'skirmish')||elusive?0:Math.max(0,power(defender)-armor(attacker));
 const dies=!ward(attacker)&&(retaliation>=health(attacker)||(keyword(defender,'poison')&&retaliation>0));
 let score=kills?4+threat(defender,enemy,me):Math.min(3,threat(defender,enemy,me)*0.2);
 if(ward(defender)||elusive)score=1+threat(defender,enemy,me)*0.3;
 if(dies)score-=3+threat(attacker,me,enemy)*0.6+Number(attacker.tokens?.amber||0)*1.5;
 if(kills)score+=Number(defender.tokens?.amber||0)*1.2;
 // Ley survives destruction when protected by both neighbours.
 const line=(enemy.cardPiles?.cardsInPlay||[]).filter(c=>c.type==='creature');
 const index=line.findIndex(c=>c.uuid===defender.uuid);
 if(defender.id==='ley-earl-of-hurl'&&index>0&&index<line.length-1)score-=6;
 return score;
}
function bestFight(attacker,enemy,me){return Math.max(-20,...legalDefenders(enemy.cardPiles?.cardsInPlay||[]).map(c=>fightValue(attacker,c,enemy,me)));}
function damageValue(c,amount,enemy,me){
 const dealt=Math.max(0,amount-armor(c));
 const kill=!ward(c)&&dealt>=health(c);
 return (kill?15:0)+threat(c,enemy,me)*(kill?2:0.6)+(ward(c)?1:Math.min(dealt,health(c)))+Number(c.tokens?.amber||0)*(kill?2:0);
}
module.exports={power,health,armor,ward,threat,legalDefenders,fightValue,bestFight,damageValue,keyCount,denialValue};
