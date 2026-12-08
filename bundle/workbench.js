import { auditError, deleteReceipt, loadHistory, runAudit, saveReceipt } from './host.js';
import { receiptTitle, renderReceipt, toolNames } from './receipt.js';
import {
  sampleCompareUrls,
  sampleSecurityUrl,
  sampleSeoUrl,
  sampleSiteUrl,
} from './samples.js';

export function startWorkbench(doc, anna) {
  const byId = (id) => doc.getElementById(id);
  const views = ['stack', 'security', 'seo', 'compare', 'history'];
  const tabs = views.map((view) => byId(`tab-${view}`));
  let saveQueue = Promise.resolve();
  let historyLoad = 0;

  function showTab(view) {
    for (const name of views) {
      const active = name === view;
      byId(`panel-${name}`).hidden = !active;
      const tab = byId(`tab-${name}`);
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    if (view === 'history') void refreshHistory();
  }

  async function refreshHistory() {
    const load = ++historyLoad;
    const list = byId('history-list');
    const status = byId('history-status');
    const error = byId('history-error');
    status.textContent = 'Loading saved receipts…';
    error.hidden = true;
    try {
      await saveQueue;
      const { records } = await loadHistory(anna);
      if (load !== historyLoad) return;
      list.replaceChildren();
      status.textContent = records.length ? '' : 'Completed StackLens receipts will appear here.';
      for (const receipt of records) {
        const item = doc.createElement('li');
        const selectBtn = doc.createElement('button');
        const title = doc.createElement('strong');
        const meta = doc.createElement('small');
        selectBtn.type = 'button';
        selectBtn.className = 'history-select';
        title.textContent = receiptTitle(receipt);
        meta.textContent = `${toolNames[receipt.tool]} · ${receipt.status.toUpperCase()} · ${receipt.timestamp_utc.slice(0, 10)} · ${receipt.receipt_sha256.slice(0, 10)}`;
        selectBtn.append(title, meta);
        selectBtn.addEventListener('click', () => {
          list.querySelector('[aria-current]')?.removeAttribute('aria-current');
          selectBtn.setAttribute('aria-current', 'true');
          renderReceipt(byId('result-history'), receipt);
        });

        const delBtn = doc.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'danger';
        delBtn.textContent = 'Delete';
        delBtn.setAttribute('aria-label', `Delete receipt ${receipt.receipt_sha256.slice(0, 10)}`);
        delBtn.addEventListener('click', async () => {
          delBtn.disabled = true;
          try {
            await deleteReceipt(anna, receipt.receipt_sha256);
            if (selectBtn.hasAttribute('aria-current')) {
              renderReceipt(byId('result-history'));
            }
            void refreshHistory();
          } catch {
            delBtn.disabled = false;
            error.textContent = 'Anna could not delete that receipt. Try again.';
            error.hidden = false;
          }
        });

        item.append(selectBtn, delBtn);
        list.append(item);
      }
    } catch {
      if (load !== historyLoad) return;
      status.textContent = '';
      error.textContent = 'Anna could not load saved receipts. Select Saved Receipts again to retry.';
      error.hidden = false;
    }
  }

  function bindAudit(view, method, argsFor) {
    const form = byId(`${view}-form`);
    const submit = form.querySelector('[type="submit"]');
    const result = byId(`result-${view}`);
    const feedback = form.querySelector('.feedback');
    const error = form.querySelector('.error');
    submit.disabled = false;

    const execute = async () => {
      if (submit.disabled) return;
      submit.disabled = true;
      form.setAttribute('aria-busy', 'true');
      feedback.textContent = 'Inspecting website…';
      error.hidden = true;
      try {
        const receipt = await runAudit(anna, method, argsFor(form));
        renderReceipt(result, receipt);
        feedback.textContent = 'Audit complete. Saving receipt…';
        const saved = saveQueue.then(() => saveReceipt(anna, receipt));
        saveQueue = saved.catch(() => {});
        try {
          feedback.textContent = (await saved)
            ? 'Audit complete. Receipt saved.'
            : 'Audit complete. Receipt exceeds history limit — export a copy to keep it.';
        } catch {
          feedback.textContent = 'Audit complete. Anna could not save the receipt — export a copy to keep it.';
        }
        if (!byId('panel-history').hidden) void refreshHistory();
      } catch (failure) {
        feedback.textContent = '';
        error.textContent = auditError(failure);
        error.hidden = false;
      } finally {
        submit.disabled = false;
        form.removeAttribute('aria-busy');
      }
    };

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void execute();
    });

    return execute;
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => showTab(views[index]));
    tab.addEventListener('keydown', (event) => {
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = tabs.length - 1;
      if (next === undefined) return;
      event.preventDefault();
      showTab(views[next]);
      tabs[next].focus();
    });
  });

  for (const view of views) renderReceipt(byId(`result-${view}`));

  const runStackAudit = bindAudit('stack', 'detect_tech_stack', () => ({
    url: byId('stack-url').value.trim(),
  }));

  bindAudit('security', 'audit_security_headers', (form) => ({
    url: byId('security-url').value.trim(),
    check_https_redirect: form.querySelector('[name="check_https_redirect"]').checked,
  }));

  bindAudit('seo', 'audit_seo_metadata', (form) => ({
    url: byId('seo-url').value.trim(),
    check_robots_txt: form.querySelector('[name="check_robots_txt"]').checked,
  }));

  bindAudit('compare', 'compare_sites', (form) => ({
    url_a: byId('compare-url-a').value.trim(),
    url_b: byId('compare-url-b').value.trim(),
    check_https_redirect: form.querySelector('[name="check_https_redirect"]').checked,
    check_robots_txt: form.querySelector('[name="check_robots_txt"]').checked,
  }));

  // One-click Sample Site Audit on default Tech Stack view
  const sampleBtn = byId('run-sample-audit');
  sampleBtn.disabled = false;
  sampleBtn.addEventListener('click', () => {
    byId('stack-url').value = sampleSiteUrl;
    void runStackAudit();
  });

  byId('load-security-sample').addEventListener('click', () => {
    byId('security-url').value = sampleSecurityUrl;
    byId('security-url').focus();
  });

  byId('load-seo-sample').addEventListener('click', () => {
    byId('seo-url').value = sampleSeoUrl;
    byId('seo-url').focus();
  });

  byId('load-compare-sample').addEventListener('click', () => {
    byId('compare-url-a').value = sampleCompareUrls.url_a;
    byId('compare-url-b').value = sampleCompareUrls.url_b;
    byId('compare-url-a').focus();
  });

  const conn = byId('connection');
  conn.textContent = 'Anna connected';
  conn.dataset.connected = 'true';
}
