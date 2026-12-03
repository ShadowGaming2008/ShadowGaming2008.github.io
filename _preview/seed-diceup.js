import * as E from '/games/diceup/engine.js';
import { __seed } from './fb-firestore.js';
import { __seed as seedRt } from './fb-database.js';

const code='NIGHT';
const profiles={me:{name:'Alex',avatarEmoji:'🦊'},maya:{name:'Maya',avatarEmoji:'🐸'},leo:{name:'Leo',avatarEmoji:'🦁'},sam:{name:'Sam',avatarEmoji:'🐙'}};
let room=E.newRoom({code,host:'me',profile:profiles.me,now:Date.now()});
for(const uid of ['maya','leo','sam']) room=E.join(room,uid,profiles[uid]);
room=E.start(room,'me',()=>0,Date.now()-18*60000);
room.order=['me','maya','leo','sam']; room.turn.idx=0; room.turn.phase='roll'; room.turn.dice=null; room.turn.n=4;
room.players.me.cash=1180; room.players.me.pos=11;
room.players.maya.cash=940; room.players.maya.pos=24;
room.players.leo.cash=1560; room.players.leo.pos=7;
room.players.sam.cash=760; room.players.sam.pos=32;
const idx=name=>E.TILES.findIndex(t=>t.name===name);
room.props={
  [idx('Mudflat Lane')]:{owner:'me',houses:1,mortgaged:false},
  [idx('Pebble Row')]:{owner:'me',houses:1,mortgaged:false},
  [idx('Harbour Walk')]:{owner:'maya',houses:0,mortgaged:false},
  [idx('Gull Street')]:{owner:'maya',houses:0,mortgaged:false},
  [idx('North Station')]:{owner:'leo',houses:0,mortgaged:false},
  [idx('Candy Court')]:{owner:'sam',houses:0,mortgaged:false},
  [idx('Kiln Road')]:{owner:'leo',houses:0,mortgaged:false}
};
room.log.push({t:Date.now()-60000,text:'Alex bought Mudflat Lane.'},{t:Date.now()-40000,text:'Maya bought Harbour Walk.'},{t:Date.now()-20000,text:'Leo passed Payday.'});
__seed(`rooms/${code}`,room);
for(const uid of Object.keys(profiles)) seedRt(`presence/${code}/${uid}`,true);
sessionStorage.setItem('diceup.room',code);
