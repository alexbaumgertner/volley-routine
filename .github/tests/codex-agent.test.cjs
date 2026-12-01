'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const agent = require('../scripts/codex-agent.cjs');

test('only the exact repository owner is authorized', () => {
  assert.equal(agent.isOwner('alexbaumgertner', 'alexbaumgertner'), true);
  assert.equal(agent.isOwner('attacker', 'alexbaumgertner'), false);
  assert.equal(agent.isOwner('alexbaumgertner-bot', 'alexbaumgertner'), false);
});
test('label, comment and manual triggers resolve the intended issue', () => {
  assert.equal(agent.targetFor('issues', { action:'labeled', label:{name:'codex'}, issue:{number:1} }).number, 1);
  assert.equal(agent.targetFor('issue_comment', { action:'created', comment:{body:'@codex fix layout'}, issue:{number:2} }).number, 2);
  assert.equal(agent.targetFor('workflow_dispatch', {inputs:{issue_number:'3'}}).number, 3);
  assert.equal(agent.targetFor('issues', {action:'labeled',label:{name:'bug'}}), null);
  assert.equal(agent.targetFor('issue_comment', {action:'created',comment:{body:'@codexfake'}}), null);
  assert.throws(() => agent.targetFor('workflow_dispatch', {inputs:{issue_number:'1; echo bad'}}));
});
test('patch policy accepts application/tests and rejects privileged or unsafe paths', () => {
  for (const name of ['src/index.html','tests/mobile.spec.mjs','scripts/serve.mjs','package.json','package-lock.json','README.md']) {
    assert.doesNotThrow(() => agent.validatePaths([{path:name,mode:'100644'}]));
  }
  assert.doesNotThrow(() => agent.validatePaths([{path:'tests/old.mjs',mode:null}]));
  for (const name of ['.github/workflows/pages.yml','AGENTS.md','src/AGENTS.md','../outside','src/../../outside','/tmp/x','src/.env','src/link']) {
    const mode = name === 'src/link' ? '120000' : '100644';
    assert.throws(() => agent.validatePaths([{path:name,mode}]), name);
  }
  assert.throws(() => agent.validatePaths([{path:'src/hook',mode:'100755'}]));
});
test('structured output is bounded and checked before patch application', () => {
  assert.equal(agent.parseResult(JSON.stringify({summary:'done',patch:'',tests:[],notes:''})).summary,'done');
  assert.throws(() => agent.parseResult('not json'));
  assert.throws(() => agent.parseResult(JSON.stringify({summary:'x',patch:4,tests:[]})));
  assert.throws(() => agent.parseResult('x'.repeat(650001)));
});
