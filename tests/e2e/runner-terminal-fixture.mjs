export async function foreground(page, id, active) {
  await page.evaluate(({ id, active }) => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get(id).control.observation.attention.foreground_interaction_active = active;
    return fixture.publish(id);
  }, { id, active });
}

export function records(writes, id) {
  const text = writes.filter(write => write.id === id).map(write => String.fromCharCode(...write.bytes)).join('');
  return [...text.matchAll(/\x1b\[(\d+);(\d+);(\d+);([01]);(\d+);(\d+)_/g)]
    .map(match => ({ vk: +match[1], char: +match[3], down: match[4] === '1', modifiers: +match[5] }));
}
