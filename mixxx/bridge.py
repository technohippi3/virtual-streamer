"""Run one isolated Mixxx instance and publish only its deck readings to the parent."""
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from port import open_port

root = Path("private/mixxx").resolve()
audio = root / "audio"
controllers = root / "controllers"
sink = "night_shift_" + str(os.getpid())
label = "NightShift" + str(os.getpid())

def report(**data):
    print(json.dumps(data), flush=True)

def flatpak(*args):
    with tempfile.TemporaryFile(mode="w+b") as receipt:
        proc = subprocess.Popen([
            "flatpak", "run", "--die-with-parent", "--instance-id-fd="+str(receipt.fileno()),
            "--unshare=network", "--nofilesystem=xdg-music",
            "--nofilesystem=/media", "--filesystem=" + str(root),
            "--env=PULSE_SINK=" + sink, "--env=QT_QPA_PLATFORM=offscreen",
            "org.mixxx.Mixxx", "--settings-path", str(root), "--color", "never",
            "--controller-debug", "--log-max-file-size", "2000000", *args
        ], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, pass_fds=(receipt.fileno(),),
           stderr=subprocess.STDOUT, text=True, errors="replace")
        proc.instance = ""
        for _ in range(200):
            token=os.pread(receipt.fileno(),64,0).decode().strip()
            if token.isdecimal():
                proc.instance=token
                break
            if proc.poll() is not None:
                break
            time.sleep(0.025)
        return proc

def finish(proc):
    if proc.instance:
        subprocess.run(["flatpak", "kill", proc.instance], stdin=subprocess.DEVNULL,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3, check=False)
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()

def configure():
    # Bootstrap only the dedicated database. An empty root list opens a GUI folder prompt.
    db = root / "mixxxdb.sqlite"
    if not db.exists():
        init = flatpak("--safe-mode")
        threading.Thread(target=init.stdout.read, daemon=True).start()
        try:
            for _ in range(150):
                if db.exists() and "LibraryScanner" in (root/"mixxx.log").read_text(errors="ignore"):
                    break
                if db.exists() and db.stat().st_size >= 190000:
                    time.sleep(1)
                    break
                time.sleep(0.1)
        finally:
            finish(init)
    empty=root/"empty-library"
    empty.mkdir(exist_ok=True)
    with sqlite3.connect(db) as connection:
        connection.execute("DELETE FROM directories WHERE directory=?", (str(audio),))
        connection.execute("INSERT OR IGNORE INTO directories(directory) VALUES(?)", (str(empty),))
    for name in ["NightShift.midi.xml", "NightShift.js"]:
        shutil.copyfile(Path("mixxx")/name, controllers/name)
    (root/"mixxx.cfg").write_text("""[Config]
Version 2.5.6

[Controller]
NightShift 1

[ControllerPreset]
NightShift NightShift.midi.xml

[Waveform]
WaveformType 0
""")
    (root/"soundconfig.xml").write_text(f"""<!DOCTYPE SoundManagerConfig>
<SoundManagerConfig api="JACK Audio Connection Kit" deck_count="4" force_network_clock="0" latency="5" samplerate="48000" sync_buffers="2">
 <SoundDevice name="{label}" portAudioIndex="-1">
  <output channel="0" channel_count="2" index="0" type="Master"/>
 </SoundDevice>
</SoundManagerConfig>
""")

def isolated():
    links=subprocess.check_output(["pw-link","-l"],text=True,timeout=3)
    pairs = re.findall(r"^(PortAudio(?:-\d+)?):out_([01])\n((?:\s+\|-> .+\n)+)", links+"\n",re.M)
    ports = {}
    for name, index, destinations in pairs:
        if destinations.strip() == "|-> " + sink + ":playback_" + ("FL","FR")[int(index)]:
            ports.setdefault(name,set()).add(index)
    return any(len(p)==2 for p in ports.values())

def run():
    os.umask(0o077)
    controllers.mkdir(parents=True,exist_ok=True)
    audio.mkdir(exist_ok=True)
    lock=(root/"session.lock").open("w")
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    staged=[]
    for index, deck in enumerate(("A", "B"), 1):
        if not re.fullmatch(deck + r"-[0-9a-f]{16}\.wav", sys.argv[index]):
            raise RuntimeError("Invalid deck")
        target = audio / sys.argv[index]
        if not target.is_file() or target.is_symlink():
            raise RuntimeError("Missing deck")
        staged.append(str(target))
        for old in audio.glob(deck+"-*.wav"):
            if old != target and re.fullmatch(r"[AB]-[0-9a-f]{16}\.wav",old.name):
                old.unlink()
    send,close=open_port()
    stop=threading.Event()
    go=threading.Event()
    def commands():
        for line in sys.stdin:
            if line.strip()=="start":
                go.set()
            if line.strip()=="stop":
                break
        stop.set()
    threading.Thread(target=commands,daemon=True).start()
    module=subprocess.check_output(["pactl","load-module","module-null-sink",
        "sink_name="+sink,"rate=48000","channels=2","sink_properties=device.description="+label],text=True).strip()
    def interrupt(_sig, _frame):
        raise SystemExit(0)
    signal.signal(signal.SIGTERM, interrupt)
    try:
        configure()
        proc=flatpak(*staged)
        ready=playing=False
        checked=0
        try:
            # Wake up on Stop even when the audio driver stalls during setup.
            def interrupt_on_stop():
                stop.wait()
                if proc.poll() is None:
                    proc.terminate()
            threading.Thread(target=interrupt_on_stop, daemon=True).start()
            for line in proc.stdout:
                if stop.is_set():
                    break
                if "NS_DECK {" not in line:
                    continue
                reading=json.loads(line.split("NS_DECK ",1)[1])
                if not ready:
                    if not all(reading[d]["loaded"] and reading[d]["length"]>=63.95 for d in ("a","b")):
                        continue
                    if not isolated():
                        continue
                    report(ready=sink)
                    ready=True
                if go.is_set() and not playing:
                    if not isolated():
                        raise RuntimeError("Output changed")
                    send("start")
                    playing=True
                if playing and reading["phase"]!="idle":
                    if time.monotonic()-checked>2:
                        if not isolated():
                            raise RuntimeError("Output changed")
                        checked=time.monotonic()
                    report(decks=reading)
                    if reading["phase"]=="done":
                        stop.wait(2)
                        break
        finally:
            try:
                if proc.poll() is None:
                    send("stop")
            finally:
                finish(proc)
    finally:
        close()
        if module.isdecimal():
            subprocess.run(["pactl","unload-module",module],check=False)

if __name__=="__main__":
    try:
        run()
    except Exception as error:
        report(failed=type(error).__name__)
        sys.exit(1)
