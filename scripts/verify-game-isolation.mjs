import assert from 'node:assert/strict';
import {cp,mkdir,readFile,writeFile,rm,symlink} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

const root = new URL('../',import.meta.url);
const base = new URL(`.test-output/test-fixtures/game-isolation-${process.pid}/`,root);
const registrations = [
  {folder:'tic-tac-toe',className:'TicTacToeGame'},
  {folder:'connect-four',className:'ConnectFourGame'},
  {folder:'dots-and-boxes',className:'DotsAndBoxesGame'},
  {folder:'chess',className:'ChessGame'},
  {folder:'checkers',className:'CheckersGame'},
  {folder:'battleship',className:'BattleshipGame'},
  {folder:'sudoku',className:'SudokuGame'},
  {folder:'2048',className:'TwentyFortyEightGame'},
  {folder:'filler',className:'FillerGame'},
  {folder:'wordle',className:'WordleGame'},
  {folder:'quoridor',className:'QuoridorGame'},
];
const originalCatalog = await readFile(new URL('modules/games/catalog.ts',root),'utf8');
const run = async (project,args) => {
  const child = spawn(process.execPath,args,{cwd:fileURLToPath(project),windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output = '';
  child.stdout.on('data',chunk=>{output+=chunk;}); child.stderr.on('data',chunk=>{output+=chunk;});
  const [code] = await once(child,'close');
  assert.equal(code,0,`node ${args.join(' ')} failed:\n${output}`);
};

try {
  for (const removed of [...registrations.map(game=>[game]),registrations.slice(0,2),registrations]) {
    const project = new URL(`${removed.map(game=>game.folder).join('-')}/`,base);
    await mkdir(project,{recursive:true});
    // Fresh compilation: no old compiled files, credentials or native account state.
    for (const entry of ['modules','scripts','test','commands.ts','bot.mjs','package.json','tsconfig.json']) {
      await cp(new URL(entry,root),new URL(entry,project),{recursive:true});
    }
    await symlink(fileURLToPath(new URL('node_modules/', root)), fileURLToPath(new URL('node_modules/', project)), 'junction');
    let catalog = originalCatalog;
    for (const game of removed) {
      const target = new URL(`modules/games/${game.folder}/`,project);
      assert.ok(target.href.startsWith(project.href));
      await rm(target,{recursive:true});
      catalog = catalog.replace(new RegExp(`^import \\{${game.className}\\}.*\\r?\\n`,'m'),'');
    }
    const remaining = registrations.filter(game=>!removed.includes(game));
    catalog = catalog.replace(/= \[[^\]]*\];/,`= [${remaining.map(game=>game.className).join(', ')}];`);
    await writeFile(new URL('modules/games/catalog.ts',project),catalog);
    await run(project,['scripts/build.mjs']);
    await run(project,['--test','test/games.test.mjs','test/morsbot.test.mjs',
      ...remaining.map(game=>`modules/games/${game.folder}/game.test.mjs`)]);
    console.log(`PASS removed ${removed.map(game=>game.folder).join(' and ')} source, assets, tests and registrations: fresh build, production command picker/callback registration and remaining gameplay tests.`);
  }
} finally {
  assert.ok(base.href.startsWith(new URL('.test-output/test-fixtures/',root).href));
  await rm(base,{recursive:true,force:true});
}
