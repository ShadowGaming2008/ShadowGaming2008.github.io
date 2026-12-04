import * as E from '/games/diceup/engine.js';
import { __seed } from './fb-firestore.js';
import { __seed as seedRt } from './fb-database.js';

const code='NIGHT';
const profiles={me:{name:'Alex',avatarEmoji:'🦊'},maya:{name:'Maya',avatarEmoji:'🐸'},leo:{name:'Leo',avatarEmoji:'🦁'},sam:{name:'Sam',avatarEmoji:'🐙'}};
let room=E.newRoom({code,host:'me',profile:profiles.me,now:Date.now()});
for(const uid of ['maya','leo','sam']) room=E.join(room,uid,profiles[uid]);
const view=new URLSearchParams(location.search).get('view');
if(view!=='lobby') room=E.start(room,'me',()=>0,Date.now()-18*60000);
if(view!=='lobby'){
room.order=['me','maya','leo','sam']; room.turn.idx=0; room.turn.phase='roll'; room.turn.dice=null; room.turn.n=4;
room.players.me.cash=1180; room.players.me.pos=11;
room.players.maya.cash=940; room.players.maya.pos=24;
room.players.leo.cash=1560; room.players.leo.pos=7;
room.players.sam.cash=760; room.players.sam.pos=32;
const idx=name=>E.TILES.findIndex(t=>t.name===name);
room.props={
  [idx('Porto')]:{owner:'me',houses:3,mortgaged:false},
  [idx('Lisbon')]:{owner:'me',houses:5,mortgaged:false},
  [idx('Guadalajara')]:{owner:'maya',houses:0,mortgaged:false},
  [idx('Monterrey')]:{owner:'maya',houses:0,mortgaged:false},
  [idx('Atlas Airport')]:{owner:'leo',houses:0,mortgaged:false},
  [idx('Valencia')]:{owner:'sam',houses:0,mortgaged:false},
  [idx('Jaipur')]:{owner:'leo',houses:0,mortgaged:false}
};
room.log.push({t:Date.now()-60000,text:'Alex bought Porto.'},{t:Date.now()-40000,text:'Maya bought Guadalajara.'},{t:Date.now()-20000,text:'Leo passed Start.'});
}
__seed(`rooms/${code}`,room);
for(const uid of Object.keys(profiles)) seedRt(`presence/${code}/${uid}`,true);
if(view==='home') sessionStorage.removeItem('diceup.room'); else sessionStorage.setItem('diceup.room',code);
