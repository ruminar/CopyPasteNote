'use strict';

(() => {
  const spec = globalThis.monitorProbeSpec;
  if (window.top !== window || !spec.matches(location.href) || globalThis.p03MonitorLoaded) return;
  globalThis.p03MonitorLoaded = true;

  let listening = false;
  let allowed = false;
  let copies = 0;
  let gateRevision = 0;
  function onCopy(event) {
    if (!event.isTrusted || !spec.matches(location.href) || getSelection()?.isCollapsed !== false) return;
    copies++;
    // The probe sends an event marker only. It never reads the selected or copied text.
    void chrome.runtime.sendMessage({ p03: 'copied' }).catch(() => {});
  }

  function synchronize(allowed) {
    if (allowed === listening) return;
    if (allowed) document.addEventListener('copy', onCopy, true);
    else document.removeEventListener('copy', onCopy, true);
    listening = allowed;
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !Object.hasOwn(changes, spec.gateKey)) return;
    gateRevision++;
    allowed = changes[spec.gateKey].newValue === true;
    synchronize(allowed && spec.matches(location.href));
  });
  window.navigation?.addEventListener('currententrychange', () => synchronize(allowed && spec.matches(location.href)));
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message.p03 !== 'inspect-content') return;
    respond({ listening, copies });
  });
  const initialRevision = gateRevision;
  void chrome.storage.local.get(spec.gateKey).then((items) => {
    if (gateRevision !== initialRevision) return;
    allowed = items[spec.gateKey] === true;
    synchronize(allowed && spec.matches(location.href));
  });
})();
