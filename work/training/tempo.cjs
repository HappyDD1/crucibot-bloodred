const data=require('./card-data.json');
const houseNames=new Set(['brobnar','dis','logos','mars','sanctum','shadows','untamed','staralliance','saurian','unfathomable','ekwidon','geistoid','skyborn','redemption']);
const houses=card=>[...new Set([...(card.houses||[]),card.printedHouse||data[card.id]?.house,...(card.enhancements||[]).filter(x=>houseNames.has(x))].filter(Boolean))];
const inHouse=(card,house)=>houses(card).includes(house);
const rules=card=>(data[card.id]?.text||'').toLowerCase();
function cycling(card){
 if(card.id==='junk-restoration')return 7;
 if(card.id==='help-from-future-self')return 6;
 if(card.id==='timetraveller')return 5;
 return /play[^\n]*draw [1-9]/.test(rules(card))?3:0;
}
function retention(card,me,baseValue){
 let value=baseValue+cycling(card);
 value+=({'wellstring':7,'rose-of-sharon':7,'parabyte':6})[card.id]||0;
 const available=inHouse(card,me.activeHouse)&&card.canPlay!==false;
 if(available)value+=24;
 value+=(card.enhancements||[]).filter(x=>['draw','amber','damage','capture'].includes(x)).length*0.8;
 const board=me.cardPiles?.cardsInPlay||[];
 if(card.id==='de-doss'&&!board.some(c=>c.type==='creature'))value-=5;
 if(card.id==='remote-access')value+=1;
 return value;
}
function playTempo(card,me,hand){
 const current=inHouse(card,me.activeHouse)&&card.canPlay;
 if(!current)return 0;
 let score=8+cycling(card);
 if(/\balpha\b/.test(rules(card)))score+=60;
 const otherPlayable=hand.filter(c=>c.uuid!==card.uuid&&c.canPlay&&inHouse(c,me.activeHouse)).length;
 const forcedDiscards=(card.enhancements||[]).filter(x=>x==='discard').length;
 // Resolve compulsory discard icons after using other cards of this house.
 score-=forcedDiscards*Math.min(32,otherPlayable*8);
 if(card.id==='sloppy-labwork')score-=Math.min(24,otherPlayable*6);
 return score;
}
module.exports={houses,inHouse,cycling,retention,playTempo};
