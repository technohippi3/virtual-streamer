const W = 720,
  H = 1280;
function disc(c, x, y, r, color) {
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fillStyle = color;
  c.fill();
}
function outline(c, x, y, r, color, width = 2) {
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}
function rect(c, x, y, w, h, color, r = 0) {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}
function glow(c, x, y, r, color) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, "transparent");
  disc(c, x, y, r, g);
}
function bg() {
  const b = document.createElement("canvas");
  b.width = W;
  b.height = H;
  const c = b.getContext("2d"),
    sky = c.createLinearGradient(0, 0, 0, 865);
  for (const [i, s] of [
    [0, "#070f30"],
    [0.35, "#443078"],
    [0.66, "#d56997"],
    [1, "#382c65"],
  ])
    sky.addColorStop(i, s);
  rect(c, 0, 0, W, H, sky);
  glow(c, 555, 237, 226, "#eaa1d790");
  disc(c, 555, 237, 90, "#ffe4cc");
  let seed = 17;
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  for (let i = 0; i < 136; i++)
    disc(c, rand() * 720, rand() * 430, rand() * 1.5, "#ffedfcbb");
  for (let j = 0; j < 3; j++) {
    for (let x = -44; x < W; ) {
      const w = 40 + Math.round(rand() * 85),
        y = 360 + rand() * 240 + j * 108;
      const wall = ["#654274", "#422e62", "#1d2149"][j];
      rect(c, x, y, w, 950 - y, wall);
      rect(c, x + 8, y - 19, w * 0.5, 19, wall);
      if (rand() > 0.55) {
        rect(c, x + 13, y - 74, 3, 60, wall);
        disc(c, x + 15, y - 75, 3, "#ff7d95");
      }
      for (let k = x + 7; k < x + w - 10; k += 14)
        for (let z = y + 10; z < 940; z += 18) {
          if (rand() < 0.46)
            rect(c, k, z, 8, 5, rand() < 0.43 ? "#ef939da1" : "#80deff85");
        }
      x += w + 4;
    }
  }
  for (const x of [0, 174, 533, 707]) {
    rect(c, x, 0, 15, 970, "#10162f");
    rect(c, x, 0, 2, 975, "#d48fe860");
  }
  rect(c, 0, 73, 720, 13, "#17132d");
  rect(c, 0, 804, 720, 24, "#121731");
  for (let i = 0; i < 8; i++) {
    const x = 47 + i * 90;
    c.save();
    c.shadowColor = "#ff7bbc";
    c.shadowBlur = 20;
    rect(c, x, 45, 63, 5, "#ffafcc", 3);
    c.restore();
  }
  for (const x of [-80, 609]) {
    rect(c, x, 686, 191, 375, "#0d1026", 10);
    rect(c, x + 4, 691, 183, 370, "#202439", 8);
    for (const [y, r] of [
      [752, 36],
      [906, 82],
    ]) {
      disc(c, x + 95, y, r, "#090e21");
      outline(c, x + 95, y, r - 6, "#444166", 2);
      outline(c, x + 95, y, r * 0.78, "#7dcbff", 2);
      disc(c, x + 95, y, r * 0.32, "#282447");
    }
  }
  return b;
}
const backdrop = bg();
const aqua = "#82f5ff",
  rose = "#ff89a9";
