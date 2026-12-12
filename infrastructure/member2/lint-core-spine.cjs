// Reuse the repository's locked Auth development toolchain; never install a
// second compiler/linter baseline or modify another worktree's dependencies.
const {mkdtempSync,writeFileSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {spawnSync}=require('node:child_process');
const root=resolve(__dirname,'../..');
const directory=mkdtempSync(join(tmpdir(),'gigzlk-core-lint-'));
const config=join(directory,'eslint.config.cjs');
writeFileSync(config,`
const {createRequire}=require('node:module');
const ownerRequire=createRequire(${JSON.stringify(join(root,'services/auth/package.json'))});
const tseslint=ownerRequire('typescript-eslint'), globals=ownerRequire('globals');
module.exports=tseslint.config(...tseslint.configs.recommended,{
 files:['services/marketplace/src/**/*.ts','services/contract/src/**/*.ts','services/user/src/**/*.ts'],
 languageOptions:{globals:globals.node},
 rules:{'@typescript-eslint/no-unused-vars':['error',{argsIgnorePattern:'^_',varsIgnorePattern:'^_',ignoreRestSiblings:true}]}
});
`,{flag:'wx'});
const result=spawnSync(process.execPath,[join(root,'services/auth/node_modules/eslint/bin/eslint.js'),'--no-config-lookup','--config',config,
 'services/marketplace/src','services/contract/src','services/user/src'],{cwd:root,stdio:'inherit',windowsHide:true});
process.exitCode=result.status??1;
