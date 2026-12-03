const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { EventEmitter } = require('node:events');
const krequire = createRequire(path.join(__dirname, 'keyteki-master/package.json'));
const { io } = krequire('socket.io-client');
const diff = krequire('jsondiffpatch').create({ objectHash: (obj, index) => obj.uuid || obj.name || obj.id || obj._id || '$$index:' + index });
const root = path.join(__dirname, 'crucibot');
const lobbyUrl = process.env.CRUCIBOT_URL || 'http://127.0.0.1:4000';
const logDir = path.join(__dirname, 'logs');
fs.mkdirSync(logDir, { recursive: true });
const log = (event, details = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), event, ...details }));

class LocalClient extends EventEmitter {
    constructor(username, password, bot = false) {
        super();
        this.username = username;
        this.password = password;
        this.bot = bot;
        this.sequence = 0;
        this.pending = new Map();
        this.commandCount = 0;
        this.errors = 0;
    }
    async connect() {
        const response = await fetch(lobbyUrl + '/api/account/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: this.username, password: this.password }) });
        let auth = await response.json();
        if (!auth.success || !auth.token) throw new Error('Login failed: ' + JSON.stringify(auth));
        this.lobby = io(lobbyUrl, { transports: ['websocket'], reconnection: true });
        let lastAuthentication=Date.now();
        this.lobby.on('connect', async () => {
            try {
                if(Date.now()-lastAuthentication>120000){
                    const renewed=await fetch(lobbyUrl+'/api/account/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:this.username,password:this.password}),signal:AbortSignal.timeout(20000)});
                    const next=await renewed.json();
                    if(!next.success||!next.token)throw new Error('Reconnect authentication failed');
                    auth=next;lastAuthentication=Date.now();
                }
                this.lobby.emit('authenticate',auth.token);
            } catch(error){log('authentication-error',{username:this.username,message:error.message});this.emit('connectionFailure',error);}
        });
        this.lobby.on('connect_error', error => log('lobby-error', { username: this.username, message: error.message }));
        this.lobby.on('gamestate', state => { this.room = state; this.emit('room', state); });
        this.lobby.on('games', games => this.emit('games', games));
        this.lobby.on('newgame', games => this.emit('newgame', games));
        this.lobby.on('updategame', games => this.emit('updategame', games));
        this.lobby.on('removegame', games => this.emit('removegame', games));
        this.lobby.on('cleargamestate', () => { this.room=undefined;this.emit('roomCleared'); });
        this.lobby.on('handoff', data => this.handoff(data));
        this.lobby.on('gameerror', message => log('game-error', { username: this.username, message }));
        if (this.bot) {
            const findRoom = games => {
                const list = Array.isArray(games) ? games : Object.values(games || {});
                const owner = process.env.CRUCIBOT_OPPONENT || 'test0';
                const game = list.find(game => !game.started && game.owner === owner && !this.room);
                if (game) this.lobby.emit('joingame', game.id, '');
            };
            this.lobby.on('newgame', findRoom);
            this.lobby.on('games', findRoom);
            this.lobby.on('room', () => {});
            this.on('room', state => {
                const player = Object.values(state.players || {}).find(player => player.name === this.username);
                if (player && !player.deck?.selected && !this.selecting) {
                    const originalId = process.env.CRUCIBOT_DECK || '3';
                    const decks = JSON.parse(fs.readFileSync(path.join(__dirname, 'local-decks.json'), 'utf8'));
                    this.selecting = true;
                    this.lobby.emit('selectdeck', state.id, decks[this.username][originalId]);
                    log('deck-selected', { username: this.username, originalId });
                }
            });
        }
        await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Lobby authentication timed out')), 15000);
            this.lobby.on('connect', () => setTimeout(() => { clearTimeout(timer); resolve(); }, 500));
        });
        log('lobby-connected', { username: this.username, bot: this.bot });
        return this;
    }
    handoff(data) {
        this.game?.disconnect();
        this.state = undefined;
        this.lastSignature = undefined;
        this.selecting = false;
        if (this.bot) this.startEngine();
        const lobbyHost=new URL(lobbyUrl).hostname;
        const advertised=data.address;
        const address=!advertised||['127.0.0.1','localhost','0.0.0.0'].includes(advertised)?lobbyHost:advertised;
        const url = `${data.protocol || 'http'}://${address}:${data.port || 9500}`;
        this.game = io(url, { path: `/${data.name}/socket.io`, auth: { token: data.authToken }, transports: ['websocket'] });
        this.game.on('connect', () => log('game-connected', { username: this.username, gameId: data.gameId }));
        this.game.on('connect_error', error => {
            log('game-connection-error', { username: this.username, message: error.message });
            if(/jwt expired|invalid token|authentication|unauthorized/i.test(error.message)&&!this.refreshingHandoff){
                this.refreshingHandoff=true;
                setTimeout(()=>{this.refreshingHandoff=false;this.lobby.disconnect();this.lobby.connect()},1500);
            }
        });
        this.game.on('gamestate', delta => {
            try {
                this.state = this.state ? diff.patch(this.state, delta) : delta;
                const state = JSON.parse(JSON.stringify(this.state));
                this.emit('state', state);
                if (this.bot) this.think(state);
            } catch (error) { this.errors++; log('state-error', { username: this.username, message: error.message }); }
        });
        this.game.on('cleargamestate', () => { this.room = undefined; this.state = undefined; this.engine?.kill(); this.game.disconnect(); });
    }
    startEngine() {
        this.engine?.kill();
        const java = process.env.CRUCIBOT_JAVA;
        if (!java) throw new Error('CRUCIBOT_JAVA is required');
        this.engine = spawn(java, ['-Xmx768m', '-Dfile.encoding=UTF-8', '-cp', 'bin;src/json/json.jar', 'gameInterface.EngineMain'], { cwd: root, env: { ...process.env, CRUCIBOT_USERNAME: this.username }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
        const errLog = fs.createWriteStream(path.join(logDir, 'engine.log'), { flags: 'a' });
        this.engine.stderr.pipe(errLog);
        this.engine.on('error', error => { this.errors++; log('engine-error', { message: error.message }); });
        this.engine.on('exit', (code, signal) => { errLog.end(); log('engine-exit', { code, signal }); });
        readline.createInterface({ input: this.engine.stdout }).on('line', line => {
            let message;
            try { message = JSON.parse(line); } catch { return; }
            if (message.ready) { log('engine-ready', message); return; }
            const state = this.pending.get(message.id);
            this.pending.delete(message.id);
            if (message.error) { this.errors++; log('decision-error', { message: message.error, phase: state?.players?.[this.username]?.phase }); this.emit('decisionError', message); }
            else if (message.command && this.game?.connected) {
                this.commandCount++;
                log('command', { username: this.username, command: message.command, count: this.commandCount });
                this.game.emit(...message.command);
                this.emit('command', message.command);
            }
        });
    }
    think(state) {
        if (state.winner) return;
        const player = state.players?.[this.username];
        if (!player || (!player.activePlayer && !(player.buttons?.length))) return;
        const signature = JSON.stringify({ buttons: player.buttons, controls: player.controls,
            phase: player.phase, prompt: player.promptTitle, menu: player.menuTitle,
            active: player.activePlayer, house: player.activeHouse, cards: player.cardPiles, stats: player.stats });
        if (signature === this.lastSignature) return;
        this.lastSignature = signature;
        const id = ++this.sequence;
        this.pending.set(id, state);
        fs.writeFileSync(path.join(logDir, 'latest-state.json'), JSON.stringify(state, null, 2));
        this.engine.stdin.write(JSON.stringify({ id, state }) + '\n');
    }
    close() { this.engine?.kill(); this.game?.disconnect(); this.lobby?.disconnect(); }
}

if (require.main === module) {
    const client = new LocalClient(process.env.CRUCIBOT_USERNAME || 'test1', process.env.CRUCIBOT_PASSWORD || 'password', true);
    client.connect().catch(error => { console.error(error); client.close(); process.exitCode = 1; });
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { client.close(); process.exit(); });
}
module.exports = { LocalClient, log };