export function paint(
  c,
  model,
  t,
  level,
  marker,
  state,
  tracks = [],
  showTitles = true,
) {
  c.drawImage(backdrop, 0, 0);
  const pulse = (1 + Math.sin(4 * Math.PI * t)) / 2;
  glow(c, 80, 680, 380, "rgba(46,146,255," + (0.3 + pulse * 0.16) + ")");
  glow(c, 680, 680, 354, "rgba(255,94,170," + (0.26 + pulse * 0.12) + ")");
  c.drawImage(model, 0, 0);
  // Articulated microphone boom, forward of the shoulder.
  c.save();
  c.translate(675, 813);
  c.rotate(-0.53);
  rect(c, -22, -202, 39, 360, "#111426", 15);
  rect(c, -16, -203, 5, 357, "#565078", 3);
  disc(c, 0, -183, 26, "#241e3d");
  disc(c, 0, -183, 10, "#7670a5");
  c.translate(0, -180);
  c.rotate(-0.35);
  rect(c, -34, -108, 68, 154, "#0d1021", 32);
  rect(c, -29, -101, 58, 64, "#4b4568", 22);
  for (let i = 0; i < 7; i++) rect(c, -27, -91 + 7 * i, 54, 4, "#211e39", 3);
  rect(c, -32, -35, 64, 5, level > 0 ? aqua : rose);
  rect(c, -22, -20, 4, 49, "#5b5879", 3);
  c.restore();
  c.drawImage(hardware, 0, 0);
  const decks = [state?.a, state?.b];
  const fader = state?.fader ?? -1;
  for (let i = 0; i < 2; i++) {
    const deck = decks[i],
      track = tracks[deck?.index ?? i],
      color = i ? rose : aqua;
    const playing = !!deck?.playing,
      position = Math.max(0, deck?.seconds || 0);
    const progress = Math.min(
      1,
      position / (deck?.length || track?.duration || 1),
    );
    const x = i ? 583 : 137;
    screen(c, i, track, deck, progress, color, showTitles);
    c.save();
    c.translate(x, 1101);
    c.scale(1, 0.58);
    // A slip marker follows the loaded recording, at 33 1/3 RPM.
    c.rotate((position * Math.PI * 10) / 9);
    rect(c, -3, -97, 6, 41, playing ? color : "#8185a0", 3);
    c.restore();
    c.save();
    c.translate(x, 1101);
    c.scale(1, 0.58);
    if (playing) {
      c.strokeStyle = color;
      c.lineWidth = 4;
      c.beginPath();
      c.arc(0, 0, 101, -Math.PI / 2, progress * 2 * Math.PI - Math.PI / 2);
      c.stroke();
    }
    c.restore();
    disc(c, x, 1101, 5, playing ? color : "#636982");
    const amp = playing
      ? Number.isFinite(deck.level)
        ? deck.level * 100
        : (track?.wave[Math.min(95, Math.floor(progress * 96))] ?? 0)
      : 0;
    const units = Math.ceil(amp / 10);
    for (let j = 0; j < 10; j++) {
      rect(
        c,
        i ? 362 : 350,
        1171 - 10 * j,
        8,
        6,
        j >= units ? "#292c3b" : j > 8 ? "#ffb379" : color,
        1.2,
      );
    }
    const padX = i ? 483 : 37;
    for (let j = 0; j < 6; j++) {
      const on = playing && j === Math.floor(progress * 6);
      rect(
        c,
        padX + 34 * j,
        1193,
        28,
        17,
        on ? color : i ? "#793952" : "#225863",
        4,
      );
      rect(c, padX + 34 * j, 1193, 28, 2, color, 1);
    }
  }
  slider(c, 360 + fader * 61, 1205);
  if (marker) rect(c, 0, 0, W, 24, "white");
}

function gradient(c, x0, y0, x1, y1, stops) {
  const g = c.createLinearGradient(x0, y0, x1, y1);
  stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
  return g;
}
function slider(c, x, y) {
  rect(c, x - 15, y - 9, 30, 29, "#030410", 3);
  rect(
    c,
    x - 15,
    y - 13,
    30,
    25,
    gradient(c, x - 15, y, x + 15, y, [
      "#64667c",
      "#282c40",
      "#1d2032",
      "#5c6277",
    ]),
    3,
  );
  rect(c, x - 1.5, y - 12, 3, 23, "#fff5de", 1);
}

function jog(c, x, color) {
  c.save();
  c.translate(x, 1101);
  c.scale(1, 0.58);
  const metal = gradient(c, -128, 0, 128, 0, [
    "#33364f",
    "#c6c8df",
    "#535973",
    "#35394c",
    "#999eb4",
    "#38384d",
  ]);
  disc(c, 0, 13, 126, "#060812");
  disc(c, 0, 8, 123, metal);
  disc(c, 0, 0, 124, "#0c0f1a");
  outline(c, 0, 0, 121, metal, 4);
  // Reflective knurling on the outer rim.
  for (let j = 0; j < 88; j++) {
    c.rotate((2 * Math.PI) / 88);
    rect(c, -1.8, -117, 3.6, 7, "#81869b", 1.4);
  }
  disc(c, 0, 0, 107, metal);
  disc(c, 0, 0, 103, "#0c0f1c");
  const surface = c.createConicGradient(0.6, 0, 0);
  [
    "#141726",
    "#393a50",
    "#101321",
    "#21243a",
    "#101321",
    "#30324b",
    "#141726",
  ].forEach((v, i) => surface.addColorStop(i / 6, v));
  disc(c, 0, 0, 99, surface);
  for (let i = 0; i < 14; i++) outline(c, 0, 0, 56 + i * 3, "#0e102267", 1.4);
  outline(c, 0, 0, 102, color, 1.7);
  disc(c, 0, 0, 51, "#090d1b");
  outline(c, 0, 0, 48, metal, 3);
  outline(c, 0, 0, 39, color, 2);
  disc(c, 0, 0, 30, "#232a3b");
  c.restore();
}

