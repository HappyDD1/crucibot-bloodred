const data=require('./card-data.json');
function promptCommand(state,name){const p=state.players?.[name];if(!p)return null;
 const source=p.controls?.find(c=>c.source)?.source;
 if(source?.id==='doppelganger'&&p.selectCard){const selectable=(p.cardPiles?.cardsInPlay||[]).filter(c=>c.selectable&&!c.selected),other=selectable.filter(c=>c.id!=='doppelganger');
  if(other.length){other.sort((a,b)=>(/draw|steal|capture|damage/i.test(data[b.id]?.text||'')?2:0)-(/draw|steal|capture|damage/i.test(data[a.id]?.text||'')?2:0));return ['game','cardClicked',other[0].uuid];}
  const end=(p.buttons||[]).find(b=>!b.disabled&&b.arg==='discardSelf');if(end)return ['game',end.command||'menuButton',end.arg,end.uuid,end.method??null];
 }
 if(p.selectCard){
  const nested=[],top=[];const descend=(c,enemy)=>{if(c.facedown)return;for(const child of [...(c.upgrades||[]),...(c.childCards||[])]){if(child.facedown)nested.push({uuid:child.uuid,facedown:true,selectable:child.selectable,selected:child.selected,enemy});else{nested.push({...child,enemy});descend(child,enemy);}}};
  for(const [owner,player]of Object.entries(state.players)){for(const list of Object.values(player.cardPiles||{}))if(Array.isArray(list))for(const c of list){top.push(c);descend(c,owner!==name);}for(const c of player.prophecyCards||[])descend(c,owner!==name);}
  const limit=Number(p.menuTitle?.values?.amount||0),selected=[...top,...nested].filter(c=>c.selected).length;
  const candidates=nested.filter(c=>c.selectable&&!c.selected);
  if(candidates.length&&(!limit||selected<limit)&&(!top.some(c=>c.selectable&&!c.selected)||/upgrade/i.test(typeof p.menuTitle==='string'?p.menuTitle:p.menuTitle?.text||''))){
   const score=c=>c.facedown?0:c.id==='de-doss'?(c.enemy?30:-30):c.id==='bonerot-venom'?(c.enemy?-20:20):(c.enemy?5:1)+Number(data[c.id]?.amber||0);
   candidates.sort((a,b)=>score(b)-score(a));return ['game','cardClicked',candidates[0].uuid];
  }
 }
 const control=p.controls?.find(c=>c.type==='trait-name'&&c.method==='selectTraitName');if(!control)return null;
 const title=typeof p.promptTitle==='string'?p.promptTitle:p.promptTitle?.text||'';
 const relevant=source?.id==='congregate'||/congregate/i.test(title)?[p]:Object.values(state.players);
 const counts=new Map();for(const player of relevant)for(const c of player.cardPiles?.cardsInPlay||[])for(const trait of (Array.isArray(c.traits)?c.traits:data[c.id]?.traits||[]))counts.set(trait,(counts.get(trait)||0)+1);
 const trait=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]))[0]?.[0]||'specter';
 return ['game',control.command||'menuButton',trait,control.uuid,control.method];
}
module.exports={promptCommand};
