let processor;
export async function streamDecks(audio, target, id, signal, delay, report) {
  if (!audio.audioWorklet || audio.sampleRate !== 48000)
    throw Error("The Mixxx scene needs Web Audio at 48 kHz on localhost.");
  processor ??= audio.audioWorklet.addModule("/deck-processor.js");
  await processor;
  if (signal.aborted) return;
  const node = new AudioWorkletNode(audio, "mixxx-deck", {
    numberOfInputs: 0,
    outputChannelCount: [2],
    processorOptions: { delay },
  });
  const worker = new Worker("/deck-reader.js");
  const channel = new MessageChannel();
  node.connect(target);
  try {
    await new Promise((resolve, reject) => {
      const failed = () => reject(Error("Mixxx monitor unavailable."));
      signal.addEventListener("abort", resolve, { once: true });
      worker.onerror = worker.onmessage = node.onprocessorerror = failed;
      node.port.onmessage = ({ data }) => {
        if (data.error) reject(Error(data.error));
        else report(data);
      };
      node.port.postMessage(channel.port1, [channel.port1]);
      worker.postMessage({ id, port: channel.port2 }, [channel.port2]);
    });
  } finally {
    worker.terminate();
    node.port.postMessage(null);
    node.disconnect();
  }
}
