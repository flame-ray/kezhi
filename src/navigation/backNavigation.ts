// Keyboard and Android back must both address the last mounted dialog, including
// nested wizards. Consume another back gesture during exit to protect the page below.
export interface DialogLayer {
  element: HTMLElement;
  onBack: () => void;
}

const layers: DialogLayer[] = [];

export function currentDialog() {
  return layers.at(-1)?.element;
}

export function goBackInDialog(): boolean {
  const dialog = layers.at(-1);
  if (!dialog) return false;
  if (dialog.element.dataset.phase !== 'exit') dialog.onBack();
  return true;
}

export function registerDialog(element: HTMLElement, onBack: () => void) {
  const layer = { element, onBack };
  layers.push(layer);
  syncFocus();
  return () => {
    const index = layers.indexOf(layer);
    if (index < 0) return;
    layers.splice(index, 1);
    syncFocus();
  };
}

function syncFocus() {
  const top = currentDialog();
  for (const { element } of layers) element.inert = element !== top;
  const app = document.querySelector<HTMLElement>('.app-shell');
  if (app) app.inert = !!top;
}
