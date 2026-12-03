function sendGG(state,socket,sent){
 if(!state?.id||!state.winner||!socket?.connected||sent.has(state.id))return false;
 sent.add(state.id);socket.emit('game','chat','gg');return true;
}
module.exports={sendGG};
