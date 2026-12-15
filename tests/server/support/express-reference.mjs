// The Express backend was removed from the working tree after the migration. The fidelity tests
// still compare the ported server code with the Express originals, read from Git at the last
// pre-migration commit (main at 40b71c7, the rollback target). Needs a clone with that history.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export const EXPRESS_COMMIT = '40b71c7b9196030b625cd9ac38356d6bfb112af7';
const root = path.resolve(import.meta.dirname, '../../..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// Content as a checkout writes it (--filters applies the same line-ending conversion), i.e.
// exactly what backend/<file> contained in the working tree before it was removed.
export const readExpress = file => git('cat-file', '--filters', `${EXPRESS_COMMIT}:${file}`);
export const listExpress = dir => git('ls-tree', '--name-only', `${EXPRESS_COMMIT}:${dir}`).split('\n').filter(Boolean);
