import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
for (const test of ['bloodred-check.cjs', 'live-policy-check.cjs', 'selfcheck.cjs']) {
    const result = spawnSync(process.execPath, [join('work', 'training', test)], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, CRUCIBOT_TEST_MODEL: join(root, 'outputs', 'policy-alternative.json') }
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}