function consoleSurface() {
  const plate = document.createElement("canvas");
  plate.width = W;
  plate.height = H;
  const c = plate.getContext("2d");
  rect(c, 3, 888, 714, 382, "#070916", 20);
  rect(
    c,
    0,
    890,
    W,
    341,
    gradient(c, 0, 890, 0, 1231, ["#55566e", "#1c2135", "#151728", "#303347"]),
    10,
  );
  rect(c, 0, 892, W, 126, "#171a2a", 8);
  rect(c, 0, 1018, W, 3, "#707187");
  rect(c, 0, 1021, W, 4, "#0a0b18");
  rect(c, 0, 1227, W, 4, "#656778", 1);
  rect(
    c,
    0,
    1232,
    W,
    48,
    gradient(c, 0, 1232, 0, 1280, ["#14192a", "#060914"]),
  );
  rect(c, 0, 1258, W, 2, "#393951");
  for (const [x, color] of [
    [137, aqua],
    [583, rose],
  ]) {
    jog(c, x, color);
    rect(c, x - 105, 1187, 210, 29, "#0c0e1b", 5);
    rect(c, x - 92, 1241, 184, 2, color, 2);
  }
  rect(c, 270, 1025, 180, 202, "#080a14", 7);
  rect(
    c,
    273,
    1027,
    174,
    198,
    gradient(c, 273, 1027, 447, 1225, ["#222738", "#101321"]),
    6,
  );
  for (const x of [296, 333, 387, 424]) {
    for (let j = 0; j < 3; j++) {
      const y = 1050 + j * 33;
      disc(c, x, y + 4, 15, "#060918");
      disc(
        c,
        x,
        y,
        14,
        gradient(c, x - 13, y, x + 13, y, ["#666a86", "#282d42", "#141827"]),
      );
      disc(c, x, y - 3, 12, "#31364b");
      outline(c, x, y - 3, 12, "#737993", 1.2);
      rect(c, x - 1.4, y - 14, 2.8, 10, x < 360 ? aqua : rose, 1);
    }
  }
  for (const x of [308, 412]) {
    rect(c, x - 2, 1136, 4, 43, "#020510", 1);
    for (let j = 0; j < 7; j++) rect(c, x + 9, 1137 + j * 6, 6, 1, "#9593ad");
    rect(c, x - 12, 1139, 24, 12, "#565970", 2);
    rect(c, x - 12, 1144, 24, 2, "#d2d6db");
  }
  rect(c, 287, 1202, 146, 6, "#010510", 2);
  for (let i = 0; i < 13; i++) rect(c, 299 + i * 10, 1191, 1, 5, "#828699");
  return plate;
}
const hardware = consoleSurface();

function screen(c, index, track, deck, progress, color, showTitles) {
  const x = index ? 365 : 12,
    w = 343;
  const on = !!deck?.playing;
  const label = on
    ? "PLAYING"
    : deck?.seconds > 0.5
      ? "STOPPED"
      : track
        ? "CUED"
        : "EMPTY";
  c.save();
  c.translate(x, 899);
  rect(c, 0, 0, w, 111, "#060913", 8);
  rect(c, 1, 1, w - 2, 109, index ? "#190f21" : "#091927", 7);
  rect(c, 3, 3, w - 6, 105, "#090c18", 6);
  rect(c, 13, 10, 27, 23, color, 4);
  c.textBaseline = "middle";
  c.textAlign = "center";
  c.fillStyle = "#0b0e1a";
  c.font = "800 19px system-ui";
  c.fillText(index ? "B" : "A", 26.5, 21);
  c.textAlign = "left";
  c.fillStyle = on ? color : "#abafc6";
  c.font = "700 17px system-ui";
  if (on) {
    c.beginPath();
    c.moveTo(50, 14);
    c.lineTo(61, 21);
    c.lineTo(50, 28);
    c.fill();
  }
  c.fillText(label, on ? 68 : 50, 21);
  if (deck?.bpm > 0) {
    c.textAlign = "right";
    c.fillStyle = color;
    c.font = "600 18px monospace";
    c.fillText(deck.bpm.toFixed(1) + " BPM", w - 15, 21);
  }
  const title = track
    ? showTitles
      ? track.title
      : "Track " + (index ? "B" : "A")
    : "No track loaded";
  c.textAlign = "left";
  c.fillStyle = track ? "#fff8f1" : "#8a8fa8";
  c.font = "700 27px system-ui";
  if (c.measureText(title).width > w - 26) c.font = "700 22px system-ui";
  let text = title;
  if (c.measureText(text).width > w - 26) {
    const chars = Array.from(text);
    while (chars.length && c.measureText(chars.join("") + "…").width > w - 26)
      chars.pop();
    text = chars.join("") + "…";
  }
  c.fillText(text, 13, 56);
  const width = w - 28;
  const wave = track?.wave ?? [];
  for (let i = 0; i < wave.length; i++) {
    const h = 1 + wave[i] * 0.24,
      dx = (width * i) / wave.length;
    c.fillStyle =
      i / wave.length < progress ? color : index ? "#69364d" : "#28576a";
    c.fillRect(14 + dx, 89 - h / 2, 2.4, h);
  }
  if (!wave.length) rect(c, 14, 89, width, 1, "#33374e");
  else rect(c, 13 + progress * width, 75, 3, 28, "#fff8f1", 1);
  c.restore();
}
