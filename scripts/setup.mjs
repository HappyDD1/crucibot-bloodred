import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const engine = join(root, 'work', 'keyteki-master');
const commit = '361c085bcd401c20976ee9bcc4e4e5b8c061d56c';
const checksum = '44e80378bd89d516d1a07f1304af3c5a1aec7e68b8f27728bcef2879de0422c4';
const exists = file => access(file).then(() => true, () => false);
const bindHostChanges = [
    ['server/server.js', "this.server.listen(port, '0.0.0.0',", "this.server.listen(port, process.env.BIND_HOST || '0.0.0.0',"],
    ['server/gamenode/gameserver.js', "server.listen(process.env.PORT || socketioPort, '0.0.0.0');", "server.listen(process.env.PORT || socketioPort, process.env.BIND_HOST || '0.0.0.0');"],
    ['server/gamenode/healthserver.js', 'this.server.listen(this.port, () => {', "this.server.listen(this.port, process.env.BIND_HOST || '0.0.0.0', () => {"]
];

async function configureBindHost() {
    for (const [relative, original, replacement] of bindHostChanges) {
        const file = join(engine, relative);
        const contents = await readFile(file, 'utf8');
        if (contents.includes(replacement)) continue;
        if (!contents.includes(original)) throw new Error(`Cannot configure local bind address in ${relative}.`);
        await writeFile(file, contents.replace(original, replacement));
    }
}

function run(command, args, cwd) {
    const result = spawnSync(command, args, { cwd, stdio: 'inherit', env: { ...process.env, HUSKY: '0' } });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${command} failed with status ${result.status}`);
}

if (!(await exists(engine))) {
    const temporary = await mkdtemp(join(dirname(engine), '.setup-'));
    try {
        const cached = join(root, 'vendor', 'keyteki.zip');
        const archive = await exists(cached) ? cached : join(temporary, 'keyteki.zip');
        if (archive !== cached) {
            const response = await fetch(`https://codeload.github.com/keyteki/keyteki/zip/${commit}`);
            if (!response.ok || !response.body) throw new Error(`Keyteki download returned HTTP ${response.status}`);
            await pipeline(response.body, createWriteStream(archive));
        }
        if (archive === cached) {
            const sha = createHash('sha256');
            for await (const chunk of createReadStream(archive)) sha.update(chunk);
            if (sha.digest('hex') !== checksum) throw new Error('Bundled Keyteki archive checksum mismatch.');
        }
        const handle = await open(archive);
        try {
            const { size } = await handle.stat();
            const comment = Buffer.alloc(commit.length);
            if (size < comment.length) throw new Error('Incomplete Keyteki source archive.');
            await handle.read(comment, 0, comment.length, size - comment.length);
            if (comment.toString() !== commit) throw new Error('Unexpected revision in Keyteki source archive.');
        } finally { await handle.close(); }

        const files = join(temporary, 'files');
        await mkdir(files);
        const engineName = archive === cached ? 'keyteki-master' : `keyteki-${commit}`;
        if (process.platform === 'win32') run('tar.exe', ['-xf', archive, '-C', files], root);
        else run('unzip', ['-q', archive, '-d', files], root);
        const extracted = join(files, engineName);
        await access(join(extracted, 'server', 'game', 'game.js'));
        await rename(extracted, engine);
    } finally {
        await rm(temporary, { recursive: true, force: true });
    }
}

await configureBindHost();
const npmFromScript = process.env.npm_execpath;
if (!npmFromScript) throw new Error(`Run npm run setup from ${basename(root)}.`);
run(process.execPath, [resolve(npmFromScript), 'ci', '--no-audit', '--no-fund'], engine);
console.log('Keyteki and its dependencies are ready.');
