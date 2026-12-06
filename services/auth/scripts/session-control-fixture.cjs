// Fixture setup only. Never imported by application code.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

async function sessionControlFixture(database) {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.ok(['/gigzlk_auth_ci', '/gigzlk_auth_operations_test', '/gigzlk_auth_refresh_review'].includes(url.pathname));
  const existing = await database.client.authAdmissionControl.findUnique({ where: { id: 'admission' } });
  if (existing) {
    // Never enable or replace someone else's control state.
    assert.equal(existing.enabled, true);
    return async () => {};
  }
  const epoch = randomUUID(), hour = BigInt(Math.floor(Date.now() / 3_600_000));
  await database.client.authAdmissionControl.create({ data: {
    id: 'admission', epoch, enabled: true, activeHour: hour, closedThroughHour: hour - 1n,
  } });
  return () => database.client.authAdmissionControl.deleteMany({ where: { id: 'admission', epoch } });
}

module.exports = { sessionControlFixture };
