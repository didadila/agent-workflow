import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDelivery} from '../../flow-packs/delivery/index.js';
import {root} from '../../apps/cli/bootstrap.js';
import {createMemoryStore} from '@agent-workflow/storage';
test('team gate policy can reduce human checkpoints without removing stage execution or release authority',async()=>{
 const service=await createDelivery({root,store:createMemoryStore(),humanGates:['H1','H5','H6','H7','incident']});
 const nodes=service.workflow.nodes;
 assert.equal(nodes.filter(n=>n.type==='task').length,10);
 assert.equal(nodes.find(n=>n.id==='02-design').next,'03-develop');
 assert.equal(nodes.find(n=>n.id==='03-develop').next,'04-review');
 assert.equal(nodes.find(n=>n.id==='05-test').next,'H5');
 assert.equal(nodes.some(n=>n.id==='H2'),false);assert.equal(nodes.some(n=>n.id==='H7'),true);
 await assert.rejects(()=>createDelivery({root,store:createMemoryStore(),humanGates:['H1','H5']}),{code:'INVALID_GATE_POLICY'});
});
