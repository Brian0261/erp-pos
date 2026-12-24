import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// PREPROD-GATE-1 P6. COHERENCIA de lo que se crearia en AWS con lo que mide y envia el VPS: metricas, umbrales, datos ausentes, permisos y unidades.
// No habla con AWS: que AWS acepte estas plantillas se comprueba en el Bloque 4.

const PROD = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'deploy', 'production');
const read = (...path) => readFileSync(join(PROD, ...path), 'utf8');
const json = name => JSON.parse(read('aws', name));
const alarms = json('alarms.json'); const byMetric = Object.fromEntries(alarms.map(alarm => [alarm.MetricName, alarm]));
const published = [...(/declare -A units=\(([^)]+)\)/.exec(read('scripts', 'publish-metrics.sh'))[1]).matchAll(/\[(\w+)\]=/g)].map(match => match[1]).sort();
const posix = process.platform === 'linux' ? false : 'requires Linux (bash and exec bits)';

describe('PREPROD-GATE-1 P6: CloudWatch configuration', () => {
  it('ten metrics, ten standard-resolution alarms, one to one, without dimensions', () => {
    assert.equal(published.length, 10); assert.deepEqual(alarms.map(alarm => alarm.MetricName).sort(), published); const monitor = read('scripts', 'monitor.sh');
    for (const name of published) assert.match(monitor, new RegExp(`(?:metric|measure) ${name} |"${name}=`), `monitor.sh does not measure ${name}`);
    for (const alarm of alarms) {
      assert.equal(alarm.Namespace, 'InkToy/@ENVIRONMENT@'); assert.equal(alarm.AlarmName, `inktoy-@ENVIRONMENT@-${alarm.MetricName}`); assert.ok(alarm.Period >= 60 && alarm.Period % 60 === 0); assert.ok(alarm.AlarmDescription.length <= 1024);
      assert.ok(!('Dimensions' in alarm) && !('Unit' in alarm) && !('Metrics' in alarm)); assert.deepEqual(alarm.AlarmActions, ['arn:aws:sns:@REGION@:@ACCOUNT_ID@:inktoy-@ENVIRONMENT@-alertas']);
    }
  });

  it('missing data: ONLY the heartbeat treats it as a failure; the others neither say "healthy" nor repeat the same outage ten times', () => {
    for (const alarm of alarms) assert.equal(alarm.TreatMissingData, alarm.MetricName === 'ChecksInCrit' ? 'breaching' : 'missing', alarm.MetricName);
    const { Period, EvaluationPeriods, DatapointsToAlarm, Threshold, ComparisonOperator, OKActions } = byMetric.ChecksInCrit;
    assert.deepEqual([Period, EvaluationPeriods, DatapointsToAlarm, Threshold, ComparisonOperator], [60, 3, 3, 1, 'GreaterThanOrEqualToThreshold']); assert.equal(OKActions.length, 1);
  });

  it('the alarm thresholds are the CRIT thresholds of monitor.sh', () => {
    const monitor = read('scripts', 'monitor.sh'); const critical = name => Number(new RegExp(`measure ${name} \\S+ "[^"]+" \\d+ (\\d+) `).exec(monitor)[1]);
    for (const name of ['MemoryAvailablePercent', 'PgWalMegabytes', 'BackupAgeSeconds', 'FullBackupAgeSeconds', 'TlsCertDaysLeft']) assert.equal(byMetric[name].Threshold, critical(name), name);
    assert.equal(byMetric.DiskUsedPercent.Threshold, Number(/level "\$pct" 70 (\d+) high/.exec(monitor)[1])); assert.equal(byMetric.UnprotectedWalSeconds.Threshold, Number(/"\$gap_s" -gt (\d+)/.exec(monitor)[1]));
  });

  it('certificate threshold: silent at every normal renewal (a third of the lifetime left) and with room to act, for 90, 64 and 45 days', () => {
    const [warn, crit] = /measure TlsCertDaysLeft \S+ "[^"]+" (\d+) (\d+) low/.exec(read('scripts', 'monitor.sh')).slice(1).map(Number); assert.ok(crit >= 7 && crit < warn);
    for (const lifetime of [90, 64, 45]) assert.ok(Math.floor(lifetime / 3) > warn, `${lifetime} days: a normal renewal must not warn`);
  });

  it('least privilege: three separate identities, none can touch the protection of the backups', () => {
    const statements = name => json(name).Statement; const actions = name => statements(name).filter(item => item.Effect === 'Allow').flatMap(item => item.Action).sort(); const prefix = 'arn:aws:s3:::@BUCKET@/inktoy/@ENVIRONMENT@/*';
    assert.deepEqual(actions('iam-monitor-policy.json'), ['cloudwatch:PutMetricData']); assert.deepEqual(statements('iam-monitor-policy.json')[0].Condition, { StringEquals: { 'cloudwatch:namespace': 'InkToy/@ENVIRONMENT@' }, IpAddress: { 'aws:SourceIp': '@VPS_IPV4@/32' } });
    assert.deepEqual(actions('iam-backup-policy.json'), ['s3:DeleteObject', 's3:GetObject', 's3:ListBucket', 's3:PutObject']); assert.deepEqual(actions('iam-recovery-policy.json'), ['s3:GetObject', 's3:GetObjectVersion', 's3:ListBucket', 's3:ListBucketVersions']);
    for (const name of ['iam-backup-policy.json', 'iam-recovery-policy.json']) for (const item of statements(name)) assert.equal(item.Resource, /List/.test(String(item.Action)) ? 'arn:aws:s3:::@BUCKET@' : prefix, name);
    for (const item of statements('iam-backup-policy.json')) assert.equal(item.Condition.IpAddress['aws:SourceIp'], '@VPS_IPV4@/32');
    assert.ok(read('postgres', 'pgbackrest.conf.template').includes('repo1-path=/inktoy/@ENVIRONMENT@\n'), 'the policies follow the path pgBackRest uses');
  });

  it('bucket: TLS only, and protected versions outlive the PITR and are removed afterwards', () => {
    const [tls] = json('bucket-policy.json').Statement; assert.deepEqual([tls.Effect, tls.Condition], ['Deny', { Bool: { 'aws:SecureTransport': 'false' } }]);
    const { Mode, Days } = json('bucket-object-lock.json').Rule.DefaultRetention; assert.equal(Mode, 'GOVERNANCE'); assert.ok(Days >= 21 + 7);
    const rules = json('bucket-lifecycle.json').Rules; assert.ok(rules.some(rule => rule.NoncurrentVersionExpiration?.NoncurrentDays > Days)); assert.ok(rules.every(rule => !rule.Expiration?.Days), 'current objects belong to pgBackRest');
  });

  it('render.sh fills every placeholder and rejects data that would leave the VPS out', { skip: posix }, () => {
    const root = mkdtempSync(join(tmpdir(), 'inktoy-aws-')); try {
      const good = { '--environment': 'preprod', '--region': 'us-east-2', '--account-id': '123456789012', '--bucket': 'inktoy-qa', '--vps-ipv4': '203.0.113.10' }; let n = 0;
      const render = (change = {}) => { const out = join(root, `out-${++n}`); const run = spawnSync('bash', [join(PROD, 'aws', 'render.sh'), ...Object.entries({ ...good, '--out': out, ...change }).flat()], { encoding: 'utf8' }); return { ...run, out }; };
      const ok = render(); assert.equal(ok.status, 0, ok.stderr); const files = readdirSync(ok.out); assert.deepEqual(files, readdirSync(join(PROD, 'aws')).filter(name => name.endsWith('.json')));
      for (const name of files) { const text = readFileSync(join(ok.out, name), 'utf8'); JSON.parse(text); assert.ok(!/@[A-Z0-9_]+@/.test(text), name); }
      for (const change of [{ '--vps-ipv4': '10.77.0.1' }, { '--vps-ipv4': '172.20.0.1' }, { '--vps-ipv4': '999.1.1.1' }, { '--bucket': 'con.puntos' }, { '--account-id': '123' }, { '--environment': 'dev' }, { '--region': 'Ohio' }, { '--out': ok.out }]) assert.equal(render(change).status, 2, JSON.stringify(change));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it('systemd: publishing is a separate, unprivileged unit that runs after every pass and can neither block nor fail the monitor', () => {
    const monitor = read('systemd', 'inktoy-monitor.service'); const metrics = read('systemd', 'inktoy-metrics.service'); const has = (unit, line) => assert.ok(unit.split('\n').includes(line), line);
    has(monitor, 'OnSuccess=inktoy-metrics.service'); has(monitor, 'OnFailure=inktoy-metrics.service'); assert.ok(!/publish-metrics|heartbeat-url-file/.test(monitor)); assert.ok(Number(/^TimeoutStartSec=(\d+)$/m.exec(monitor)[1]) < 60);
    for (const line of ['DynamicUser=yes', 'LoadCredential=cloudwatch:/etc/inktoy/cloudwatch-credentials', 'ConditionPathExists=/etc/inktoy/cloudwatch.env', 'ConditionPathExists=/etc/inktoy/cloudwatch-credentials', 'CapabilityBoundingSet=', 'MemoryMax=64M']) has(metrics, line);
    assert.ok(Number(/^TimeoutStartSec=(\d+)$/m.exec(metrics)[1]) < 30); assert.ok(!/^(?:Requires|BindsTo|After|Before|WantedBy)=/m.test(metrics)); assert.equal(/--metrics-file (\S+)/.exec(monitor)[1], /--metrics-file (\S+)/.exec(metrics)[1]);
    for (const name of ['docker-compose.yml', 'systemd/docker.service.d/10-inktoy.conf']) assert.ok(!/cloudwatch|inktoy-metrics/i.test(read(name)), `${name} must not depend on CloudWatch`);
  });

  it('every program that systemd starts exists and is executable in the repository', { skip: posix }, () => {
    const units = readdirSync(join(PROD, 'systemd'), { recursive: true }).filter(name => /\.(service|conf)$/.test(name)); let checked = 0;
    for (const unit of units) for (const [, path] of read('systemd', unit).matchAll(/^Exec\w+=\/opt\/inktoy\/(\S+)/gm)) { const file = join(PROD, path); assert.ok(existsSync(file), path); assert.ok(statSync(file).mode & 0o111, `${path} (${unit}) is not executable: systemd would fail with 203/EXEC`); checked += 1; }
    assert.ok(checked >= 8, String(checked));
  });
});
