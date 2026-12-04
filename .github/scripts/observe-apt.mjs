import { execFile } from 'node:child_process';
import { constants, closeSync, fstatSync, openSync, readFileSync, readSync, writeSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';
import { pathToFileURL } from 'node:url';

export const OBSERVATION_MS = 90_000;
const MAX_EVENTS = 320;
const MAX_LINE = 1024;
const hosts = new Set(['azure.archive.ubuntu.com', 'security.ubuntu.com', 'archive.ubuntu.com']);
const size = { B: 1, kB: 1000, MB: 1_000_000, GB: 1_000_000_000 };
const packageLine = /^([a-z0-9][a-z0-9+.-]{0,95}) (all|amd64|arm64) ([0-9][A-Za-z0-9.+:~-]{0,71})(?: \[([0-9.]+) (B|kB|MB|GB)\])?$/;
const aptLine = /^(Hit|Get|Ign|Err):([0-9]{1,4}) https?:\/\/([a-z0-9.-]{1,64})\/ubuntu (resolute(?:-updates|-security|-backports)?(?:\/(?:main|universe|restricted|multiverse))?)(?: (?:amd64v3|amd64|arm64|all))? (.+)$/;
const browserStart = /^Downloading (Chrome for Testing|Chrome Headless Shell|FFmpeg)(?: (\d[\d.]{0,31}))?(?: \(playwright [a-z-]+ v\d{1,5}\))? from https:\/\/cdn\.playwright\.dev\/[a-zA-Z0-9./_-]{1,300}$/;
const browserEnd = /^(Chrome for Testing|Chrome Headless Shell|FFmpeg)(?: (\d[\d.]{0,31}))?(?: \(playwright [a-z-]+ v\d{1,5}\))? downloaded to \/[a-zA-Z0-9/_.-]{1,300}$/;

// Recognize upstream diagnostic shapes without emitting any of their arguments.
const diagnosticPatterns = [
  ['repository_signature', /^(?:The repository(?: '[^']*')? is (?:not|no longer) signed\.|Signature error\b|The following signatures were invalid\b|Clearsigned file isn't valid\b)/i],
  ['signature_verification', /^(?:GPG error:|OpenPGP signature verification failed:|An error occurred during the signature verification\b|The following signatures couldn't be verified\b|NO_PUBKEY [0-9A-F]{8,64}\b)/i],
  ['integrity', /^(?:Hash Sum mismatch\b|Size mismatch\b|File has unexpected size\b|Insufficient information available to perform this download securely\b)/i],
  ['disk_space', /^(?:You don't have enough free space\b|No space left on device\b|ENOSPC\b|(?:Write error|dpkg(?:-deb)?: error)\b.*(?:\(|:\s)(?:28:\s*)?No space left on device(?:[).\s]|$))/i],
  ['dns', /^(?:Temporary failure resolving\b|Could not resolve\b|getaddrinfo (?:ENOTFOUND|EAI_AGAIN)\b)/i],
  ['connection_refused', /^(?:Connection refused\b|(?:Could not|Unable to|Failed to) connect\b.*\b(?:Connection refused|ECONNREFUSED)\b|connect ECONNREFUSED\b)/i],
  ['timeout', /^(?:Connection timed out\b|(?:Could not|Unable to|Failed to) connect\b.*\b(?:timed out|ETIMEDOUT)\b|connect ETIMEDOUT\b|Request to .* timed out after\b)/i],
  ['package_acquisition', /^(?:Failed to fetch\b|Unable to fetch some archives\b|Some index files failed to download\b)/i],
  ['dependencies', /^(?:Unable to correct problems\b|Unable to locate package\b|Unmet dependencies\b|Error, pkgProblemResolver::Resolve generated breaks\b)/i],
  ['dpkg', /^(?:dpkg(?:-deb)?: error\b|Sub-process \/usr\/bin\/dpkg returned an error code\b|Errors were encountered while processing:)/i],
  ['browser_download', /^(?:Failed to download (?:Chrome for Testing|Chrome Headless Shell|Chromium|FFmpeg)\b|Download fail(?:ed|ure)\b)/i],
];

function classifyDiagnostic(line, phase, followingErr) {
  const apt = /^([EW]):\s+/.exec(line);
  const playwright = phase === 'browser' && /^(?:Error:\s+|Failed to install browsers\s*$|Failed to download )/.test(line);
  const dpkg = /^dpkg(?:-deb)?: (?:error|warning)\b/.test(line);
  const message = apt ? line.slice(apt[0].length) : line.replace(/^Error:\s+/, '');
  // APT can include the underlying transport or integrity reason after the URI.
  const detail = /^Failed to fetch \S+ {2,}(.+)$/.exec(message)?.[1];
  const category = diagnosticPatterns.find(([, pattern]) => pattern.test(detail ?? message))?.[0]
    ?? (detail ? 'package_acquisition' : null);
  if (!category && !apt && !playwright && !dpkg) return null;
  const warning = apt?.[1] === 'W' || /^dpkg(?:-deb)?: warning\b/.test(line);
  const attempt = (!apt && followingErr) || (phase === 'browser' && /^Error: Download fail/.test(line));
  const severity = warning ? 'warning' : attempt ? 'attempt' : 'error';
  return { category: category ?? 'unclassified', severity };
}

function bytes(quantity, unit) {
  const value = Math.round(Number(quantity) * size[unit]);
  return Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000_000 ? value : null;
}

export function createObserver({ emit = () => {}, emitDiagnostic = () => {}, captureSlow = () => {}, changePhase = () => {} } = {}) {
  let phase = 'step';
  let acquisitionStart = null;
  let lastProgress = null;
  let lastError = null;
  let archiveHost = null;
  let indexHost = null;
  let peer = null;
  let parserFailed = false;
  let signaled = false;
  let silent = false;
  let dropped = 0;
  const events = [];
  // The closed category/severity vocabulary bounds this independently of text events.
  const diagnostics = new Map();

  function recordDiagnostic(atMs, classification) {
    const key = classification.category + '/' + classification.severity;
    const known = diagnostics.get(key);
    if (known) {
      if (known.count < 0xffffffff) known.count++;
      return true;
    }
    const entry = { atMs, phase, ...classification, count: 1 };
    diagnostics.set(key, entry);
    try { emitDiagnostic(entry); } catch { parserFailed = true; }
    return true;
  }

  function record(atMs, event) {
    if (events.length === MAX_EVENTS) {
      dropped++;
      return true;
    }
    events.push({ atMs, ...event });
    try { emit(events.at(-1)); } catch { parserFailed = true; }
    return true;
  }

  function setPhase(next, atMs) {
    if (phase !== next) {
      phase = next;
      try { changePhase(next); } catch { parserFailed = true; }
      record(atMs, { type: 'phase', phase });
    }
    return true;
  }

  function tick(atMs) {
    if (phase !== 'archives' || acquisitionStart === null) return;
    if (!signaled && atMs - acquisitionStart >= OBSERVATION_MS) {
      signaled = true;
      record(atMs, { type: 'observation_threshold', elapsedMs: atMs - acquisitionStart });
      try { captureSlow({ host: archiveHost ?? indexHost, peer }); } catch { parserFailed = true; }
    }
    if (!silent && atMs - lastProgress >= 30_000) {
      silent = true;
      record(atMs, { type: 'no_apt_marker', elapsedMs: atMs - lastProgress });
    }
  }

  function touch(atMs) {
    lastProgress = atMs;
    silent = false;
  }

  function ingest(raw, atMs) {
    tick(atMs);
    if (raw.length > MAX_LINE) return;
    const line = raw.trim();
    const followingErr = lastError && atMs - lastError.atMs <= 2500;
    const http = /^([45]\d\d) [A-Za-z .-]{1,48}(?: \[IP: ([0-9A-Fa-f:.]+) (?:80|443)\])?$/.exec(line);
    if (followingErr && http) {
      if (http[2] && isPublicPeer(http[2])) peer = { host: lastError.host, address: http[2] };
      record(atMs, { type: 'http_from_error', status: Number(http[1]), host: lastError.host, item: lastError.item });
      lastError = null;
      return true;
    }
    lastError = null;
    const diagnostic = classifyDiagnostic(line, phase, followingErr);
    if (diagnostic) return recordDiagnostic(atMs, diagnostic);
    if (line === 'Installing dependencies...') return setPhase('indices', atMs);
    const needed = /^Need to get ([0-9.]+) (B|kB|MB|GB) of archives\.$/.exec(line);
    if (needed && (phase === 'indices' || phase === 'archives')) {
      const amount = bytes(needed[1], needed[2]);
      setPhase('archives', atMs);
      if (amount > 0) {
        acquisitionStart ??= atMs;
        touch(atMs);
      }
      return record(atMs, { type: 'planned_archives', bytes: amount });
    }
    const fetched = /^Fetched ([0-9.]+) (B|kB|MB|GB) in (?:(\d{1,3})min )?(\d{1,3})s \(([0-9.]+) (B|kB|MB|GB)\/s\)$/.exec(line);
    if (fetched && (phase === 'indices' || phase === 'archives')) {
      record(atMs, {
        type: 'apt_summary', phase, bytes: bytes(fetched[1], fetched[2]),
        aptSeconds: (Number(fetched[3]) || 0) * 60 + Number(fetched[4]),
        aptBytesPerSec: bytes(fetched[5], fetched[6]),
      });
      if (phase === 'archives') {
        acquisitionStart = null;
        setPhase('dpkg', atMs);
      }
      return true;
    }
    const item = aptLine.exec(line);
    if (item && hosts.has(item[3]) && ['indices', 'archives'].includes(phase)) {
      const [, verb, index, host, suite, detail] = item;
      const pkg = packageLine.exec(detail);
      const indexName = /^(InRelease|Release|Packages|Translation-[a-z]{2})(?: \[[0-9.]+ (?:B|kB|MB|GB)\])?$/.test(detail);
      // Errors for archive transport must still match the public endpoint and validated Debian parcel shape.
      if (!pkg && !indexName && !/^(InRelease|Release)$/.test(detail)) return;
      if (phase === 'indices') indexHost = host;
      if (pkg && phase === 'archives') {
        archiveHost = host;
        acquisitionStart ??= atMs;
        touch(atMs);
      }
      const ids = { Get: 'get_marker', Hit: 'hit_marker', Ign: 'ignore_marker', Err: 'error_marker' };
      const itemId = Number(index);
      record(atMs, {
        type: ids[verb], phase, host, suite, item: itemId,
        ...(pkg ? { package: pkg[1], arch: pkg[2], version: pkg[3], declaredBytes: pkg[4] ? bytes(pkg[4], pkg[5]) : null } : {}),
      });
      if (verb === 'Err') lastError = { atMs, host, item: itemId };
      return true;
    }
    const pack = /^Setting up ([a-z0-9+.-]{1,95}(?::(?:amd64|arm64))?) \(([0-9][A-Za-z0-9.+:~%-]{0,71})\) \.\.\.$/.exec(line);
    if (pack && ['archives', 'dpkg'].includes(phase)) {
      acquisitionStart = null;
      setPhase('dpkg', atMs);
      return record(atMs, { type: 'configured_marker', package: pack[1], version: pack[2] });
    }
    const start = browserStart.exec(line);
    if (start) {
      acquisitionStart = null;
      setPhase('browser', atMs);
      return record(atMs, { type: 'browser_start', component: start[1], version: start[2] ?? null });
    }
    const end = browserEnd.exec(line);
    if (end && phase === 'browser') return record(atMs, { type: 'browser_end', component: end[1], version: end[2] ?? null });
    return false;
  }

  return {
    ingest, tick,
    result() { return { events, diagnostics: [...diagnostics.values()], dropped, observer: parserFailed ? 'degraded' : 'ok' }; },
  };
}

// Only peer addresses previously matched to the observed public host are eligible.
// A TCP observation is scoped to the peer, not to one HTTP response or one package.
export function parseSocketSnapshot(raw, approvedPeers) {
  if (raw.length > 8192) return [];
  return raw.split(/\r?\n/).flatMap(line => {
    const match = /^\s*(?:ESTAB\s+)?\d+\s+\d+\s+\S+\s+(\[[0-9A-Fa-f:]+\]|[0-9.]+):(80|443)(?:\s|$)(.*)$/.exec(line);
    if (!match) return [];
    const peer = match[1].replace(/^\[|\]$/g, '');
    if (!isPublicPeer(peer) || !approvedPeers.has(peer)) return [];
    const info = match[3];
    const received = /\bbytes_received:(\d{1,14})(?:\s|$)/.exec(info);
    const rtt = /\brtt:([0-9.]{1,12})\/[0-9.]+/.exec(info);
    const retrans = /\bretrans:\d+\/(\d{1,8})(?:\s|$)/.exec(info);
    const elapsed = /\blastrecv:(\d{1,10})(?:\s|$)/.exec(info);
    const cookie = /\bsk:([0-9a-f]{1,16})(?:\s|$)/i.exec(info);
    return [{ peer, cookie: cookie ? cookie[1] : null, port: Number(match[2]), bytesReceived: received ? Number(received[1]) : null,
      rttMs: rtt && Number.isFinite(Number(rtt[1])) ? Number(rtt[1]) : null,
      txRetransTotal: retrans ? Number(retrans[1]) : null, lastRecvMs: elapsed ? Number(elapsed[1]) : null }];
  }).slice(0, 8);
}


const excluded = new BlockList();
for (const [ip, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) excluded.addSubnet(ip, prefix);
for (const [ip, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  excluded.addSubnet(ip, prefix, 'ipv6');
}

function isPublicPeer(ip) {
  const version = isIP(ip);
  if (version === 4) return !excluded.check(ip);
  // Restrict IPv6 to globally routed unicast; this also excludes IPv4-mapped addresses.
  return version === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !excluded.check(ip, 'ipv6');
}

export const SOCKET_OFFSETS = [0, 5, 10, 15, 20, 30, 45, 60, 90, 150, 240, 480].map(seconds => seconds * 1000);

function readCommand(file, args, timeout, signal) {
  return new Promise(resolve => {
    execFile(file, args, { timeout, killSignal: 'SIGKILL', signal, maxBuffer: 8192, encoding: 'utf8' },
      (error, stdout) => resolve(error ? null : stdout));
  });
}

export function beginSampling({ host, peer, report, run = readCommand, now = () => performance.now(), later = setTimeout }) {
  const control = new AbortController();
  const started = now();
  const cookies = new Map();
  let timer;
  let nextTag = 0;
  const cancel = () => {
    clearTimeout(timer);
    control.abort();
  };

  function socketRecord({ cookie, ...row }) {
    if (!cookie) return { ...row, socketTag: null, receivedDelta: null };
    const key = [row.peer, row.port, cookie].join('/');
    const previous = cookies.get(key);
    const tag = previous?.tag ?? ++nextTag;
    const receivedDelta = previous?.received != null && row.bytesReceived != null && row.bytesReceived >= previous.received
      ? row.bytesReceived - previous.received : null;
    cookies.set(key, { tag, received: row.bytesReceived });
    return { ...row, socketTag: tag, receivedDelta };
  }

  async function sample(peers, index) {
    const raw = await run('/usr/bin/ss', ['-HtnOie', 'state', 'established', '( dport = :80 or dport = :443 )'], 750, control.signal);
    if (control.signal.aborted) return;
    const rows = raw === null ? [] : parseSocketSnapshot(raw, peers).map(socketRecord);
    report({ type: 'tcp_sample', host, correlation: rows.length ? 'candidate' : 'unavailable',
      sockets: rows, reason: raw === null ? 'socket_query_failed' : rows.length ? null : 'no_matching_peer' });
    if (++index < SOCKET_OFFSETS.length) {
      timer = later(() => sample(peers, index).catch(cancel), Math.max(0, started + SOCKET_OFFSETS[index] - now()));
    }
  }

  async function start() {
    if (!hosts.has(host)) {
      report({ type: 'tcp_sample', correlation: 'unavailable', reason: 'no_approved_host', sockets: [] });
      return;
    }
    const peers = new Set();
    if (peer?.host === host && isPublicPeer(peer.address)) {
      peers.add(peer.address);
    } else {
      const resolved = await run('/usr/bin/getent', ['ahosts', host], 2000, control.signal);
      if (control.signal.aborted) return;
      for (const line of (resolved ?? '').split('\n')) {
        const address = line.trim().split(/\s+/, 1)[0];
        if (isPublicPeer(address) && peers.size < 16) peers.add(address);
      }
    }
    if (peers.size) {
      await sample(peers, 0);
    } else {
      report({ type: 'tcp_sample', host, correlation: 'unavailable', reason: 'no_public_peer', sockets: [] });
    }
  }
  start().catch(cancel);
  return cancel;
}

const MAX_FILE = 256 * 1024;
const FINAL_RESERVE = 512;
const DIAGNOSTIC_RESERVE = 8192;
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;

function appendLine(fd, event, limit) {
  const line = Buffer.from(JSON.stringify(event) + '\n', 'utf8');
  if (fstatSync(fd).size + line.length > limit) return false;
  if (writeSync(fd, line) !== line.length) throw new Error('short_write');
  return true;
}

function value(pattern, text) {
  return typeof text === 'string' && pattern.test(text) ? text : null;
}

function metadata() {
  let osId = null;
  let osVersion = null;
  try {
    const release = readFileSync('/etc/os-release', 'utf8');
    osId = /^ID="?([a-z0-9-]{1,24})"?$/m.exec(release)?.[1] ?? null;
    osVersion = /^VERSION_ID="?([0-9.]{1,12})"?$/m.exec(release)?.[1] ?? null;
  } catch { /* Optional host metadata. */ }
  return {
    runId: value(/^\d{1,20}$/, process.env.GITHUB_RUN_ID),
    attempt: value(/^\d{1,6}$/, process.env.GITHUB_RUN_ATTEMPT),
    job: process.env.GITHUB_JOB === 'frontend' ? 'frontend' : null,
    image: value(/^ubuntu[-a-z0-9.]{1,36}$/, process.env.ImageOS),
    imageRevision: value(/^\d{8}\.\d{1,4}(?:\.\d{1,4})?$/, process.env.ImageVersion),
    osId, osVersion, arch: value(/^(x64|arm64)$/, process.arch), playwrightVersion: '1.61.1',
  };
}

async function capture(path) {
  const fd = openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600);
  const start = performance.now();
  const now = () => Math.round(performance.now() - start);
  const aptVersionQuery = new AbortController();
  let cancelSampling = () => {};
  let writeFailed = false;
  let dropped = 0;
  let unmatched = 0;
  let ignoredLong = 0;

  function write(event, closing = false) {
    if (writeFailed) return;
    try {
      const limit = MAX_FILE - FINAL_RESERVE - (closing ? 0 : DIAGNOSTIC_RESERVE);
      if (!appendLine(fd, event, limit)) dropped++;
    } catch {
      writeFailed = true;
    }
  }

  const observer = createObserver({
    emit(event) {
      write(event);
      if (event.type === 'apt_summary') {
        console.log('APT observation:', event.phase, event.bytes, 'bytes,', event.aptSeconds, 's');
      }
    },
    emitDiagnostic({ severity, category, phase }) {
      console.log('APT observation diagnostic:', severity, category, 'phase=' + phase);
    },
    captureSlow({ host, peer }) {
      cancelSampling = beginSampling({ host, peer, report: event => write({ atMs: now(), ...event }) });
    },
    changePhase(phase) {
      if (phase !== 'archives') cancelSampling();
    },
  });
  write({ schema: 1, type: 'start', startUtc: new Date().toISOString(), ...metadata() });
  const aptVersion = readCommand('/usr/bin/apt-get', ['--version'], 500, aptVersionQuery.signal).then(output => {
    const version = /^apt ([0-9][0-9a-z.+:~-]{0,40})\s/m.exec(output ?? '')?.[1] ?? null;
    if (!aptVersionQuery.signal.aborted) write({ type: 'apt_version', atMs: now(), version });
  });

  let buffered = '';
  let overflow = false;
  function emitLine() {
    if (overflow) ignoredLong++;
    else if (!observer.ingest(buffered, now())) unmatched++;
    overflow = false;
    buffered = '';
  }
  function add(piece) {
    if (overflow) return;
    if (piece.length > MAX_LINE - buffered.length) overflow = true;
    else buffered += piece;
  }

  const timer = setInterval(() => observer.tick(now()), 1000);
  timer.unref();
  let complete = false;
  try {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      let startOfLine = 0;
      for (let end = chunk.indexOf('\n'); end !== -1; end = chunk.indexOf('\n', startOfLine)) {
        add(chunk.slice(startOfLine, end));
        emitLine();
        startOfLine = end + 1;
      }
      add(chunk.slice(startOfLine));
    }
    if (buffered || overflow) emitLine();
    complete = true;
  } finally {
    clearInterval(timer);
    cancelSampling();
    aptVersionQuery.abort();
    await aptVersion;
    const observed = observer.result();
    if (observed.diagnostics.length) {
      write({ atMs: now(), type: 'diagnostics', entries: observed.diagnostics }, true);
    }
    write({ atMs: now(), type: 'capture_end', observer: observed.observer, complete,
      dropped: dropped + observed.dropped, unmatched, ignoredLong }, true);
    closeSync(fd);
  }
  if (writeFailed || observer.result().observer !== 'ok') process.exitCode = 1;
}

function finish(path, installer, pipeline) {
  const status = /^\d{1,3}$/;
  if (!status.test(installer) || !status.test(pipeline) || +installer > 255 || +pipeline > 255) {
    throw new Error('invalid_status');
  }
  const fd = openSync(path, constants.O_RDWR | constants.O_APPEND | NOFOLLOW);
  try {
    const stats = fstatSync(fd);
    const last = Buffer.alloc(1);
    if (!stats.isFile() || !stats.size || readSync(fd, last, 0, 1, stats.size - 1) !== 1 || last[0] !== 10) {
      throw new Error('incomplete_capture');
    }
    const tail = Buffer.alloc(Math.min(stats.size, 1024));
    readSync(fd, tail, 0, tail.length, stats.size - tail.length);
    const lastLine = tail.subarray(tail.lastIndexOf(10, tail.length - 2) + 1, -1).toString('utf8');
    let complete = false;
    try {
      const end = JSON.parse(lastLine);
      complete = end.type === 'capture_end' && end.complete === true && end.observer === 'ok';
    } catch { /* A partial capture can still be archived as degraded. */ }
    const observer = +pipeline || !complete ? 'degraded' : 'ok';
    const added = appendLine(fd, { type: 'finish', utc: new Date().toISOString(), installerExit: +installer,
      observer }, MAX_FILE);
    if (!added) throw new Error('capture_limit');
    if (observer === 'degraded') console.error('APT observation incomplete');
  } finally {
    closeSync(fd);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [operation, path, installer, pipeline] = process.argv.slice(2);
    if (!path) throw new Error('missing_output');
    if (operation === 'capture') await capture(path);
    else if (operation === 'finish') finish(path, installer, pipeline);
    else throw new Error('invalid_operation');
  } catch {
    console.error('APT observation unavailable');
    process.exitCode = 1;
  }
}
