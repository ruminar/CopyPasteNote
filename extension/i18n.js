// SPDX-License-Identifier: GPL-3.0-only
export function message(key, substitutions = []) {
  const { i18n } = globalThis.browser ?? globalThis.chrome;
  return i18n.getMessage(key, substitutions);
}

function localizeContent(root) {
  for (const element of root.querySelectorAll('[data-i18n]')) {
    element.textContent = message(element.dataset.i18n);
  }
  for (const input of root.querySelectorAll('[data-i18n-placeholder]')) {
    input.placeholder = message(input.dataset.i18nPlaceholder);
  }
}

export function localizePage() {
  const locale = message('locale');
  document.documentElement.lang = locale;
  localizeContent(document);
  for (const template of document.querySelectorAll('template')) localizeContent(template.content);
  return locale;
}
