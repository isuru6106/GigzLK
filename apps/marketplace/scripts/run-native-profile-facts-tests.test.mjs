import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupOwnedContainer, runNativeProfileFactsTests } from './run-native-profile-facts-tests.mjs';

const label = 'io.gigzlk.profile-facts-run', id = 'a'.repeat(64);
const ownership = Object.freeze({ name: 'gigzlk-profile-facts-test', runId: 'test-owner' });
const snapshot = (owner = ownership) => ({ id, name: '/' + owner.name, labels: { [label]: owner.runId } });

for (const failure of ['timeout', 'startup failure']) {
  test(`${failure} after container creation still inspects and removes this run's container`, async () => {
    const calls = [], messages = [];
    let created;
    const exec = async (file, args) => {
      assert.equal(file, 'docker'); calls.push(args);
      if (args[0] === 'run') {
        const name = args[args.indexOf('--name') + 1], tagged = args[args.indexOf('--label') + 1];
        assert.match(name, /^gigzlk-profile-facts-[0-9a-f-]{36}$/);
        assert.ok(tagged.startsWith(label + '='));
        const runId = tagged.slice(label.length + 1);
        assert.match(runId, /^[0-9a-f-]{36}$/);
        created = { name, runId };
        // Docker created the resource, but its client never acknowledged success.
        throw Object.assign(Error('PRIVATE_DOCKER_DETAILS'), failure === 'timeout' ? { killed: true, signal: 'SIGTERM' } : { code: 1 });
      }
      if (args[0] === 'inspect') {
        assert.equal(args.at(-1), created.name);
        return { stdout: JSON.stringify(snapshot(created)) };
      }
      assert.deepEqual(args, ['rm', '-f', id]);
      return { stdout: id };
    };
    assert.equal(await runNativeProfileFactsTests(exec, value => messages.push(value)), false);
    assert.deepEqual(calls.map(args => args[0]), ['run', 'inspect', 'rm']);
    assert.deepEqual(messages, ['Native profile-facts verification failed at cluster startup']);
  });
}

test('unlabeled, mismatched-owner/name and malformed inspections never authorize removal', async () => {
  for (const value of [
    { ...snapshot(), labels: {} }, { ...snapshot(), labels: null },
    { ...snapshot(), labels: { [label]: 'another-run' } },
    { ...snapshot(), name: '/another-container' }, { ...snapshot(), id: 'not-an-immutable-id' },
  ]) {
    const calls = [];
    assert.equal(await cleanupOwnedContainer(async (_file, args) => {
      calls.push(args); return { stdout: JSON.stringify(value) };
    }, ownership), 'refused');
    assert.equal(calls.length, 1); assert.equal(calls[0][0], 'inspect');
  }
});

test('a missing container is benign and never triggers rm', async () => {
  for (const prefix of ['No such object: ', 'Error response from daemon: No such container: ']) {
    const calls = [];
    assert.equal(await cleanupOwnedContainer(async (_file, args) => {
      calls.push(args); throw Object.assign(Error('missing'), { code: 1, stderr: prefix + ownership.name + '\n' });
    }, ownership), 'missing');
    assert.equal(calls.length, 1);
  }
});

test('inspection failure or malformed output fails closed without removing anything', async () => {
  for (const failure of ['daemon unavailable', 'malformed JSON']) {
    const calls = [];
    assert.equal(await cleanupOwnedContainer(async (_file, args) => {
      calls.push(args);
      if (failure === 'daemon unavailable') throw Object.assign(Error('PRIVATE_DAEMON_DETAILS'), { code: 1, stderr: 'permission denied' });
      return { stdout: '{malformed' };
    }, ownership), 'inspect-failed');
    assert.equal(calls.length, 1);
  }
});

test('rm failure is contained and reported without raw Docker errors or alternate deletion', async () => {
  const calls = [];
  assert.equal(await cleanupOwnedContainer(async (_file, args) => {
    calls.push(args);
    if (args[0] === 'inspect') return { stdout: JSON.stringify(snapshot()) };
    throw Error('PRIVATE_REMOVAL_DETAILS');
  }, ownership), 'remove-failed');
  assert.deepEqual(calls[1], ['rm', '-f', id]); assert.equal(calls.length, 2);
});

test('startup error plus ownership mismatch reports cleanup refusal without deletion', async () => {
  const calls = [], messages = [];
  const result = await runNativeProfileFactsTests(async (_file, args) => {
    calls.push(args);
    if (args[0] === 'run') throw Error('startup failure');
    return { stdout: JSON.stringify({ id, name: '/' + args.at(-1), labels: { [label]: 'not-this-run' } }) };
  }, message => messages.push(message));
  assert.equal(result, false); assert.deepEqual(calls.map(args => args[0]), ['run', 'inspect']);
  assert.deepEqual(messages, ['Native profile-facts verification failed at cluster startup', 'Native profile-facts cleanup refused']);
});

test('startup failure before creation handles missing/failed inspection without unhandled errors', async () => {
  for (const missing of [true, false]) {
    const calls = [], messages = [];
    assert.equal(await runNativeProfileFactsTests(async (_file, args) => {
      calls.push(args);
      if (args[0] === 'run') throw Error('startup failure');
      throw Object.assign(Error('inspection unavailable'), { code: 1,
        stderr: missing ? 'No such object: ' + args.at(-1) : 'PRIVATE_DAEMON_DETAILS' });
    }, value => messages.push(value)), false);
    assert.deepEqual(calls.map(args => args[0]), ['run', 'inspect']);
    assert.equal(messages.length, missing ? 1 : 2);
    assert.equal(messages.join(' ').includes('PRIVATE'), false);
  }
});
