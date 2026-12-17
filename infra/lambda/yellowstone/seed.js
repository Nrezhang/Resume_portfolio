const { mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { recordId, validPlan } = require('./plan');

const [, , filename, table] = process.argv;
if (!filename || !table) throw new Error('Supply the private trip JSON file and DynamoDB table.');
const plan = JSON.parse(readFileSync(filename, 'utf8'));
if (!validPlan(plan)) throw new Error('Invalid trip data.');
const temporary = mkdtempSync(join(tmpdir(), 'yellowstone-seed-'));
const itemPath = join(temporary, 'item.json');
try {
  writeFileSync(itemPath, JSON.stringify({
    id: { S: recordId },
    revision: { N: '0' },
    content: { S: JSON.stringify(plan) },
  }), { mode: 0o600 });
  const result = spawnSync('aws', [
    'dynamodb', 'put-item', '--region', 'us-east-1', '--table-name', table,
    '--item', 'file://' + itemPath, '--condition-expression', 'attribute_not_exists(id)',
  ], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status === 0) console.log('Private trip saved.');
  else if (result.stderr.includes('ConditionalCheckFailedException')) console.log('The trip already exists; existing edits were kept.');
  else throw new Error('DynamoDB did not accept the seed: ' + result.stderr.trim());
} finally {
  unlinkSync(itemPath);
  rmdirSync(temporary);
}
