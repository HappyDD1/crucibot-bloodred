function rematchCommand(state, username, opponent) {
 const player=state.players?.[username];
 const menu=player?.menuTitle;
 const title=typeof menu==='string'?menu:menu?.text||'';
 if(!state.players?.[opponent] || !/would like a rematch.*accept\?/i.test(title))return null;
 if(menu?.values?.player!==opponent)return null;
 const button=player.buttons?.find(button=>!button.disabled && button.arg==='yes');
 return button?['game',button.command||'menuButton',button.arg,button.uuid,button.method??null]:null;
}
module.exports={rematchCommand};
