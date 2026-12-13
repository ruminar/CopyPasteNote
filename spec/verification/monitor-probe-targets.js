'use strict';

globalThis.monitorProbeSpec ??= Object.freeze({
  permission: { origins: ['https://www.iana.org/*'] },
  target: 'https://www.iana.org/domains/reserved',
  otherPath: 'https://www.iana.org/help/example-domains',
  otherHost: 'https://example.com/',
  registration: 'p03-copy-monitor',
  gateKey: 'p03-copy-gate',
  sessionKey: 'p03-transfer-trial',
  matches(url) {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}` === this.target;
  },
});
