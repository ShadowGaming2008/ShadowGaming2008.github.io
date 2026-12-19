// Local visual samples only. No sign-in or live game data.
const params = new URLSearchParams(location.search);
const game = ['skyhop','landlord','diceup','discord'].includes(params.get('game')) ? params.get('game') : 'skyhop';
const screen = params.get('screen') || 'home';
const root = document.querySelector('#root');
const names = {skyhop:'Skyhop',landlord:'Landlord',diceup:'Dice Up'};
function css(path) {
    return new Promise(resolve => {
        const link=document.createElement('link'); link.rel='stylesheet'; link.href=path;
        link.onload=link.onerror=resolve; document.head.append(link);
    });
}
document.body.className='game-'+game;
if (game === 'discord') {
    await css('../assets/css/app.css');
    const {discordAvatar}=await import('../assets/js/discord-message.js');
    root.innerHTML='<div class="app" style="height:100dvh;display:flex"><aside class="side"><div class="side-head"><button class="server-menu-btn" id="serverMenuBtn"><h2>ChatLoop Lounge</h2>⌄</button></div><div class="side-body" id="sideBody"><div class="sec-label"><span>Text channels</span></div><div class="ch-row"><span class="ch-ico">#</span><span class="ch-name">general</span></div><div class="ch-row is-active"><span class="ch-ico">#</span><span class="ch-name">discord</span></div><div class="sec-label"><span>Voice channels</span></div><div class="ch-row lounge"><span class="ch-ico">◖</span><span class="ch-name">Voice Lounge</span></div></div></aside><main class="main"><header class="main-head"><div class="main-title"><span class="t-ico">#</span><span>discord</span></div></header><div class="msgs" style="flex:1"><div class="day-sep">Today</div><div class="msg head"><span class="m-av">'+discordAvatar(40,{senderId:'u',senderName:'Shadow'})+'</span><div class="m-top"><span class="m-name">Shadow</span><span class="m-time">10:11 PM</span></div><div class="m-body">Ready to play?</div></div><div class="msg head from-discord"><span class="m-av">'+discordAvatar(40,{senderName:'Alex'})+'</span><div class="m-top"><span class="m-name">Alex</span><span class="m-origin">◌ Discord</span><span class="m-time">10:12 PM</span></div><div class="m-body">I’m in!</div></div></div><div class="composer-wrap"><div class="composer"><textarea placeholder="Message #discord"></textarea></div></div></main></div>';
} else {
    if (game === 'diceup') await css('../games/diceup/diceup.css');
    else {
        await css('../games/shared/room.css');
        await css('../games/'+game+'/'+game+'.css');
        await css('../games/shared/lounges.css');
    }
    const cover='../games/'+game+'/cover.webp';
    if (screen === 'home' && game !== 'diceup') {
        root.innerHTML='<section class="home"><div class="home-card"><div class="home-visual"><img src="'+cover+'"><span class="cover-mark">Game lounge</span></div><div class="home-content"><span class="home-kicker">Game lounge</span><h1>'+names[game]+'</h1><p>'+(game==='skyhop'?'One button, one swallow, a whole town of chimneys.':'One landlord, two peasants, and the first empty hand wins.')+'</p><div class="home-acts"><button class="btn primary">Create a room</button></div><form class="home-join"><input placeholder="Room code"><button class="btn">Join</button></form></div></div></section>';
    } else if (screen === 'lobby' && game !== 'diceup') {
        root.innerHTML='<section class="lobby"><div class="lobby-art"><img src="'+cover+'"><div class="lobby-code"><span>Room code</span><b>ABCD2</b><button class="btn">Copy code</button></div></div><div class="lobby-main"><header><h1>'+names[game]+'</h1><button class="btn">Leave</button></header><section class="lobby-section"><h2>Players</h2><div class="lobby-seats"><div class="seat-row"><span class="av" style="width:36px;height:36px;background:#3e9bd6">S</span><div><b>Shadow</b><small>Host</small></div></div><div class="seat-row open">Open seat</div></div></section><section class="lobby-section"><h2>Game settings</h2><div class="lobby-rules"><label>Rounds <select><option>3</option></select></label><button class="btn">How to play</button></div></section><footer><button class="btn primary big">Start game</button><p>Invite friends to join.</p></footer></div></section>';
    } else if (game === 'skyhop') {
        root.innerHTML='<section class="sky"><canvas id="world"></canvas><div class="hud"><ol class="racers"><li><i style="--c:#f3c765"></i>You<b>8</b></li></ol><div class="score">8</div><div class="tools"><button class="tool">♫</button><button class="tool">×</button></div></div></section>';
        const art=await import('../games/skyhop/art.js'),E=await import('../games/skyhop/engine.js');
        const c=document.querySelector('canvas'),g=c.getContext('2d');
        function draw(t) {
            const b=c.getBoundingClientRect(); if(!b.width||!b.height){requestAnimationFrame(draw);return}
            if(c.width!==Math.round(b.width)||c.height!==Math.round(b.height)){c.width=Math.round(b.width);c.height=Math.round(b.height);art.build(c.height/E.HEIGHT)}
            const scale=c.height/E.HEIGHT,w=c.width/scale;
            g.setTransform(scale,0,0,scale,0,0);art.background(g,0,w,t/1000);
            for(let x=w*.7;x<w+70;x+=260)art.gate(g,x,{mid:280,gap:170,seed:280,taken:false},t/1000);
            art.water(g,0,w);art.bird(g,w*.32,270,{color:'#f3c765',beat:(Math.sin(t/140)+1)/2,size:1.32});
            requestAnimationFrame(draw);
        }
        requestAnimationFrame(draw);
    } else if (game === 'landlord') {
        const {cardArt}=await import('../games/landlord/cards.js');
        const card=c=>'<span class="card" style="--i:0">'+cardArt(c)+'</span>';
        root.innerHTML='<section class="table"><header class="top"><button class="tool">←</button><div class="round">Round 2</div><div class="kitty"><div class="kitty-cards">'+['Kh','7s','Ad'].map(card).join('')+'</div></div><div class="stake">Stake <b>12</b></div><div class="tools"><button class="tool">♫</button></div></header><div class="mat"><div class="seat left"><div class="who"><span class="face"><span class="av" style="width:46px;height:46px;background:#5b7a8c">W</span></span><span class="who-text"><b>Wei</b><small>Landlord</small></span></div></div><div class="put left"><div class="fan top-play">'+['Ks','Kh','Kd'].map(card).join('')+'</div><small class="what">Three</small></div><div class="put right"><span class="said">Pass</span></div><div class="seat right"><div class="who"><span class="face"><span class="av" style="width:46px;height:46px;background:#8a6a4c">L</span></span><span class="who-text"><b>Lan</b><small>Peasant</small></span></div></div></div><div class="mine"><div class="me-seat"><div class="who"><span class="face"><span class="av" style="width:38px;height:38px;background:#4c9ca8">S</span></span><span class="who-text"><b>You</b><small>Peasant</small></span></div></div><div class="acts"><button class="btn">Hint</button><button class="btn primary">Play</button></div></div><div class="hand">'+['BJ','2s','Ah','Ks','Qd','Jh','10c','9s','8d','7h','6c','4s','3d'].map(card).join('')+'</div></section>';
    } else {
        const E=await import('../games/diceup/engine.js');
        if(screen==='home'){root.innerHTML='<div class="home"><div class="home-card"><h1 class="wordmark">Dice<span>Up</span></h1><p>Roll the dice, buy streets, build hotels.</p><div class="home-actions"><div class="home-box"><h2>Host a game</h2><p>Create a room.</p><button class="btn btn-gold">Create a room</button></div><div class="home-box"><h2>Join a game</h2><p>Enter a room code.</p></div></div></div></div>';}
        else {
            const rc=i=>i===0?[1,1]:i<10?[1,2+i]:i===10?[1,12]:i<20?[2+i-10,12]:i===20?[12,12]:i<30?[12,12-(i-20)]:i===30?[12,1]:[12-(i-30),1];
            const tiles=E.TILES.map((t,i)=>{const [r,c]=rc(i),corner=i%10===0,side=corner?'corner':i<10?'s-top':i<20?'s-right':i<30?'s-bottom':'s-left',spanR=corner||i<10||i>20&&i<30,spanC=corner||i>10&&i<20||i>30,g=t.group?E.GROUPS[t.group]:null;return '<button class="tile '+side+'" style="grid-row:'+r+(spanR?' / span 2':'')+';grid-column:'+c+(spanC?' / span 2':'')+';'+(g?'--g:'+g.color:'')+'">'+(g?'<span class="tile-flag"><b>'+g.flag.toUpperCase()+'</b></span>':'<span class="tile-icon">◆</span>')+'<span class="nm">'+t.name+'</span><span class="pr">'+(t.price?'$'+t.price:'')+'</span></button>'}).join('');
            root.innerHTML='<div class="game v2"><div class="board-wrap"><div class="board">'+tiles+'<div class="center"><div class="center-play"><div class="turn-line">Your turn</div><div class="dice"><div class="die"><div class="cube"><div class="face f1"><i style="top:50%;left:50%"></i></div></div></div><div class="die"><div class="cube"><div class="face f1"><i style="top:25%;left:25%"></i><i style="top:75%;left:75%"></i></div></div></div></div><div class="actions"><button class="btn btn-gold">Roll the dice</button></div></div><div class="feed-box"><div class="feed">Table chat</div></div></div></div></div><aside class="rail"><header class="rail-head"><b>Room ABCD</b></header><section class="rail-sec"><h3>Players</h3><div class="pl turn" style="--pc:#e5484d"><span class="token-disc" style="--pc:#e5484d">S</span><span class="nm">Shadow</span><b class="cash">$1500</b></div></section><section class="rail-sec grow"><h3>Your property</h3><p class="empty">No property yet.</p></section></aside></div>';
        }
    }
}
