// The monitor is signed little-endian stereo PCM. Keep byte offsets so even a
// network chunk split in the middle of a sample is reconstructed correctly.
class DeckProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions: { delay } }) {
    super();
    this.ring = new Uint8Array(4 * 48000 * 8);
    this.view = new DataView(this.ring.buffer);
    this.write = 0;
    this.read = 0;
    this.missing = 0;
    this.delay = Math.round(delay * 48000);
    this.lastReport = 0;
    this.port.onmessage = ({ data: port }) => {
      if (!port) {
        this.reader?.close();
        this.stopped = true;
        return;
      }
      this.reader = port;
      port.onmessage = ({ data: bytes }) => this.receive(bytes);
    };
  }
  receive(bytes) {
    if (this.write + bytes.length - this.read > this.ring.length) {
      this.port.postMessage({ error: "Mixxx monitor fell behind." });
      this.stopped = true;
      return;
    }
    const offset = this.write % this.ring.length;
    const n = Math.min(bytes.length, this.ring.length - offset);
    this.ring.set(bytes.subarray(0, n), offset);
    if (bytes.length > n) this.ring.set(bytes.subarray(n), 0);
    this.write += bytes.length;
  }
  process(_, [[left, right]]) {
    if (this.stopped) return false;
    if (!this.write) return true;
    const skip = Math.min(left.length, this.delay);
    this.delay -= skip;
    for (let i = skip; i < left.length; i++, this.read += 4) {
      // Advance even on starvation. Late bytes must not shift every future cue.
      if (this.read + 4 > this.write) {
        this.missing++;
        continue;
      }
      const at = this.read % this.ring.length;
      left[i] = this.view.getInt16(at, true) / 32768;
      right[i] = this.view.getInt16(at + 2, true) / 32768;
    }
    if (this.read - this.lastReport >= 192000) {
      this.lastReport = this.read;
      this.port.postMessage({
        missing: this.missing,
        buffered: (this.write - this.read) / 192000,
      });
    }
    return true;
  }
}
registerProcessor("mixxx-deck", DeckProcessor);
