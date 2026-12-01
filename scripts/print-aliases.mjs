// Prints the alias table and any export without a source file.
//
//   npm run aliases                       # the master checkouts
//   npm run aliases -- --case <id>        # the roots of a case's "after" variant

import {ROOT, libraryAliases, masterRoots} from './aliases.mjs';
import {rootsForVariant} from './cases.mjs';

const caseFlag = process.argv.indexOf('--case');
const roots = caseFlag > 0 ? rootsForVariant(process.argv[caseFlag + 1], 'after').roots : masterRoots();
const {aliases, missing} = libraryAliases(roots);
for (const a of aliases) console.log(String(a.find).padEnd(64), a.replacement.replace(ROOT + '/', ''));
console.log(`\n${aliases.length} aliases, ${missing.length} exports without a source file:`);
for (const m of missing) console.log('  ' + m);
