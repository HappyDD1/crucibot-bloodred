const list=value=>Array.isArray(value)?value:Object.values(value||{});
class RoomIndex {
 constructor(username){this.username=username;this.rooms=new Map();this.initialized=false;}
 snapshot(games){this.rooms=new Map(list(games).map(room=>[room.id,room]));this.initialized=true;}
 update(games){for(const room of list(games))if(room?.id)this.rooms.set(room.id,room);}
 remove(games){for(const room of list(games)){const id=typeof room==='string'?room:room?.id;if(id)this.rooms.delete(id);}}
 ownRooms(){return [...this.rooms.values()].filter(room=>room.owner===this.username||room.players?.[this.username]&&!room.players[this.username].left);}
 needsRoom({now=Date.now(),deadline,stage,connected,creating,reopening,stopping,activeState}){
  if(!this.initialized||!connected||creating||reopening||stopping||now>=deadline)return false;
  if(['playing','starting','connecting-game','finished','stopping','stopped'].includes(stage))return false;
  if(activeState&&!activeState.winner&&activeState.players?.[this.username])return false;
  return this.ownRooms().length===0;
 }
}
module.exports={RoomIndex};
