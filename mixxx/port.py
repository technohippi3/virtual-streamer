"""A dedicated ALSA sequencer port. Only start and stop are accepted."""
from ctypes import CDLL, byref, c_void_p, c_ubyte, Structure
import sys

class MidiEvent(Structure):
    # snd_seq_event_t with its fixed-length note payload
    _fields_ = [("event", c_ubyte), ("flags", c_ubyte), ("tag", c_ubyte),
                ("queue", c_ubyte), ("time", c_ubyte * 8),
                ("source", c_ubyte * 2), ("dest", c_ubyte * 2),
                ("data", c_ubyte * 12)]

def open_port():
    alsa = CDLL("libasound.so.2")
    handle = c_void_p()
    if alsa.snd_seq_open(byref(handle), b"default", 3, 0) < 0:
        raise RuntimeError("ALSA sequencer unavailable")
    alsa.snd_seq_set_client_name(handle, b"NightShift")
    port = alsa.snd_seq_create_simple_port(handle, b"NightShift", 1|2|32|64, 2|(1<<20))
    if port < 0:
        raise RuntimeError("Cannot open rehearsal MIDI port")
    def send(command):
        note = {"start": 60, "stop": 61}[command]
        event = MidiEvent(event=6, queue=253)  # NOTEON, direct dispatch
        event.source[1] = port
        event.dest[0] = 254  # only subscribers of this virtual port
        event.data[:3] = [0, note, 127]
        if alsa.snd_seq_event_output_direct(handle, byref(event)) < 0:
            raise RuntimeError("Controller disconnected")
    return send, lambda: alsa.snd_seq_close(handle)

if __name__ == "__main__":
    send, close = open_port()
    print("READY", flush=True)
    try:
        for line in sys.stdin:
            if line.strip() in ("start", "stop"):
                send(line.strip())
    finally:
        close()
