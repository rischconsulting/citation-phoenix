import assert from 'node:assert/strict';
import { Patcher } from '../lib/services/patcher.mjs';

globalThis.Zotero = {
  debug() {},
  ItemTypes: {
    getID(name) { return name === 'case' ? 1 : null; },
  },
};

function makeWindow(name, { infoBoxInitiallyAvailable = true } = {}) {
  const listeners = new Map();
  let infoBoxAvailable = infoBoxInitiallyAvailable;
  class InfoBox {
    render() { return `${name}:render`; }
  }

  const doc = {
    addCount: 0,
    removeCount: 0,
    addEventListener(type, listener) {
      this.addCount += 1;
      listeners.set(type, listener);
    },
    removeEventListener(type, listener) {
      assert.equal(listeners.get(type), listener);
      this.removeCount += 1;
      listeners.delete(type);
    },
    querySelectorAll() { return []; },
  };

  const created = [];
  const win = {
    document: doc,
    customElements: {
      get(tag) { return tag === 'info-box' && infoBoxAvailable ? InfoBox : null; },
    },
    ZoteroPane: {
      async newItem(typeID) {
        const item = {
          id: `${name}-item`,
          fields: { extra: '' },
          getField(field) { return this.fields[field] || ''; },
          setField(field, value) { this.fields[field] = value; },
          async saveTx() { this.saved = true; },
        };
        created.push({ typeID, item });
        return item;
      },
    },
  };
  doc.defaultView = win;
  return {
    win,
    doc,
    InfoBox,
    created,
    enableInfoBox() { infoBoxAvailable = true; },
  };
}

const patcher = new Patcher({
  jurisdiction: {
    updateMLZItemType(extra, itemType) { return `${extra}type:${itemType}`; },
  },
  schemaConfig: { getExtraCreatorTypes() { return []; } },
});

const first = makeWindow('first');
const second = makeWindow('second');
const firstOriginalRender = first.InfoBox.prototype.render;
const secondOriginalRender = second.InfoBox.prototype.render;

patcher.attachWindow(first.win);
patcher.attachWindow(first.win);
patcher.attachWindow(second.win);

assert.equal(first.doc.addCount, 1, 'window attachment is idempotent');
assert.equal(second.doc.addCount, 1, 'each window receives its own listener');
assert.notEqual(first.InfoBox.prototype.render, firstOriginalRender, 'first window InfoBox is patched');
assert.notEqual(second.InfoBox.prototype.render, secondOriginalRender, 'second window InfoBox is patched');
assert.equal(patcher._infoBoxPrototypePatches.size, 2, 'window realms retain independent prototypes');

await patcher._createCustomNewItem('hearing', 'case', second.win);
assert.equal(first.created.length, 0, 'new-item action does not use another window');
assert.equal(second.created.length, 1, 'new-item action uses its originating window');
assert.equal(second.created[0].item.fields.extra, 'type:hearing');
assert.equal(second.created[0].item.saved, true);

patcher.detachWindow(first.win);
assert.equal(first.doc.removeCount, 1);
assert.equal(first.InfoBox.prototype.render, firstOriginalRender, 'detaching restores the window prototype');
assert.notEqual(second.InfoBox.prototype.render, secondOriginalRender, 'other window remains patched');

patcher.detachWindow(second.win);
assert.equal(second.doc.removeCount, 1);
assert.equal(second.InfoBox.prototype.render, secondOriginalRender);
assert.equal(patcher._infoBoxPrototypePatches.size, 0, 'detaching releases window realms');

const delayed = makeWindow('delayed', { infoBoxInitiallyAvailable: false });
const delayedOriginalRender = delayed.InfoBox.prototype.render;
patcher.attachWindow(delayed.win);
assert.equal(delayed.doc.addCount, 1, 'reader-only window receives window-level setup');
assert.equal(delayed.InfoBox.prototype.render, delayedOriginalRender, 'no InfoBox is patched before a library view exists');

delayed.enableInfoBox();
patcher.attachLibraryView(delayed.win, {});
assert.notEqual(delayed.InfoBox.prototype.render, delayedOriginalRender, 'library-view load completes deferred InfoBox setup');
assert.equal(delayed.doc.addCount, 1, 'library-view load does not duplicate the window listener');

patcher.detachLibraryView(delayed.win, {});
assert.notEqual(delayed.InfoBox.prototype.render, delayedOriginalRender, 'library-view unload retains window-level setup');
assert.equal(delayed.doc.removeCount, 0, 'library-view unload does not detach the window');

patcher.detachWindow(delayed.win);
assert.equal(delayed.InfoBox.prototype.render, delayedOriginalRender, 'window unload restores deferred prototype patch');
assert.equal(delayed.doc.removeCount, 1, 'window unload removes the listener');

console.log('window lifecycle tests passed');
