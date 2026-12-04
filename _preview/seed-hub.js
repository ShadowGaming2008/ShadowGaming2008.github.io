import { __seed, Timestamp } from './fb-firestore.js';
import { __seed as seedRt } from './fb-database.js';

if (!location.hash) history.replaceState(null,'','#/s/friday-night/general');
const now=Date.now(), ts=n=>Timestamp.fromMillis(now-n);
const people={
  me:{username:'Alex',usernameLower:'alex',displayName:'Alex',email:'preview@example.test',photoURL:'',avatarEmoji:'🦊',profileColor:{type:'solid',c1:'#7c6af5'},customStatus:'Here for game night',status:'online',bio:'Usually up for a quick game.',tokens:3,bypassTokens:false,stats:{gamesPlayed:12,gamesWon:5,totalScore:8400,bestScore:2200,totalRounds:38,xp:1200},createdAt:ts(86400000)},
  maya:{username:'Maya',usernameLower:'maya',displayName:'Maya',avatarEmoji:'🐸',profileColor:{type:'solid',c1:'#36a987'},customStatus:'Tea and Dutch',bio:'Collector of excellent snacks.'},
  leo:{username:'Leo',usernameLower:'leo',displayName:'Leo',avatarEmoji:'🦁',profileColor:{type:'solid',c1:'#e38b42'},customStatus:'One more round'},
  sam:{username:'Sam',usernameLower:'sam',displayName:'Sam',avatarEmoji:'🐙',profileColor:{type:'solid',c1:'#5186d8'},customStatus:'Listening to music'},
  nina:{username:'Nina',usernameLower:'nina',displayName:'Nina',avatarEmoji:'🐼',profileColor:{type:'solid',c1:'#ca689e'},customStatus:'Around later'}
};
for(const [uid,p] of Object.entries(people)) __seed(`users/${uid}`,p);
for(const [uid,p] of Object.entries(people).slice(1)) {
  __seed(`users/me/friends/${uid}`,{state:'friends',name:p.username,since:ts(86400000)});
  __seed(`users/${uid}/friends/me`,{state:'friends',name:'Alex',since:ts(86400000)});
}
__seed('users/me/servers/friday-night',{name:'Friday Game Night',icon:'🎲',color:'#805bd5',joinedAt:ts(7200000)});
const members={};
for(const uid of Object.keys(people)) members[uid]={name:people[uid].username,avatarEmoji:people[uid].avatarEmoji,photoURL:'',profileColor:people[uid].profileColor,joinedAt:ts(7200000)};
__seed('servers/friday-night',{name:'Friday Game Night',icon:'🎲',color:'#805bd5',ownerId:'me',members,inviteCode:'FRIDAY'});
const channels=[['general',{name:'general',type:'text',position:0,topic:'The plan for tonight',createdAt:ts(7000000)}],['dutch-table',{name:'dutch-table',type:'text',position:1,topic:'Dutch games and card chat',createdAt:ts(6900000)}],['game-lounge',{name:'Game lounge',type:'lounge',position:2,createdAt:ts(6800000)}]];
for(const [id,c] of channels) __seed(`servers/friday-night/channels/${id}`,c);
const msgs=[
 ['maya','Hey everyone, made it home just in time.'],['leo','Nice. I have snacks and absolutely no strategy.'],['sam','That is still a strategy.'],['me','I can host Dutch after a warm up game.'],['nina','I might be a little late, save me a seat.'],['maya','We should do one quick round while we wait.'],['leo','DiceUp? I have been saving my luck all week.'],['sam','Bold claim from the person who rolled doubles three times yesterday.'],['leo','Those were practice doubles.'],['me','Room is open in the lounge when we are ready.'],['maya','I am in. Someone remind me how the wild card works.'],['sam','Draw two, swap one with someone, then pretend it was planned.'],['nina','Almost there, five minutes.'],['maya','Dutch after this one then?'],['me','Definitely.']
];
msgs.forEach(([uid,text],i)=>__seed(`servers/friday-night/channels/general/messages/msg${String(i+1).padStart(2,'0')}`,{senderId:uid,senderName:people[uid].username,senderAvatarEmoji:people[uid].avatarEmoji,senderPhotoURL:'',senderProfileColor:people[uid].profileColor,text,ts:ts((15-i)*60000),expireAt:ts(-86400000),nonce:`seed${i}`,reactions:{}}));
__seed('servers/friday-night/channels/general/messages/activity-dutch',{senderId:'maya',senderName:'Maya',senderAvatarEmoji:'🐸',senderProfileColor:people.maya.profileColor,text:'started a game of Dutch. Room code: DUTCH',ts:ts(2*60000),expireAt:ts(-86400000),nonce:'seed-activity',kind:'activity',activity:{g:'dutch',c:'DUTCH',host:'maya'}});
for(const [uid,online] of [['maya',true],['leo',true],['sam',true],['nina',false]]) if(online) seedRt(`chatPresence/${uid}`,online?{s:'online',since:now,...(uid==='maya'?{act:{g:'dutch',c:'DUTCH',st:'lobby'}}:{})}:{s:'offline',since:now});
seedRt('chatPresence/me',{s:'online',since:now});
seedRt('.info/connected',true);
seedRt('lastMsg/s/friday-night/general',{t:now-60000,by:'maya'});
seedRt('lounges/friday-night/game-lounge',{me:{name:'Alex',avatarEmoji:'🦊',profileColor:people.me.profileColor,t:now},maya:{name:'Maya',avatarEmoji:'🐸',profileColor:people.maya.profileColor,t:now-20000}});

const dmIds={maya:'maya_me',leo:'leo_me'};
for(const [uid,id] of Object.entries(dmIds)){
  __seed(`users/me/dms/${id}`,{otherUid:uid,otherName:people[uid].username,otherAvatarEmoji:people[uid].avatarEmoji,otherPhotoURL:'',otherProfileColor:people[uid].profileColor,lastActive:ts(3600000),hidden:false});
  __seed(`users/${uid}/dms/${id}`,{otherUid:'me',otherName:'Alex',otherAvatarEmoji:'🦊',otherPhotoURL:'',otherProfileColor:people.me.profileColor,lastActive:ts(3600000),hidden:false});
  __seed(`dms/${id}`,{participants:{me:true,[uid]:true},createdAt:ts(7200000)});
}
__seed('dms/maya_me/messages/m1',{senderId:'maya',senderName:'Maya',senderAvatarEmoji:'🐸',senderProfileColor:people.maya.profileColor,text:'Are we still doing Dutch after the first game?',ts:ts(3600000),expireAt:ts(-86400000),nonce:'dm-m1'});
__seed('dms/maya_me/messages/m2',{senderId:'me',senderName:'Alex',senderAvatarEmoji:'🦊',senderProfileColor:people.me.profileColor,text:'Yep, I will set it up in a bit.',ts:ts(3500000),expireAt:ts(-86400000),nonce:'dm-m2'});
__seed('dms/leo_me/messages/m1',{senderId:'leo',senderName:'Leo',senderAvatarEmoji:'🦁',senderProfileColor:people.leo.profileColor,text:'I found the house rules. Bringing them tonight.',ts:ts(5400000),expireAt:ts(-86400000),nonce:'dm-l1'});
