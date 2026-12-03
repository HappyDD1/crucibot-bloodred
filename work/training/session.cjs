function deadlineFromArgs(args){
 const index=args.indexOf('--stop-at');
 if(index<0)return Infinity;
 const value=Date.parse(args[index+1]);
 if(!Number.isFinite(value))throw new Error('Invalid --stop-at date');
 return value;
}
module.exports={deadlineFromArgs};
