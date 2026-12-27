// Send PCM directly to the audio thread so drawing the scene cannot stall the reader.
self.onmessage = async ({ data: { id, port } }) => {
  try {
    const res = await fetch("/deck-audio?id=" + id);
    if (!res.ok) throw Error();
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      port.postMessage(value, [value.buffer]);
    }
  } catch {
    self.postMessage("Mixxx monitor unavailable.");
  } finally {
    port.close();
  }
};
