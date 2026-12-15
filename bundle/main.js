import { AnnaAppRuntime } from '/static/anna-apps/_sdk/latest/index.js';
import './anna-tool-ids.js';
import { startWorkbench } from './workbench.js';

export async function connectWorkbench() {
  const anna = await AnnaAppRuntime.connect();
  anna.onThemeChange?.(({ theme }) => { document.documentElement.dataset.theme = theme; });
  startWorkbench(document, anna);
}
