import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const engine = join(root, 'work', 'keyteki-master');
const host = '127.0.0.1';
const args = process.argv.slice(2);
const test = args.includes('--test');
const children = new Set();

function port(name, fallback) {
    const value = Number(process.env[name] || fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65535) throw new Error(`Invalid ${name}`);
    return value;
}

const dbPort = port('CRUCIBOT_DB_PORT', 54320);
const redisPort = port('CRUCIBOT_REDIS_PORT', 16379);
const lobbyPort = port('CRUCIBOT_LOBBY_PORT', 4000);
const gamePort = port('CRUCIBOT_GAME_PORT', 9500);
const url = `http://${host}:${lobbyPort}`;
const config = {
    env: 'development', secret: randomBytes(32).toString('hex'),
    dbHost: host, dbPort, dbUser: 'keyteki', dbDatabase: 'keyteki',
    dbPassword: process.env.CRUCIBOT_DB_PASSWORD || 'crucibot-local',
    redisUrl: `redis://${host}:${redisPort}/`, redisKeyPrefix: `crucibot:${dbPort}`,
    lobby: { port: lobbyPort, publicUrl: url, requireActivation: false, hmacSecret: randomBytes(32).toString('hex') },
    gameNode: { name: 'crucibot-local', host, socketioPort: gamePort }
};
const env = {
    ...process.env, NODE_ENV: 'development', NODE_APP_INSTANCE: '',
    NODE_CONFIG_DIR: join(engine, 'config'), NODE_CONFIG: JSON.stringify(config),
    BIND_HOST: host, DB_HOST: host, DB_PORT: String(dbPort), REDIS_URL: config.redisUrl,
    CRUCIBOT_URL: url, CRUCIBOT_MOVE_DELAY_MS: '60', CRUCIBOT_TRAINING_DECK: 'alternative',
    CRUCIBOT_USERNAME: 'test1', CRUCIBOT_PASSWORD: 'password', CRUCIBOT_OPPONENT: 'test0'
};
delete env.PORT;
delete env.SERVER;
delete env.HOST;

function run(command, commandArgs, cwd = root) {
    const result = spawnSync(command, commandArgs, { cwd, env, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${command} ${commandArgs[0]} exited with status ${result.status}`);
}

function start(relative, cwd = root) {
    const child = spawn(process.execPath, [relative], { cwd, env, stdio: 'inherit' });
    children.add(child);
    const exit = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => {
            children.delete(child);
            resolve({ relative, code, signal });
        });
    });
    return exit;
}

function listening(portNumber) {
    return new Promise(resolve => {
        const socket = connect({ host, port: portNumber });
        const finish = answer => { socket.destroy(); resolve(answer); };
        socket.once('connect', () => finish(true));
        socket.once('error', () => finish(false));
        socket.setTimeout(500, () => finish(false));
    });
}

async function ready() {
    for (let i = 0; i < 180; i++) {
        const endpoints = await Promise.all([listening(lobbyPort), listening(gamePort)]);
        if (endpoints.every(Boolean)) {
            await delay(1000);
            return;
        }
        await delay(250);
    }
    throw new Error('The lobby or game server did not become ready.');
}

async function stop() {
    await Promise.all([...children].map(child => new Promise(resolve => {
        child.once('exit', resolve);
        child.kill();
        setTimeout(resolve, 3000).unref();
    })));
}

for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => void stop().finally(() => process.exit(0)));
}

try {
    await access(join(engine, 'node_modules', 'socket.io-client'));
    for (const file of ['server/server.js', 'server/gamenode/gameserver.js', 'server/gamenode/healthserver.js']) {
        if (!(await readFile(join(engine, file), 'utf8')).includes('process.env.BIND_HOST')) {
            throw new Error('Run npm run setup to configure Keyteki to bind to the loopback interface.');
        }
    }
    const occupied = await Promise.all([listening(lobbyPort), listening(gamePort)]);
    if (occupied.some(Boolean)) throw new Error('The local lobby or game port is already occupied.');
    if (!args.includes('--external-db')) run('docker', ['compose', 'up', '-d', '--wait', 'postgres', 'redis']);
    run(process.execPath, ['server/db/migrate.js', 'up'], engine);
    run(process.execPath, ['scripts/cards.cjs', ...args.filter(arg => arg === '--images')]);
    run(process.execPath, ['work/training/prepare.cjs']);

    const serverExit = Promise.race([start('index.js', engine), start('server/gamenode/index.js', engine)]).then(({ relative, code, signal }) => {
        throw new Error(`${relative} exited with ${signal || code}`);
    });
    await Promise.race([ready(), serverExit]);
    if (test) {
        const outcome = await Promise.race([start('work/training/network-test.cjs'), serverExit]);
        if (outcome.code !== 0) throw new Error('The network mirror match did not finish successfully.');
    } else {
        console.log(`Open ${url}/play and sign in as test0 with password 'password'.`);
        const bot = start('work/training/live-bot.cjs');
        await Promise.race([bot.then(({ code }) => { throw new Error(`Local bot exited with ${code}`); }), serverExit]);
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
} finally {
    await stop();
}
